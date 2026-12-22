/**
 * Tally -> IMS voucher import. Brings in vouchers that were entered directly in Tally:
 *   - ledger vouchers: Receipt, Payment, Contra, Journal (applied to bill balances)
 *   - inventory vouchers: Sales, Purchase, Credit Note, Debit Note, Sales/Purchase Order, Stock Journal, Material Out
 *     (stock movements, GST split, bills, ledger postings)
 *
 * Idempotent: a voucher already known to the IMS is skipped. Known = an IMS voucher whose number equals the Tally REFERENCE
 * (dataset vouchers and vouchers the IMS pushed carry their number there), or an earlier import of the same Tally GUID.
 * Tally auto-numbers vouchers, so the voucher number itself is not a reliable key.
 *
 * A voucher that mentions an item or party the IMS does not have is skipped with a warning (run "Pull masters" first), so stock and
 * ledgers never end up half-updated. Edits and deletions made in Tally
 * are mirrored. syncChanges() runs every few seconds and reads only what changed; the full pull is the safety net.
 */
import type pg from 'pg';
import crypto from 'node:crypto';
import { tx } from '../db/pool.js';
import { getSetting, round2 } from '../services/common.js';
import { splitTax } from '../gst/rules.js';
import { tallyConfig, tallyPost, logTally } from './client.js';
import { collectionRequest, parseCollection, parseBalance, txt } from './xml.js';
import { pullMasters } from './sync.js';
import { pool } from '../db/pool.js';
import { reverseVoucherEffects } from '../services/vouchers.js';
import { recomputeBills } from '../services/bills.js';

export const INVENTORY_VOUCHER_TYPES = ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Sales Order', 'Purchase Order', 'Stock Journal', 'Material Out'] as const;
export const LEDGER_VOUCHER_TYPES = ['Receipt', 'Payment', 'Contra', 'Journal'] as const;
const POSTING = new Set(['Sales', 'Purchase', 'Credit Note', 'Debit Note']);
const SALES_SIDE = new Set(['Sales', 'Credit Note', 'Sales Order']);

export interface TallyBillAlloc { name: string; billType: string; amount: number }
export interface TallyEntry { ledger: string; amount: number; bills: TallyBillAlloc[] }
export interface TallyLine { item: string; qty: number; unit: string; rate: number; amount: number; isIn: boolean; godown: string }
export interface TallyVoucher { guid: string; type: string; number: string; reference: string; date: string; narration: string; party: string; cancelled: boolean; entries: TallyEntry[]; lines: TallyLine[] }

const arr = (v: any): any[] => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const isoDate = (d: string) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d);
const unitOf = (q: string) => q.replace(/^[\s\d.,+-]+/, '').trim();
const rateOf = (r: string) => parseBalance(String(r).split('/')[0]);

export function voucherCollectionXml(company: string, typeName: string): string {
  const inventory = (INVENTORY_VOUCHER_TYPES as readonly string[]).includes(typeName);
  return collectionRequest({
    company, id: 'S7TallyVouchers', type: 'Voucher',
    fetch: ['GUID', 'DATE', 'VOUCHERTYPENAME', 'VOUCHERNUMBER', 'REFERENCE', 'NARRATION', 'ISCANCELLED', 'ISOPTIONAL', 'PARTYLEDGERNAME', 'ALLLEDGERENTRIES.LIST',
      'ALLLEDGERENTRIES.BILLALLOCATIONS.NAME', 'ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE',
      ...(inventory ? ['ALLINVENTORYENTRIES.LIST', 'ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME'] : [])],
    filterFormula: `$VoucherTypeName = "${typeName.replace(/"/g, '')}"`,
  });
}

/** Everything altered after a given AlterID, in one request: usually nothing or a handful, so it answers in about a second. */
export function changedVouchersXml(company: string, sinceAlterId: number): string {
  return collectionRequest({
    company, id: 'S7TallyChanged', type: 'Voucher',
    fetch: ['GUID', 'DATE', 'VOUCHERTYPENAME', 'VOUCHERNUMBER', 'REFERENCE', 'NARRATION', 'ISCANCELLED', 'ISOPTIONAL', 'PARTYLEDGERNAME', 'ALLLEDGERENTRIES.LIST',
      'ALLLEDGERENTRIES.BILLALLOCATIONS.NAME', 'ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE', 'ALLINVENTORYENTRIES.LIST', 'ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME'],
    filterFormula: `$AlterID > ${Math.trunc(sinceAlterId)}`,
  });
}

export function parseTallyVouchers(text: string): TallyVoucher[] {
  return parseCollection(text, 'VOUCHER').filter((v) => txt(v.GUID)).map((v) => {
    // Tally can return the same postings under both names; use one so nothing is counted twice
    const entryList = arr(v['ALLLEDGERENTRIES.LIST']).length ? arr(v['ALLLEDGERENTRIES.LIST']) : arr(v['LEDGERENTRIES.LIST']);
    return {
      guid: txt(v.GUID), type: txt(v.VOUCHERTYPENAME), number: txt(v.VOUCHERNUMBER), reference: txt(v.REFERENCE), date: isoDate(txt(v.DATE)), narration: txt(v.NARRATION), party: txt(v.PARTYLEDGERNAME),
      cancelled: txt(v.ISCANCELLED) === 'Yes' || txt(v.ISOPTIONAL) === 'Yes',
      entries: entryList.filter((e) => typeof e === 'object' && txt(e.LEDGERNAME)).map((e) => ({
        ledger: txt(e.LEDGERNAME), amount: Number(txt(e.AMOUNT)) || 0,
        bills: arr(e['BILLALLOCATIONS.LIST']).filter((b) => typeof b === 'object' && txt(b.NAME)).map((b) => ({ name: txt(b.NAME), billType: txt(b.BILLTYPE), amount: Number(txt(b.AMOUNT)) || 0 })),
      })),
      lines: arr(v['ALLINVENTORYENTRIES.LIST']).filter((l) => typeof l === 'object' && txt(l.STOCKITEMNAME)).map((l) => {
        const q = txt(l.ACTUALQTY) || txt(l.BILLEDQTY);
        const qty = Math.abs(parseBalance(q));
        const amount = Math.abs(Number(txt(l.AMOUNT)) || 0);
        const rate = rateOf(txt(l.RATE)) || (qty ? amount / qty : 0);
        return { item: txt(l.STOCKITEMNAME), qty, unit: unitOf(q), rate, amount: amount || round2(qty * rate), isIn: txt(l.ISDEEMEDPOSITIVE) === 'Yes', godown: txt(arr(l['BATCHALLOCATIONS.LIST'])[0]?.GODOWNNAME) || 'Main Location' };
      }),
    };
  });
}

/** A stable signature of what a voucher says in Tally. Compared Tally-to-Tally, so the IMS and Tally representations never have to match. */
export function fingerprint(v: TallyVoucher): string {
  const r2 = (n: number) => Math.round(n * 100) / 100, r3 = (n: number) => Math.round(n * 1000) / 1000;
  const norm = {
    t: v.type, d: v.date, p: v.party,
    l: v.lines.map((l) => [l.item, r3(l.qty), r2(l.amount), l.isIn ? 1 : 0]).sort(),
    e: v.entries.map((e) => [e.ledger, r2(e.amount), e.bills.map((b) => [b.name, b.billType, r2(b.amount)]).sort()]).sort(),
  };
  return crypto.createHash('sha1').update(JSON.stringify(norm)).digest('hex');
}

export interface VoucherSyncResult {
  scanned: number; alreadyKnown: number; imported: number; cancelledSkipped: number; billsSettled: number; billsCreated: number;
  bound: number; edited: number; deleted: number; mirrored: number; byType: Record<string, number>; warnings: string[];
  busy?: boolean;
}

interface Ctx { companyState: string; cfg: any; res: VoucherSyncResult; mirror: boolean }
interface InsertOpts { idSuffix?: string; supersedes?: string; numberOverride?: string }

async function applyBills(c: pg.PoolClient, vid: string, v: TallyVoucher, byName: Map<string, any>, ctx: Ctx) {
  const refs: string[] = [];
  for (const e of v.entries) {
    const l = byName.get(e.ledger);
    for (const b of e.bills) {
      await c.query(`insert into bill_allocations(voucher_id, ledger_id, bill_reference, bill_type, signed_amount) values ($1,$2,$3,$4,$5)`, [vid, l?.ledger_id ?? null, b.name, b.billType, b.amount]);
      refs.push(b.name);
      const bill = (await c.query(`select 1 from bills where bill_reference=$1`, [b.name])).rows[0];
      if (b.billType === 'Agst Ref') {
        if (!bill) { ctx.res.warnings.push(`${v.type} ${v.number}: settles bill ${b.name}, which the IMS does not have`); continue; }
        ctx.res.billsSettled++;
      } else if (b.billType === 'New Ref' && !bill && l && (l.role === 'Customer' || l.role === 'Supplier')) {
        const due = new Date(v.date + 'T00:00:00Z'); due.setUTCDate(due.getUTCDate() + Number(l.credit_days ?? 0));
        await c.query(`insert into bills(bill_reference, party_ledger_id, party_name, bill_kind, invoice_date, due_date, original_total, remaining, status, days_overdue) values ($1,$2,$3,$4,$5,$6,$7,$7,'Open',0)`,
          [b.name, l.ledger_id, l.name, l.role === 'Customer' ? 'Receivable' : 'Payable', v.date, due.toISOString().slice(0, 10), Math.abs(b.amount)]);
        ctx.res.billsCreated++;
      }
    }
  }
  await recomputeBills(c, refs);   // balances are derived from live allocations, never nudged
}

/** Distribute `total` over weights so the parts add up exactly (remainder to the last part). */
function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0) || 1;
  let left = round2(total);
  return weights.map((w, i) => { const x = i === weights.length - 1 ? left : round2((total * w) / sum); left = round2(left - x); return x; });
}

/** Decide what a Tally voucher means for the IMS: already known (bind its GUID / detect an edit), or new (import). */
async function importVoucher(c: pg.PoolClient, v: TallyVoucher, ctx: Ctx): Promise<boolean> {
  const { res } = ctx;
  const known = (await c.query(
    `select voucher_id, status, tally_guid, tally_fingerprint, voucher_number from vouchers
      where tally_guid = $1 or voucher_id = $2 or ($3 <> '' and voucher_number = $3) order by (tally_guid = $1) desc nulls last limit 1`,
    [v.guid, 'TLY-' + v.guid, v.reference])).rows[0];
  if (known) {
    res.alreadyKnown++;
    const fp = fingerprint(v);
    if (known.status === 'cancelled') return false;                                   // we cancelled it (a Tally delete may still be pending)
    if (!known.tally_guid) {                                                            // first sight: bind the Tally identity
      const taken = (await c.query(`select 1 from vouchers where tally_guid=$1`, [v.guid])).rowCount;
      if (!taken) { await c.query(`update vouchers set tally_guid=$2, tally_number=$3, tally_fingerprint=$4 where voucher_id=$1`, [known.voucher_id, v.guid, v.number, fp]); res.bound++; }
      return false;
    }
    if (known.tally_guid !== v.guid) { res.warnings.push(`${v.type} ${v.number}: reference ${v.reference} is used by two different vouchers in Tally (possible duplicate); left unchanged`); return false; }
    if (!known.tally_fingerprint) { await c.query(`update vouchers set tally_fingerprint=$2, tally_number=$3 where voucher_id=$1`, [known.voucher_id, fp, v.number]); return false; }
    if (known.tally_fingerprint !== fp) {                                              // edited inside Tally after we saw it
      if (!ctx.mirror) { res.warnings.push(`${v.type} ${v.number}: was edited in Tally (not applied)`); return false; }
      await supersede(c, known, v, ctx);
    }
    return false;
  }
  return insertVoucher(c, v, ctx, {});
}

/** A voucher changed in Tally: retire the old version (stock/bills reversed, history kept) and import the new one beside it. */
async function supersede(c: pg.PoolClient, known: any, v: TallyVoucher, ctx: Ctx) {
  const rev = Number((await c.query(`select count(*)::int n from vouchers where supersedes_voucher_id = $1 or voucher_id like $2`, [known.voucher_id, known.voucher_id + '-r%'])).rows[0].n) + 1;
  // free the reference and the GUID for the new version, then cancel the old one
  await c.query(`update vouchers set voucher_number = voucher_number || '~v' || $2::text, tally_guid = null where voucher_id = $1`, [known.voucher_id, rev]);
  await reverseVoucherEffects(c, known.voucher_id, 'tally-sync', 'Edited in Tally: replaced by a newer version');
  const before = ctx.res.imported;
  const done = await insertVoucher(c, v, ctx, { idSuffix: `-r${rev}`, supersedes: known.voucher_id, numberOverride: v.reference || known.voucher_number });
  if (!done) throw new Error(`The edited Tally voucher ${v.type} ${v.number} could not be re-imported (see warnings); the old version was left in place`);
  ctx.res.imported = before;                         // a replacement is not a new voucher
  ctx.res.edited++; ctx.res.mirrored++;
  await c.query(`insert into sync_events(kind, voucher_id, detail) values ('edited-in-tally', $1, $2::jsonb)`, [known.voucher_id, JSON.stringify({ newVoucherId: 'TLY-' + v.guid + `-r${rev}`, type: v.type, tallyNumber: v.number })]);
}

async function insertVoucher(c: pg.PoolClient, v: TallyVoucher, ctx: Ctx, o: InsertOpts): Promise<boolean> {
  const { res } = ctx;
  const isInventory = (INVENTORY_VOUCHER_TYPES as readonly string[]).includes(v.type);
  const isOrder = v.type.endsWith('Order'), posting = POSTING.has(v.type);
  const label = `${v.type} ${v.number} (${v.date})`;

  const entries = isOrder || (isInventory && !posting) ? [] : v.entries;     // orders and stock-only vouchers carry no postings
  if (entries.length && Math.abs(entries.reduce((s, e) => s + e.amount, 0)) > 0.005) { res.warnings.push(`${label} skipped: entries do not balance`); return false; }

  const names = [...new Set([...entries.map((e) => e.ledger), ...(v.party ? [v.party] : [])])];
  const lr = await c.query(`select ledger_id, name, role, state_code, credit_days from ledgers where name = any($1)`, [names]);
  const byName = new Map(lr.rows.map((r) => [r.name, r]));
  const unknownLedgers = names.filter((n) => !byName.has(n));
  const party = v.party ? byName.get(v.party) : entries.map((e) => byName.get(e.ledger)).find((l) => l && (l.role === 'Customer' || l.role === 'Supplier'));

  let items = new Map<string, any>();
  if (isInventory) {
    if (!v.lines.length) { res.warnings.push(`${label} skipped: no stock lines returned`); return false; }
    const ir = await c.query(`select item_id, name, unit, hsn from items where name = any($1)`, [[...new Set(v.lines.map((l) => l.item))]]);
    items = new Map(ir.rows.map((r) => [r.name, r]));
    const missing = [...new Set(v.lines.map((l) => l.item))].filter((n) => !items.has(n));
    if (missing.length) { res.warnings.push(`${label} skipped: item(s) not in IMS (pull masters first): ${missing.join(', ')}`); return false; }
    if (posting && !party) { res.warnings.push(`${label} skipped: party '${v.party}' not in IMS (pull masters first)`); return false; }
    if (isOrder || v.type === 'Material Out' || posting) if (unknownLedgers.length) { res.warnings.push(`${label} skipped: ledger(s) not in IMS (pull masters first): ${unknownLedgers.join(', ')}`); return false; }
  } else if (unknownLedgers.length) res.warnings.push(`${label}: ledger(s) not in IMS (pull masters first): ${unknownLedgers.join(', ')}`);

  let number = o.numberOverride ?? (v.reference || `TLY-${v.type.replace(/\s+/g, '').slice(0, 4).toUpperCase()}-${v.number}`);
  if ((await c.query(`select 1 from vouchers where voucher_number=$1`, [number])).rowCount) number = `${number}~${v.guid.slice(-8)}`;
  const vid = 'TLY-' + v.guid + (o.idSuffix ?? '');

  // ---- amounts and GST (inventory vouchers) ----
  let net = 0, tax = 0, total = 0;
  const taxNames = new Set<string>(['outputTaxLedger', 'inputTaxLedger', 'outputCgst', 'outputSgst', 'outputIgst', 'inputCgst', 'inputSgst', 'inputIgst'].map((k) => ctx.cfg[k]).filter(Boolean));
  const kindOf = (n: string) => (/igst|integrated/i.test(n) ? 'igst' : /cgst|central/i.test(n) ? 'cgst' : /sgst|utgst|state tax/i.test(n) ? 'sgst' : null);
  const partsBy = (k: string) => entries.filter((e) => taxNames.has(e.ledger) && kindOf(e.ledger) === k).reduce((s, e) => s + Math.abs(e.amount), 0);
  let lineTax: { cgst: number; sgst: number; igst: number }[] = [];
  if (isInventory) {
    net = round2(v.lines.reduce((s, l) => s + l.amount, 0));
    if (posting) {
      const cg = partsBy('cgst'), sg = partsBy('sgst'), ig = partsBy('igst');
      const taxFromLedgers = round2(entries.filter((e) => taxNames.has(e.ledger)).reduce((s, e) => s + Math.abs(e.amount), 0));
      tax = taxFromLedgers;
      let parts = { cgst: cg, sgst: sg, igst: ig };
      if (cg + sg + ig < 0.005 && tax > 0) {
        const salesSide = SALES_SIDE.has(v.type);
        parts = splitTax(tax, salesSide ? ctx.companyState : party?.state_code ?? ctx.companyState, salesSide ? party?.state_code ?? ctx.companyState : ctx.companyState);
      }
      const w = v.lines.map((l) => l.amount);
      const [a, b, d] = [allocate(parts.cgst, w), allocate(parts.sgst, w), allocate(parts.igst, w)];
      lineTax = v.lines.map((_, i) => ({ cgst: a[i], sgst: b[i], igst: d[i] }));
      const partyEntry = entries.find((e) => party && e.ledger === party.name);
      total = partyEntry ? round2(Math.abs(partyEntry.amount)) : round2(net + tax);
    } else total = net;
    if (v.type === 'Stock Journal') { net = round2(v.lines.filter((l) => l.isIn).reduce((s, l) => s + l.amount, 0)); total = net; }   // value produced, not in+out
  } else total = round2(entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0));

  const pos = party?.state_code ? (SALES_SIDE.has(v.type) ? party.state_code : ctx.companyState) : null;
  await c.query(`insert into vouchers(voucher_id, voucher_type, voucher_number, date, party_ledger_id, party_name, narration, net_amount, tax_amount, total_amount, posting, source, place_of_supply, created_by, tally_guid, tally_fingerprint, tally_number, supersedes_voucher_id)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'tally',$12,'tally-sync',$13,$14,$15,$16)`,
    [vid, v.type, number, v.date, party?.ledger_id ?? null, party?.name ?? null, v.narration || null, isInventory ? net : total, tax, total, posting || !isInventory, pos, v.guid, fingerprint(v), v.number, o.supersedes ?? null]);

  if (isInventory) {
    const rate = net > 0 ? round2((tax / net) * 100) : 0;
    for (let i = 0; i < v.lines.length; i++) {
      const l = v.lines[i], it = items.get(l.item)!;
      const dir = isOrder ? 'ORDER' : l.isIn ? 'IN' : 'OUT';
      const ls = lineTax[i] ?? { cgst: 0, sgst: 0, igst: 0 };
      await c.query(`insert into inventory_lines(voucher_id,item_id,item_name,godown,qty,unit,rate,line_amount,stock_direction,stock_change,hsn,gst_rate,cgst,sgst,igst)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [vid, it.item_id, it.name, l.godown, l.qty, it.unit, l.rate, l.amount, dir, dir === 'IN' ? l.qty : dir === 'OUT' ? -l.qty : 0, it.hsn, posting ? rate : 0, ls.cgst, ls.sgst, ls.igst]);
    }
  }
  for (const e of entries) {
    const l = byName.get(e.ledger);
    await c.query(`insert into ledger_entries(voucher_id, ledger_id, ledger_name, signed_amount, debit, credit, source) values ($1,$2,$3,$4,$5,$6,'Tally')`,
      [vid, l?.ledger_id ?? null, e.ledger, e.amount, e.amount < 0 ? -e.amount : 0, e.amount > 0 ? e.amount : 0]);
  }
  await applyBills(c, vid, { ...v, entries }, byName, ctx);
  res.imported++; res.byType[v.type] = (res.byType[v.type] ?? 0) + 1;
  return true;
}

/**
 * Pull everything from Tally and bring the IMS in line:
 *   - new vouchers are imported; known ones get their Tally identity (GUID) bound;
 *   - vouchers EDITED in Tally are replaced by the new version (old one cancelled, stock history keeps both);
 *   - vouchers DELETED in Tally are cancelled in the IMS (with safety limits so a half-answered request can never wipe data).
 * Single-flight: two pulls can never run at the same time.
 */
export async function pullLedgerVouchers(types: readonly string[] = [...INVENTORY_VOUCHER_TYPES, ...LEDGER_VOUCHER_TYPES], opts: { mirror?: boolean; sinceAlterId?: number } = {}): Promise<VoucherSyncResult> {
  const res: VoucherSyncResult = { scanned: 0, alreadyKnown: 0, imported: 0, cancelledSkipped: 0, billsSettled: 0, billsCreated: 0, bound: 0, edited: 0, deleted: 0, mirrored: 0, byType: {}, warnings: [] };
  const lock = await pool.connect();
  try {
    if (!(await lock.query(`select pg_try_advisory_lock(7101) ok`)).rows[0].ok) { res.busy = true; res.warnings.push('Another pull is already running; skipped'); return res; }
    const { company } = await tallyConfig();
    const companyState = (await getSetting<any>(pool, 'company')).stateCode || '27';
    const cfg = await getSetting<any>(pool, 'tally');
    const mirror = opts.mirror !== false;
    const ctx: Ctx = { companyState, cfg, res, mirror };

    // 1. read EVERYTHING first: if Tally fails half way nothing has been changed yet
    const all: TallyVoucher[] = [];
    const since = opts.sinceAlterId;
    if (since !== undefined) {
      const vs = parseTallyVouchers(await tallyPost(changedVouchersXml(company, since), undefined, 90000));
      all.push(...vs.filter((v) => types.includes(v.type)));
    } else for (const typeName of types) {
      const vs = parseTallyVouchers(await tallyPost(voucherCollectionXml(company, typeName), undefined, 90000));
      for (const v of vs) if (!v.type) v.type = typeName;
      all.push(...vs);
    }
    all.sort((a, b) => a.date.localeCompare(b.date));

    // 2. import / bind / detect edits, one transaction per voucher
    for (const v of all) {
      res.scanned++;
      if (v.cancelled) { res.cancelledSkipped++; continue; }
      try { await tx((c) => importVoucher(c, v, ctx)); }
      catch (e: any) { res.warnings.push(`${v.type} ${v.number} (${v.date}) could not be applied and was rolled back: ${e?.message ?? e}`); }
    }

    // 3. deletions made in Tally
    // (a changes-only pull holds just the altered vouchers, so ask for the ids of everything that still exists)
    if (mirror) {
      const live = since === undefined ? all.filter((v) => !v.cancelled).map((v) => v.guid) : await liveGuids(company);
      if (live) await mirrorDeletions(live, types, ctx);
    }
  } finally {
    await lock.query(`select pg_advisory_unlock(7101)`).catch(() => {});
    lock.release();
  }
  await logTally('pull-vouchers', res.warnings.length === 0, JSON.stringify({ ...res, warnings: res.warnings.slice(0, 5) }));
  return res;
}

/** Ids of every voucher Tally still holds. null = Tally gave nothing back, which must never be read as "all deleted". */
async function liveGuids(company: string): Promise<string[] | null> {
  const x = await tallyPost(collectionRequest({ company, id: 'S7TallyIds', type: 'Voucher', fetch: ['GUID', 'ISCANCELLED', 'ISOPTIONAL'] }), undefined, 90000);
  const rows = parseCollection(x, 'VOUCHER').filter((v) => txt(v.GUID));
  return rows.length ? rows.filter((v) => txt(v.ISCANCELLED) !== 'Yes' && txt(v.ISOPTIONAL) !== 'Yes').map((v) => txt(v.GUID)) : null;
}

async function mirrorDeletions(live: string[], types: readonly string[], ctx: Ctx) {
  const known = Number((await pool.query(`select count(*)::int n from vouchers where status='posted' and tally_guid is not null and voucher_type = any($1)`, [[...types]])).rows[0].n);
  const gone = (await pool.query(`select voucher_id, voucher_type, voucher_number from vouchers where status='posted' and tally_guid is not null and voucher_type = any($1) and tally_guid <> all($2::text[])`, [[...types], live])).rows;
  if (!gone.length) return;
  // safety: a handful of deletions is normal; a large share vanishing means Tally answered badly, not that the books were wiped
  const limit = Math.max(5, Math.floor(known * 0.02));
  if (gone.length > limit) { ctx.res.warnings.push(`${gone.length} vouchers known to the IMS were not returned by Tally (limit ${limit}); nothing was cancelled. Check that the right company is open in Tally.`); return; }
  for (const g of gone) {
    try {
      await cancelDeletedInTally(g);
      ctx.res.deleted++; ctx.res.mirrored++;
    } catch (e: any) { ctx.res.warnings.push(`${g.voucher_type} ${g.voucher_number}: deleted in Tally but could not be cancelled here: ${e?.message ?? e}`); }
  }
}

interface GoneVoucher { voucher_id: string; voucher_type: string; voucher_number: string }
async function cancelDeletedInTally(g: GoneVoucher) {
  await tx(async (c) => {
    // re-checked under a row lock: it may have been cancelled in the IMS while we were asking Tally
    if ((await c.query(`select status from vouchers where voucher_id=$1 for update`, [g.voucher_id])).rows[0]?.status !== 'posted') return;
    await reverseVoucherEffects(c, g.voucher_id, 'tally-sync', 'Deleted in Tally');
    await c.query(`update tally_outbox set last_error = 'Deleted in Tally' where voucher_id=$1 and action='create'`, [g.voucher_id]);
    await c.query(`insert into sync_events(kind, voucher_id, detail) values ('deleted-in-tally', $1, $2::jsonb)`, [g.voucher_id, JSON.stringify({ type: g.voucher_type, number: g.voucher_number })]);
  });
}

/** Tally's own change counters for the company: they move on every create, edit and delete. */
export async function tallyCounters(): Promise<{ vch: number; mst: number } | null> {
  const { company } = await tallyConfig();
  const x = await tallyPost(collectionRequest({ company, id: 'S7Counters', type: 'Company', fetch: ['NAME', 'ALTVCHID', 'ALTMSTID'] }), undefined, 10000);
  const rows = parseCollection(x, 'COMPANY');
  const c = rows.find((r) => String(r['@_NAME'] ?? txt(r.NAME)).trim() === company) ?? (rows.length === 1 ? rows[0] : undefined);
  const vch = Number(txt(c?.ALTVCHID)), mst = Number(txt(c?.ALTMSTID));
  return vch > 0 && mst > 0 ? { vch, mst } : null;
}

let seen: { key: string; vch: number; mst: number } | undefined;
export const forgetTallyCounters = () => { seen = undefined; };

/**
 * Run every few seconds. Costs one tiny request while nothing changes in Tally. When something does, only what changed is read.
 * The first run after a start (or after switching company) does a full pull. A failed run is simply repeated next time.
 */
export async function syncChanges(): Promise<VoucherSyncResult | null> {
  const now = await tallyCounters();
  if (!now) return null;
  const { url, company } = await tallyConfig();
  const key = `${url}|${company}`;
  // a counter going backwards means the books were restored or replaced: start again from a full pull
  const last = seen && seen.key === key && now.vch >= seen.vch && now.mst >= seen.mst ? seen : undefined;
  if (last && now.vch === last.vch && now.mst === last.mst) return null;
  if (!last || now.mst !== last.mst) await pullMasters();      // first, so that vouchers can use a new item or party
  let res: VoucherSyncResult | null = null;
  if (!last || now.vch !== last.vch || now.mst !== last.mst) {
    res = await pullLedgerVouchers(undefined, { sinceAlterId: last?.vch });
    if (res.busy) return res;                                  // another pull holds the lock: look again next time
  }
  seen = { key, ...now };
  return res;
}

/** Alias with a clearer name for the combined import. */
export const pullTallyVouchers = pullLedgerVouchers;

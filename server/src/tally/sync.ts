import { pool, tx } from '../db/pool.js';
import { getSetting, round3 } from '../services/common.js';
import { defaultHsn, syntheticState, STATE_CODES } from '../gst/rules.js';
import { tallyConfig, tallyPost, TallyUnreachable, logTally } from './client.js';
import { collectionRequest, esc, parseCollection, nameOf, txt, parseBalance, parseGroupSummary, groupSummaryRequest, ledgerMasterXml, stockItemMasterXml, parseImportResponse } from './xml.js';

export async function ping() {
  const { url, company } = await tallyConfig();
  // Probe with a tiny Trial Balance export (one day): it only succeeds if the company is loaded. Company-list TDL
  // collections are avoided because live TallyPrime returns nothing useful for them (and may stall on them).
  const probe = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Trial Balance</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY><SVFROMDATE>20250401</SVFROMDATE><SVTODATE>20250401</SVTODATE></STATICVARIABLES></DESC></BODY></ENVELOPE>`;
  try {
    const x = await tallyPost(probe, url, 15000);
    const loaded = /<DSPACCNAME>|<ENVELOPE>/i.test(x) && !/Could not set|company.{0,30}not (found|loaded)/i.test(x) && x.trim().length > 40;
    await logTally('ping', true, loaded ? `reachable; company ${company} answered` : `reachable; company ${company} did not answer with data`);
    return { reachable: true, url, company, companies: loaded ? [company] : [], companyLoaded: loaded };
  } catch (e: any) {
    if (e instanceof TallyUnreachable) return { reachable: false, url, company, companies: [] as string[], companyLoaded: false, error: e.message };
    throw e;
  }
}

async function nextId(c: { query: (t: string) => Promise<any> }, table: 'items' | 'ledgers') {
  if (table === 'items') return `DM-${String((await c.query(`select coalesce(max(substring(item_id from 4)::int),0)+1 n from items where item_id ~ '^DM-[0-9]+$'`)).rows[0].n).padStart(4, '0')}`;
  return `L${String((await c.query(`select coalesce(max(substring(ledger_id from 2)::int),0)+1 n from ledgers`)).rows[0].n).padStart(4, '0')}`;
}

/** Pull masters from Tally: new stock groups / units / items / ledgers are created, known ones are marked synced. Never deletes. */
export async function pullMasters() {
  const { company } = await tallyConfig();
  const req = (id: string, type: string, fetch: string[]) => tallyPost(collectionRequest({ company, id, type, fetch }));
  const [uX, gX, iX, lX] = await Promise.all([
    req('S7Units', 'Unit', ['NAME', 'DECIMALPLACES']), req('S7Groups', 'StockGroup', ['NAME', 'PARENT']),
    req('S7Items', 'StockItem', ['NAME', 'PARENT', 'BASEUNITS']), req('S7Ledgers', 'Ledger', ['NAME', 'PARENT', 'ISBILLWISEON', 'PARTYGSTIN', 'LEDSTATENAME']),
  ]);
  const units = parseCollection(uX, 'UNIT'), groups = parseCollection(gX, 'STOCKGROUP'), items = parseCollection(iX, 'STOCKITEM'), ledgers = parseCollection(lX, 'LEDGER');
  if (!items.length && !ledgers.length) throw new Error('Tally returned no masters. Is the company open in TallyPrime?');

  const res = await tx(async (c) => {
    const out = { units: 0, groups: 0, itemsCreated: 0, itemsKnown: 0, ledgersCreated: 0, ledgersKnown: 0 };
    for (const u of units) { const n = nameOf(u); if (!n) continue; const r = await c.query(`insert into units(unit, decimal_places) values ($1,$2) on conflict do nothing`, [n, Number(txt(u.DECIMALPLACES)) || 0]); out.units += r.rowCount ?? 0; }
    for (const g of groups) { const n = nameOf(g); if (!n) continue; const r = await c.query(`insert into stock_groups(name,parent) values ($1,$2) on conflict do nothing`, [n, txt(g.PARENT) || null]); out.groups += r.rowCount ?? 0; }
    for (const it of items) {
      const n = nameOf(it); if (!n) continue;
      const known = await c.query(`update items set tally_synced_at=now() where name=$1`, [n]);
      if (known.rowCount) { out.itemsKnown++; continue; }
      const group = txt(it.PARENT) || null;
      const cat = await c.query(`select category from items where stock_group=$1 limit 1`, [group]);
      const category = cat.rows[0]?.category ?? 'Raw Material';
      const h = defaultHsn(category, group);
      await c.query(`insert into items(item_id,name,stock_group,category,unit,hsn,gst_rate,tally_synced_at) values ($1,$2,$3,$4,$5,$6,$7,now())`, [await nextId(c, 'items'), n, group, category, txt(it.BASEUNITS) || 'pcs', h.hsn, h.rate]);
      out.itemsCreated++;
    }
    for (const l of ledgers) {
      const n = nameOf(l); if (!n) continue;
      const known = await c.query(`update ledgers set tally_synced_at=now() where name=$1`, [n]);
      if (known.rowCount) { out.ledgersKnown++; continue; }
      const group = txt(l.PARENT) || null;
      const role = group === 'Sundry Debtors' ? 'Customer' : group === 'Sundry Creditors' ? 'Supplier' : 'Other';
      const id = await nextId(c, 'ledgers');
      await c.query(`insert into ledgers(ledger_id,name,group_name,role,billwise,gstin,state_code,tally_synced_at) values ($1,$2,$3,$4,$5,$6,$7,now())`,
        [id, n, group, role, txt(l.ISBILLWISEON) === 'Yes', txt(l.PARTYGSTIN) || null, role === 'Other' ? null : syntheticState(id)]);
      out.ledgersCreated++;
    }
    return out;
  });
  await logTally('pull', true, JSON.stringify(res));
  return res;
}

const accepted = (r: { errors: number; created: number; altered: number; lineErrors: string[] }) =>
  (r.errors === 0 && r.created + r.altered > 0) || r.lineErrors.some((e) => /already exists/i.test(e));

/** Push IMS-created masters (items / parties Tally has not seen) so vouchers referencing them do not fail. */
export async function pushMasters() {
  const { company, cfg } = await tallyConfig();
  const out = { ledgers: 0, items: 0, errors: [] as string[] };
  const ls = (await pool.query(`select * from ledgers where tally_synced_at is null and role in ('Customer','Supplier')`)).rows;
  for (const l of ls) {
    const r = parseImportResponse(await tallyPost(ledgerMasterXml(company, { name: l.name, group: l.group_name, billwise: true, gstin: l.gstin, stateName: STATE_CODES[l.state_code] }, cfg as any)));
    if (accepted(r)) { await pool.query(`update ledgers set tally_synced_at=now() where ledger_id=$1`, [l.ledger_id]); out.ledgers++; }
    else out.errors.push(`${l.name}: ${r.lineErrors.join('; ') || 'rejected'}`);
  }
  const its = (await pool.query(`select * from items where tally_synced_at is null`)).rows;
  for (const i of its) {
    const r = parseImportResponse(await tallyPost(stockItemMasterXml(company, { name: i.name, group: i.stock_group ?? 'Primary', unit: i.unit, hsn: i.hsn, gstRate: Number(i.gst_rate) }, cfg as any)));
    if (accepted(r)) { await pool.query(`update items set tally_synced_at=now() where item_id=$1`, [i.item_id]); out.items++; }
    else out.errors.push(`${i.name}: ${r.lineErrors.join('; ') || 'rejected'}`);
  }
  await logTally('push', out.errors.length === 0, `masters: ${out.ledgers} ledgers, ${out.items} items, ${out.errors.length} errors`);
  return out;
}

export interface ReconRow { name: string; ims: number; tally: number | null; diff: number | null }
/** Compare Tally closing balances with the IMS (stock by item, party balances). */
export async function reconcile() {
  const { company } = await tallyConfig();
  const comp = await getSetting<any>(pool, 'company');
  const from: string = comp.booksStart ?? '2025-04-01';
  const to: string = (await pool.query(`select coalesce(max(date), current_date)::text d from vouchers`)).rows[0].d;
  const tol = 0.0015;

  const stockX = await tallyPost(collectionRequest({ company, id: 'S7StockRecon', type: 'StockItem', fetch: ['NAME', 'CLOSINGBALANCE'], from, to }));
  const tallyStock = new Map(parseCollection(stockX, 'STOCKITEM').map((r) => [nameOf(r), parseBalance(r.CLOSINGBALANCE)] as [string, number]));
  const imsStock = (await pool.query(`select name, closing_qty from stock_on_hand`)).rows;
  const stockRows: ReconRow[] = imsStock.map((r) => { const t = tallyStock.has(r.name) ? tallyStock.get(r.name)! : null; return { name: r.name, ims: Number(r.closing_qty), tally: t, diff: t === null ? null : round3(Number(r.closing_qty) - t) }; });
  const stockBad = stockRows.filter((r) => r.tally === null || Math.abs(r.diff!) > tol);

  // party balances via the Group Summary report (fast; per-ledger CLOSINGBALANCE collections stall TallyPrime)
  const tallyLed = new Map<string, number>();
  for (const g of ['Sundry Debtors', 'Sundry Creditors']) for (const [n, v] of parseGroupSummary(await tallyPost(groupSummaryRequest(company, g, from, to)))) tallyLed.set(n, v);
  const imsLed = (await pool.query(`select l.name, l.opening_balance + coalesce(sum(e.signed_amount) filter (where v.status = 'posted'),0) bal from ledgers l
      left join ledger_entries e on e.ledger_id=l.ledger_id left join vouchers v on v.voucher_id=e.voucher_id
      where l.role in ('Customer','Supplier') group by l.name, l.opening_balance`)).rows;
  const mk = (sign: 1 | -1): ReconRow[] => imsLed.map((r) => {
    const t = sign * (tallyLed.get(r.name) ?? 0);   // Tally omits zero-balance ledgers
    return { name: r.name, ims: Number(r.bal), tally: t, diff: Math.round((Number(r.bal) - t) * 100) / 100 };
  });
  const direct = mk(1), flipped = mk(-1);
  const badCount = (rows: ReconRow[]) => rows.filter((r) => r.tally === null || Math.abs(r.diff!) > 0.01).length;
  const useFlipped = badCount(flipped) < badCount(direct);
  const partyRows = useFlipped ? flipped : direct;
  const partyBad = partyRows.filter((r) => r.tally === null || Math.abs(r.diff!) > 0.01);

  const summary = { stockItems: stockRows.length, stockMismatches: stockBad.length, parties: partyRows.length, partyMismatches: partyBad.length, signConventionFlipped: useFlipped, period: { from, to } };
  await logTally('reconcile', stockBad.length === 0 && partyBad.length === 0, JSON.stringify(summary));
  return { summary, stockMismatches: stockBad.slice(0, 200), partyMismatches: partyBad.slice(0, 200) };
}

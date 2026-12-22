import type pg from 'pg';
import { pool } from '../db/pool.js';
import { tallyConfig, tallyPost, TallyUnreachable, logTally } from './client.js';
import { voucherXml, deleteVoucherXml, parseImportResponse, collectionRequest, parseCollection, txt, type PushVoucher } from './xml.js';

export const MAX_ATTEMPTS = 8;
const backoffSeconds = (attempts: number) => Math.min(30 * 2 ** (attempts - 1), 3600);

export async function loadPushVoucher(voucherId: string): Promise<PushVoucher> {
  const v = (await pool.query(`select v.*, l.credit_days from vouchers v left join ledgers l on l.ledger_id=v.party_ledger_id where v.voucher_id=$1`, [voucherId])).rows[0];
  const lines = (await pool.query(`select * from inventory_lines where voucher_id=$1 order by id`, [voucherId])).rows;
  const entries = (await pool.query(`select * from ledger_entries where voucher_id=$1 order by id`, [voucherId])).rows;
  const bills = (await pool.query(`select * from bill_allocations where voucher_id=$1`, [voucherId])).rows;
  return {
    ...v, tax_amount: Number(v.tax_amount), date: String(v.date).slice(0, 10),
    lines: lines.map((l) => ({ ...l, qty: Number(l.qty), rate: Number(l.rate), line_amount: Number(l.line_amount), cgst: Number(l.cgst), sgst: Number(l.sgst), igst: Number(l.igst) })),
    entries: entries.map((e) => ({ ledger_name: e.ledger_name, signed_amount: Number(e.signed_amount), source: e.source })),
    bills: bills.map((b) => ({ ...b, signed_amount: Number(b.signed_amount), due_date: b.due_date })),
  };
}

export interface TallyVoucherRef { guid: string; number: string; date: string; type: string; reference: string }

/**
 * Tally auto-numbers vouchers and keeps the IMS number in the REFERENCE field, so that is how a voucher is found.
 * Returns every match (more than one means a duplicate exists in Tally).
 */
export async function lookupByReference(reference: string, date: string): Promise<TallyVoucherRef[]> {
  const { company } = await tallyConfig();
  const xml = collectionRequest({ company, id: 'S7VchByNo', type: 'Voucher', fetch: ['GUID', 'VOUCHERNUMBER', 'REFERENCE', 'DATE', 'VOUCHERTYPENAME', 'ISCANCELLED'], from: date, to: date, filterFormula: `$Reference = "${reference.replace(/"/g, '')}"` });
  return parseCollection(await tallyPost(xml), 'VOUCHER')
    .filter((v) => txt(v.ISCANCELLED) !== 'Yes')
    .map((v) => ({ guid: txt(v.GUID), number: txt(v.VOUCHERNUMBER), date: txt(v.DATE), type: txt(v.VOUCHERTYPENAME), reference: txt(v.REFERENCE) }));
}

/** Kept for callers that only need yes/no. */
export async function voucherExistsInTally(number: string, date: string): Promise<boolean> {
  return (await lookupByReference(number, date)).length > 0;
}

export interface PushOutcome { voucherId: string; action?: string; status: 'sent' | 'failed' | 'dead' | 'pending'; message?: string }

/** Remember where the voucher lives in Tally (GUID + Tally's own number) on both the outbox row and the voucher. */
async function recordTallyIdentity(rowId: number, voucherId: string, ref: TallyVoucherRef | undefined) {
  if (!ref?.guid) return;
  await pool.query(`update tally_outbox set tally_guid=$2, tally_number=$3 where id=$1`, [rowId, ref.guid, ref.number]);
  await pool.query(`update vouchers set tally_guid=$2, tally_number=$3 where voucher_id=$1 and tally_guid is null
                      and not exists (select 1 from vouchers x where x.tally_guid=$2)`, [voucherId, ref.guid, ref.number]);
}

export async function pushOne(row: { id: number; voucher_id: string; attempts: number; action?: string }): Promise<PushOutcome> {
  const action = row.action ?? 'create';
  // WRITE-AHEAD: record that we are about to talk to Tally BEFORE we do. If this process dies anywhere after this line, the row is
  // found again as 'sending' and, because every send is preceded by an existence check, it can never be posted twice.
  const claim = await pool.query(`update tally_outbox set status='sending', attempts = attempts + 1, last_attempt_at = now()
                                   where id=$1 and status in ('pending','failed','sending') returning attempts`, [row.id]);
  if (!claim.rowCount) return { voucherId: row.voucher_id, action, status: 'failed', message: 'Entry is no longer waiting (already sent or cancelled)' };
  const attempts: number = claim.rows[0].attempts;

  const fail = async (msg: string, network: boolean): Promise<PushOutcome> => {
    const dead = !network && attempts >= MAX_ATTEMPTS;
    const status = dead ? 'dead' : network ? 'pending' : 'failed';
    const wait = network ? Math.min(backoffSeconds(attempts), 300) : backoffSeconds(attempts);
    await pool.query(`update tally_outbox set status=$2, last_error=$3, next_attempt_at = now() + ($4 || ' seconds')::interval where id=$1`, [row.id, status, msg.slice(0, 1000), String(wait)]);
    await logTally('push', false, `${row.voucher_id} (${action}): ${msg}`);
    return { voucherId: row.voucher_id, action, status, message: msg };
  };
  const ok = async (note?: string): Promise<PushOutcome> => {
    await pool.query(`update tally_outbox set status='sent', last_error=$2, sent_at=now() where id=$1`, [row.id, note ?? null]);
    await logTally('push', true, `${row.voucher_id} ${action === 'delete' ? 'deleted in Tally' : 'sent'}${note ? ` (${note})` : ''}`);
    return { voucherId: row.voucher_id, action, status: 'sent', message: note };
  };

  try {
    const v = await loadPushVoucher(row.voucher_id);
    const { company, cfg } = await tallyConfig();
    const found = await lookupByReference(v.voucher_number, v.date);

    if (action === 'delete') {
      if (!found.length) return ok('already absent in Tally');
      for (const f of found) {
        const raw = await tallyPost(deleteVoucherXml(company, f.type || v.voucher_type, f.number, f.date || v.date));
        const del = Number(raw.match(/<DELETED>(\d+)<\/DELETED>/)?.[1] ?? 0);
        if (!del) { const r = parseImportResponse(raw); return fail(r.lineErrors.join('; ') || `Tally did not delete voucher ${f.number}`, false); }
      }
      return ok(found.length > 1 ? `removed ${found.length} copies from Tally` : undefined);
    }

    // create: already there (an earlier attempt got through, or someone keyed it)? then it is done, never send again
    if (found.length) { await recordTallyIdentity(row.id, row.voucher_id, found[0]); return ok(found.length > 1 ? `already present in Tally (${found.length} copies found: check for duplicates)` : 'already present in Tally'); }

    const res = parseImportResponse(await tallyPost(voucherXml(company, v, cfg as any)));
    if (res.errors === 0) {
      // trust but verify: success is only success if the voucher can now be found by its reference
      let after: TallyVoucherRef[] = [];
      try { after = await lookupByReference(v.voucher_number, v.date); } catch { /* verified by the next pull */ }
      if (after.length) { await recordTallyIdentity(row.id, row.voucher_id, after[0]); return ok(after.length > 1 ? `${after.length} copies found in Tally: check for duplicates` : undefined); }
      if (res.created + res.altered > 0) return ok();
    }
    const msg = res.lineErrors.join('; ') || `Tally rejected the voucher (created=${res.created}, errors=${res.errors}) ${res.raw}`;
    if (/already (exists|present)|duplicate/i.test(msg)) return ok('already present in Tally');
    return fail(msg, false);
  } catch (e: any) {
    if (e instanceof TallyUnreachable) return fail(e.message, true);
    return fail(`Internal error: ${e?.message ?? e}`, false);
  }
}

/** Process due outbox rows. `ids`/`force` let the UI retry specific rows immediately. */
export async function processOutbox(opts: { limit?: number; force?: boolean; ids?: number[] } = {}): Promise<{ processed: number; sent: number; failed: number; results: PushOutcome[]; skipped?: string }> {
  const lockClient: pg.PoolClient = await pool.connect();
  try {
    const got = (await lockClient.query(`select pg_try_advisory_lock(7100) ok`)).rows[0].ok;
    if (!got) return { processed: 0, sent: 0, failed: 0, results: [], skipped: 'another sync run is in progress' };
    // While we hold the lock nobody else is sending, so any row still marked 'sending' was left by a crashed run: pick it up first
    const byIds = !!opts.ids?.length;
    const where = byIds ? `id = any($1) and status <> 'sent' and status <> 'cancelled'`
      : `(status in ('pending','failed') ${opts.force ? '' : 'and next_attempt_at <= now()'}) or status = 'sending'`;
    const rows = (await pool.query(`select id, voucher_id, attempts, action from tally_outbox where ${where} order by (status='sending') desc, id limit ${opts.limit ?? 25}`, byIds ? [opts.ids] : [])).rows;
    const results: PushOutcome[] = [];
    for (const r of rows) {
      const o = await pushOne(r);
      results.push(o);
      if (o.status === 'pending' && /Cannot reach|did not answer/.test(o.message ?? '')) break; // Tally is down: stop hammering
    }
    return { processed: results.length, sent: results.filter((r) => r.status === 'sent').length, failed: results.filter((r) => r.status !== 'sent').length, results };
  } finally {
    await lockClient.query(`select pg_advisory_unlock(7100)`).catch(() => {});
    lockClient.release();
  }
}

let timer: NodeJS.Timeout | undefined;
const FULL_PULL_EVERY_MS = 30 * 60_000;
export async function startOutboxWorker(log: { info: (m: string) => void; error: (e: unknown) => void }, everyMs = 10000) {
  if (timer) return;
  const { pullLedgerVouchers, syncChanges } = await import('./vouchersync.js');
  let running = false, lastFull = Date.now();
  const tick = async () => {
    await processOutbox().then((r) => r.processed && log.info(`tally outbox: ${r.sent}/${r.processed} sent`)).catch(log.error);
    // then bring in whatever was entered, edited or deleted in Tally (skipped quietly while Tally is down)
    await syncChanges().then((r) => r && (r.imported || r.mirrored) && log.info(`tally: ${r.imported} imported, ${r.mirrored} mirrored`)).catch(() => {});
    // now and then read everything again, as a safety net
    if (Date.now() - lastFull >= FULL_PULL_EVERY_MS) { lastFull = Date.now(); await pullLedgerVouchers().catch(() => {}); }
  };
  timer = setInterval(() => {
    if (running) return;                    // never let a slow Tally stack requests up
    running = true;
    tick().finally(() => { running = false; });
  }, everyMs);
  timer.unref();
}

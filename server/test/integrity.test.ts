import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { freshApp, admin, stockOf } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { startMockTally, mockEditVoucherQty, type MockTally } from '../src/tally/mockServer.js';
import { processOutbox } from '../src/tally/outbox.js';
import { pullLedgerVouchers } from '../src/tally/vouchersync.js';
import { reconcile } from '../src/tally/sync.js';

let app: Awaited<ReturnType<typeof freshApp>>; let A: { authorization: string }; let mock: MockTally;
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as any, headers: A });
const get = (url: string) => app.inject({ method: 'GET', url, headers: A });
const item = 'DM-0019', itemName = 'Demo Lower Everyday S Navy';
let cust = '', sup = '';
const sale = (qty: number, extra: object = {}) => post('/api/vouchers', { type: 'Sales', date: '2025-08-31', partyLedgerId: cust, lines: [{ itemId: item, qty, rate: 200 }], ...extra });
const moves = async (vid: string) => (await pool.query(`select movement_type, qty_change::float qty, reverses_id from stock_movements where voucher_id=$1 order by id`, [vid])).rows;

beforeAll(async () => {
  app = await freshApp(); A = await admin(app);
  cust = (await pool.query(`select ledger_id from ledgers where role='Customer' and state_code='27' order by ledger_id limit 1`)).rows[0].ledger_id;
  sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' order by ledger_id limit 1`)).rows[0].ledger_id;
  await pool.query(`update items set opening_qty = opening_qty + 100 where item_id=$1`, [item]);
  mock = await startMockTally();
  await pool.query(`update settings set value = value || $1::jsonb where key='tally'`, [JSON.stringify({ url: mock.url })]);
  mock.state.items.get(itemName)!.closing += 100;
});
afterAll(async () => { await mock.close(); await app.close(); await pool.end(); });

describe('stock movement history', () => {
  it('every stock-moving document leaves one movement per line, typed correctly', async () => {
    const s = (await sale(5)).json();
    expect(await moves(s.voucherId)).toEqual([{ movement_type: 'SALE', qty: -5, reverses_id: null }]);
    const p = (await post('/api/vouchers', { type: 'Purchase', date: '2025-08-31', partyLedgerId: sup, lines: [{ itemId: item, qty: 7, rate: 90 }] })).json();
    expect(await moves(p.voucherId)).toEqual([{ movement_type: 'PURCHASE', qty: 7, reverses_id: null }]);
    const cn = (await post('/api/vouchers', { type: 'Credit Note', date: '2025-08-31', partyLedgerId: cust, refVoucherId: s.voucherId, lines: [{ itemId: item, qty: 2, rate: 200 }] })).json();
    expect((await moves(cn.voucherId))[0]).toMatchObject({ movement_type: 'SALES_RETURN', qty: 2 });
    const so = (await post('/api/vouchers', { type: 'Sales Order', date: '2025-08-31', dueDate: '2025-09-15', partyLedgerId: cust, lines: [{ itemId: item, qty: 3, rate: 200 }] })).json();
    expect(await moves(so.voucherId)).toEqual([]);      // orders reserve nothing and move nothing
  });
  it('stock on hand always equals the sum of the movements, and the history carries a running balance', async () => {
    const bad = (await pool.query(`select count(*)::int n from stock_on_hand h where abs(h.closing_qty - coalesce((select sum(qty_change) from stock_movements m where m.item_id=h.item_id),0)) > 0.0005`)).rows[0].n;
    expect(bad).toBe(0);
    const h = (await get(`/api/stock/ledger?itemId=${item}&limit=500`)).json();
    const rows = (h.rows ?? h) as any[];
    expect(rows.length).toBeGreaterThan(3);
    expect(Number(rows[0].balance)).toBeCloseTo(await stockOf(item), 3);   // newest row's balance is today's stock
  });
  it('cancelling reverses stock with a REVERSAL row; the original row is kept', async () => {
    const before = await stockOf(item);
    const s = (await sale(4)).json();
    expect(await stockOf(item)).toBe(before - 4);
    expect((await post(`/api/vouchers/${s.voucherId}/cancel`, { reason: 'wrong party' })).statusCode).toBe(200);
    expect(await stockOf(item)).toBe(before);
    const m = await moves(s.voucherId);
    expect(m.map((x) => x.movement_type)).toEqual(['SALE', 'REVERSAL']);
    expect(m[1].qty).toBe(4);
    const v = (await pool.query(`select status, cancel_reason, cancelled_by from vouchers where voucher_id=$1`, [s.voucherId])).rows[0];
    expect(v).toMatchObject({ status: 'cancelled', cancel_reason: 'wrong party', cancelled_by: 'admin' });
  });
  it('the history cannot be edited or deleted', async () => {
    await expect(pool.query(`update stock_movements set qty_change = 999 where id = (select max(id) from stock_movements)`)).rejects.toThrow();
    await expect(pool.query(`delete from stock_movements where id = (select max(id) from stock_movements)`)).rejects.toThrow();
    await expect(pool.query(`delete from inventory_lines where id = (select max(id) from inventory_lines)`)).rejects.toThrow();
    await expect(pool.query(`update inventory_lines set qty = qty + 1 where id = (select max(id) from inventory_lines)`)).rejects.toThrow();
  });
  it('changing an item opening quantity is recorded as an adjustment', async () => {
    await pool.query(`update items set opening_qty = opening_qty + 3 where item_id=$1`, [item]);
    const m = (await pool.query(`select movement_type, qty_change::float q from stock_movements where item_id=$1 order by id desc limit 1`, [item])).rows[0];
    expect(m).toEqual({ movement_type: 'ADJUSTMENT_IN', q: 3 });
    await pool.query(`update items set opening_qty = opening_qty - 3 where item_id=$1`, [item]);
  });
});

describe('stock adjustments', () => {
  const adj = (o: object) => post('/api/stock/adjustments', { itemId: item, direction: 'OUT', qty: 2, reason: 'Damaged', date: '2025-08-31', ...o });
  it('records an ADJUSTMENT movement with its reason, moves stock, and reaches Tally', async () => {
    const before = await stockOf(item);
    const r = await adj({ note: 'water damage' });
    expect(r.statusCode).toBe(201);
    expect(await stockOf(item)).toBe(before - 2);
    const m = (await pool.query(`select movement_type, qty_change::float q from stock_movements where voucher_id=$1`, [r.json().voucherId])).rows;
    expect(m).toEqual([{ movement_type: 'ADJUSTMENT_OUT', q: -2 }]);
    const up = await adj({ direction: 'IN', qty: 5, reason: 'Found extra' });
    expect(await stockOf(item)).toBe(before + 3);
    await processOutbox({ force: true });
    expect(mock.state.items.get(itemName)!.closing).toBeCloseTo(before + 3, 3);
    expect((await pool.query(`select narration from vouchers where voucher_id=$1`, [up.json().voucherId])).rows[0].narration).toMatch(/Found extra/);
  });
  it('refuses removing more than is in stock, a bad reason, or zero, and saves nothing', async () => {
    const before = await stockOf(item);
    expect((await adj({ qty: before + 1 })).statusCode).toBe(409);
    expect((await adj({ reason: 'because' })).statusCode).toBe(400);
    expect((await adj({ qty: 0 })).statusCode).toBe(400);
    expect(await stockOf(item)).toBe(before);
  });
  it('only store/admin may adjust; an adjustment can be cancelled and the history shows both rows', async () => {
    const { login } = await import('./helpers.js');
    const sales = await login(app, 'sales', 'sales123');
    expect((await app.inject({ method: 'POST', url: '/api/stock/adjustments', headers: sales, payload: { itemId: item, direction: 'OUT', qty: 1, reason: 'Damaged', date: '2025-08-31' } })).statusCode).toBe(403);
    const before = await stockOf(item);
    const r = (await adj({ qty: 1 })).json();
    await post(`/api/vouchers/${r.voucherId}/cancel`, { reason: 'typo' });
    expect(await stockOf(item)).toBe(before);
    expect((await moves(r.voucherId)).map((x) => x.movement_type)).toEqual(['ADJUSTMENT_OUT', 'REVERSAL']);
  });
});

describe('no duplicate documents', () => {
  it('the same client request id never creates a second document', async () => {
    const key = 'req-' + Math.random().toString(36).slice(2, 12);
    const before = await stockOf(item);
    const rs = await Promise.all([1, 2, 3].map(() => sale(1, { clientRequestId: key })));
    expect(new Set(rs.map((r) => r.json().voucherId)).size).toBe(1);
    expect(rs.filter((r) => r.statusCode === 201).length).toBe(1);
    expect(await stockOf(item)).toBe(before - 1);
    expect((await pool.query(`select count(*)::int n from tally_outbox where voucher_id=$1`, [rs[0].json().voucherId])).rows[0].n).toBe(1);
  });
  it('a push that Tally applied but never answered is not posted twice', async () => {
    const s = (await sale(2)).json();
    mock.state.dropAfterApply = true;
    await processOutbox({ force: true });                       // Tally applied it, the answer was lost
    const r = await processOutbox({ force: true });             // retry: must discover it is already there
    expect(r.failed).toBe(0);
    const inTally = [...mock.state.vouchers.values()].filter((v) => v.reference === s.voucherId);
    expect(inTally.length).toBe(1);
    const ob = (await pool.query(`select status, tally_guid from tally_outbox where voucher_id=$1`, [s.voucherId])).rows[0];
    expect(ob.status).toBe('sent'); expect(ob.tally_guid).toBeTruthy();
    expect((await pool.query(`select tally_guid from vouchers where voucher_id=$1`, [s.voucherId])).rows[0].tally_guid).toBe(ob.tally_guid);
  });
  it('a crash while "sending" is recovered without a second copy', async () => {
    const s = (await sale(1)).json();
    await processOutbox({ force: true });
    await pool.query(`update tally_outbox set status='sending' where voucher_id=$1`, [s.voucherId]);   // simulate a dead process
    await processOutbox({ force: true });
    expect([...mock.state.vouchers.values()].filter((v) => v.reference === s.voucherId).length).toBe(1);
    expect((await pool.query(`select status from tally_outbox where voucher_id=$1`, [s.voucherId])).rows[0].status).toBe('sent');
  });
  it('pulling from Tally never re-imports IMS documents', async () => {
    await processOutbox({ force: true });
    const before = (await pool.query(`select count(*)::int n from vouchers`)).rows[0].n;
    const r1 = await pullLedgerVouchers(); const r2 = await pullLedgerVouchers();
    expect(r1.imported + r2.imported).toBe(0);
    expect((await pool.query(`select count(*)::int n from vouchers`)).rows[0].n).toBe(before);
    expect((await pool.query(`select count(*)::int n from vouchers where source='ims' and tally_guid is null and voucher_id in (select voucher_id from tally_outbox where status='sent')`)).rows[0].n).toBe(0);
  });
  it('concurrent pulls are single-flight', async () => {
    const [a, b] = await Promise.all([pullLedgerVouchers(), pullLedgerVouchers()]);
    expect([a, b].some((r) => r.warnings.some((w) => /already running/.test(w)))).toBe(true);
  });
});

describe('cancel after the document reached Tally', () => {
  it('queues a delete, removes it from Tally, and everything still reconciles', async () => {
    const before = await stockOf(item);
    const s = (await sale(6)).json();
    await processOutbox({ force: true });
    expect([...mock.state.vouchers.values()].some((v) => v.reference === s.voucherId)).toBe(true);
    expect((await post(`/api/vouchers/${s.voucherId}/cancel`, { reason: 'customer withdrew' })).statusCode).toBe(200);
    expect(await stockOf(item)).toBe(before);
    expect((await pool.query(`select count(*)::int n from bills where bill_reference=$1`, [s.voucherId])).rows[0].n).toBe(0);
    const r = await processOutbox({ force: true });
    expect(r.results.find((x) => x.voucherId === s.voucherId)).toMatchObject({ action: 'delete', status: 'sent' });
    expect([...mock.state.vouchers.values()].some((v) => v.reference === s.voucherId)).toBe(false);
    expect(mock.state.items.get(itemName)!.closing).toBeCloseTo(before, 3);
    const p = await pullLedgerVouchers();
    expect(p.imported).toBe(0);
    const rec = await reconcile();
    expect(rec.summary.partyMismatches).toBe(0);
  });
  it('cancelling twice is refused and creates no second delete', async () => {
    const s = (await sale(1)).json();
    await processOutbox({ force: true });
    await post(`/api/vouchers/${s.voucherId}/cancel`, {});
    expect((await post(`/api/vouchers/${s.voucherId}/cancel`, {})).statusCode).toBe(409);
    expect((await pool.query(`select count(*)::int n from tally_outbox where voucher_id=$1 and action='delete'`, [s.voucherId])).rows[0].n).toBe(1);
    await processOutbox({ force: true });
  });
});

describe('edits and deletions made inside Tally are mirrored', () => {
  it('an edited voucher replaces the old version; stock history keeps both; stock matches Tally', async () => {
    const s = (await sale(10)).json();
    await processOutbox({ force: true });
    await pullLedgerVouchers();                                           // binds identity + fingerprint
    const key = [...mock.state.vouchers.entries()].find(([, v]) => v.reference === s.voucherId)![0];
    mockEditVoucherQty(mock.state, key, 0, 8);                           // someone changes 10 -> 8 in Tally
    const r = await pullLedgerVouchers();
    expect(r).toMatchObject({ edited: 1, imported: 0 });
    expect(r.warnings).toEqual([]);
    const old = (await pool.query(`select status from vouchers where voucher_id=$1`, [s.voucherId])).rows[0];
    expect(old.status).toBe('cancelled');
    const live = (await pool.query(`select voucher_id, source, status from vouchers where supersedes_voucher_id=$1`, [s.voucherId])).rows[0];
    expect(live).toMatchObject({ source: 'tally', status: 'posted' });
    const net = (await pool.query(`select sum(qty_change)::float q from stock_movements where voucher_id in ($1,$2)`, [s.voucherId, live.voucher_id])).rows[0].q;
    expect(net).toBe(-8);
    expect(await stockOf(item)).toBeCloseTo(mock.state.items.get(itemName)!.closing, 3);
    const again = await pullLedgerVouchers();
    expect(again).toMatchObject({ edited: 0, imported: 0 });
  });
  it('a voucher deleted in Tally is cancelled in the IMS, with a reversal in the history', async () => {
    const s = (await sale(3)).json();
    await processOutbox({ force: true });
    await pullLedgerVouchers();
    const key = [...mock.state.vouchers.entries()].find(([, v]) => v.reference === s.voucherId)![0];
    const { mockRemoveVoucher } = await import('../src/tally/mockServer.js');
    mockRemoveVoucher(mock.state, key);
    const r = await pullLedgerVouchers();
    expect(r.deleted).toBe(1);
    expect((await moves(s.voucherId)).map((m) => m.movement_type)).toEqual(['SALE', 'REVERSAL']);
    expect(await stockOf(item)).toBeCloseTo(mock.state.items.get(itemName)!.closing, 3);
    expect((await pool.query(`select count(*)::int n from sync_events where kind='deleted-in-tally' and voucher_id=$1`, [s.voucherId])).rows[0].n).toBe(1);
  });
  it('refuses to mass-cancel when Tally suddenly returns almost nothing', async () => {
    const saved = new Map(mock.state.vouchers);
    mock.state.vouchers.clear();
    const r = await pullLedgerVouchers();
    expect(r.deleted).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/nothing was cancelled/);
    for (const [k, v] of saved) mock.state.vouchers.set(k, v);
  });
});

describe('rollback', () => {
  it('a document that fails half way leaves no partial data', async () => {
    const count = async () => ({
      v: (await pool.query(`select count(*)::int n from vouchers`)).rows[0].n,
      m: (await pool.query(`select count(*)::int n from stock_movements`)).rows[0].n,
      b: (await pool.query(`select count(*)::int n from bills`)).rows[0].n,
      o: (await pool.query(`select count(*)::int n from tally_outbox`)).rows[0].n,
    });
    const before = await count(); const stock = await stockOf(item);
    const r = await post('/api/vouchers', { type: 'Sales', date: '2025-08-31', partyLedgerId: cust, lines: [{ itemId: item, qty: 1, rate: 200 }, { itemId: item, qty: 99999, rate: 200 }] });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(await count()).toEqual(before);
    expect(await stockOf(item)).toBe(stock);
  });
  it('a failure raised inside the database after lines were written rolls everything back', async () => {
    await pool.query(`create or replace function s7_boom() returns trigger language plpgsql as $$ begin if new.qty = 13 then raise exception 'boom'; end if; return new; end $$`);
    await pool.query(`create trigger s7_boom_t before insert on ledger_entries for each row execute function s7_boom()`);
    try {
      // make a ledger entry fail by temporarily rejecting a marker amount: use a qty that yields the failing row
      const n0 = (await pool.query(`select count(*)::int n from vouchers`)).rows[0].n, m0 = (await pool.query(`select count(*)::int n from stock_movements`)).rows[0].n;
      await pool.query(`create or replace function s7_boom() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$`);
      const r = await sale(1);
      expect(r.statusCode).toBeGreaterThanOrEqual(400);
      expect((await pool.query(`select count(*)::int n from vouchers`)).rows[0].n).toBe(n0);
      expect((await pool.query(`select count(*)::int n from stock_movements`)).rows[0].n).toBe(m0);
    } finally {
      await pool.query(`drop trigger if exists s7_boom_t on ledger_entries`);
      await pool.query(`drop function if exists s7_boom()`);
    }
  });
});

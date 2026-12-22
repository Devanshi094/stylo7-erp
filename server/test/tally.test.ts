import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { freshApp, admin } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { startMockTally, type MockTally } from '../src/tally/mockServer.js';
import { processOutbox, MAX_ATTEMPTS } from '../src/tally/outbox.js';
import { pullMasters, reconcile, ping, pushMasters } from '../src/tally/sync.js';

let app: Awaited<ReturnType<typeof freshApp>>;
let A: { authorization: string };
let mock: MockTally;
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as any, headers: A });
const get = (url: string) => app.inject({ method: 'GET', url, headers: A });
const setTally = (patch: object) => pool.query(`update settings set value = value || $1::jsonb where key='tally'`, [JSON.stringify(patch)]);

async function customer() { return (await pool.query(`select ledger_id from ledgers where role='Customer' order by ledger_id limit 1`)).rows[0].ledger_id as string; }
async function sale(qty = 3, date = '2025-09-30') {
  const r = await post('/api/vouchers', { type: 'Sales', date, partyLedgerId: await customer(), lines: [{ itemId: 'DM-0019', qty, rate: 250 }] });
  expect(r.statusCode).toBe(201);
  return r.json().voucherId as string;
}
const outbox = async (id: string) => (await pool.query(`select * from tally_outbox where voucher_id=$1`, [id])).rows[0];

beforeAll(async () => {
  app = await freshApp(); A = await admin(app);
  await pool.query(`update items set opening_qty = opening_qty + 1000 where item_id='DM-0019'`);   // headroom for test sales
  mock = await startMockTally();
  mock.state.items.get('Demo Lower Everyday S Navy')!.closing += 1000;                          // same headroom exists in Tally
  await setTally({ url: mock.url });
});
afterAll(async () => { await mock.close(); await app.close(); await pool.end(); });
beforeEach(() => { mock.state.down = false; mock.state.eduMode = false; mock.state.utf16 = false; mock.state.dropAfterApply = false; });

describe('connection & masters', () => {
  it('pings the gateway and finds the company', async () => {
    expect(await ping()).toMatchObject({ reachable: true, companyLoaded: true });
    const s = (await get('/api/tally/status')).json();
    expect(s.connection.reachable).toBe(true);
  });
  it('reports unreachable instead of throwing when Tally is down', async () => {
    mock.state.down = true;
    const r = await ping();
    expect(r.reachable).toBe(false);
    expect(r.error).toMatch(/Cannot reach Tally/);
  });
  it('pulls masters: nothing duplicated, new Tally masters appear, and it is idempotent', async () => {
    const first = await pullMasters();
    expect(first.itemsKnown).toBe(327);
    expect(first.itemsCreated).toBe(0);
    expect(first.ledgersKnown).toBe(160);
    mock.state.items.set('Demo Tally-Only Item', { parent: 'Fabric', unit: 'mtr', closing: 0 });
    mock.state.ledgers.set('Demo Customer 999', { parent: 'Sundry Debtors', billwise: true, closing: 0 });
    const second = await pullMasters();
    expect(second.itemsCreated).toBe(1);
    expect(second.ledgersCreated).toBe(1);
    const again = await pullMasters();
    expect(again.itemsCreated + again.ledgersCreated).toBe(0);
    const it = (await pool.query(`select category, hsn, unit from items where name='Demo Tally-Only Item'`)).rows[0];
    expect(it).toMatchObject({ category: 'Raw Material', unit: 'mtr' });
    expect((await pool.query(`select role from ledgers where name='Demo Customer 999'`)).rows[0].role).toBe('Customer');
  });
  it('decodes UTF-16 responses', async () => {
    mock.state.utf16 = true;
    expect((await ping()).companyLoaded).toBe(true);
  });
});

describe('voucher push (outbox)', () => {
  it('creating a voucher queues it; processing sends it and Tally applies it', async () => {
    const id = await sale(4);
    expect((await outbox(id)).status).toBe('pending');
    const stockBefore = mock.state.items.get('Demo Lower Everyday S Navy')!.closing;
    const r = await processOutbox();
    expect(r.results.find((x) => x.voucherId === id)?.status).toBe('sent');
    expect((await outbox(id)).status).toBe('sent');
    expect(mock.state.vouchers.has(id)).toBe(true);
    expect(mock.state.items.get('Demo Lower Everyday S Navy')!.closing).toBe(stockBefore - 4);
  });
  it('sent vouchers are never sent twice', async () => {
    const before = mock.state.requests.length;
    const r = await processOutbox();
    expect(r.processed).toBe(0);
    expect(mock.state.requests.length).toBe(before);
  });
  it('Tally down: entry stays pending with backoff, is not marked dead, and sends once Tally is back', async () => {
    const id = await sale(1);
    mock.state.down = true;
    const r = await processOutbox({ force: true });
    expect(r.results[0].status).toBe('pending');
    const row = await outbox(id);
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.last_error).toMatch(/Cannot reach Tally/);
    expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
    // not yet due: a normal run skips it
    mock.state.down = false;
    expect((await processOutbox()).processed).toBe(0);
    // retry from the UI endpoint
    const retry = await post(`/api/tally/outbox/${row.id}/retry`);
    expect(retry.json().sent).toBe(1);
    expect((await outbox(id)).status).toBe('sent');
  });
  it('ambiguous failure (Tally applied the voucher but the reply was lost) does not double-post on retry', async () => {
    const id = await sale(2);
    const count = mock.state.vouchers.size;
    mock.state.dropAfterApply = true;
    const r1 = await processOutbox({ force: true });
    expect(r1.results.find((x) => x.voucherId === id)?.status).toBe('pending');
    expect(mock.state.vouchers.size).toBe(count + 1);               // it did reach Tally
    const r2 = await processOutbox({ force: true });
    expect(r2.results.find((x) => x.voucherId === id)?.status).toBe('sent');
    expect(mock.state.vouchers.size).toBe(count + 1);               // and was not posted again
    expect((await outbox(id)).last_error).toMatch(/already present/);
  });
  it('a rejected voucher records Tally\'s error, retries with backoff, and goes dead after the attempt limit', async () => {
    mock.state.eduMode = true;
    const id = await sale(1, '2025-09-15');                           // educational mode rejects this date
    let r = await processOutbox({ force: true });
    expect(r.results.find((x) => x.voucherId === id)?.status).toBe('failed');
    expect((await outbox(id)).last_error).toMatch(/Educational mode/);
    for (let i = 1; i < MAX_ATTEMPTS; i++) r = await processOutbox({ force: true });
    const row = await outbox(id);
    expect(row.status).toBe('dead');
    expect(row.attempts).toBe(MAX_ATTEMPTS);
    expect((await processOutbox({ force: true })).results.find((x) => x.voucherId === id)).toBeUndefined();
    // fixing the cause and retrying revives a dead entry
    mock.state.eduMode = false;
    await post(`/api/tally/outbox/${row.id}/retry`);
    expect((await outbox(id)).status).toBe('sent');
  });
  it('unknown master is reported clearly, then pushing masters fixes it', async () => {
    const g = '24AAPFU0939F1Z';
    const { gstinCheckChar } = await import('../src/gst/rules.js');
    const party = await post('/api/parties', { name: 'Surat Garments Test', role: 'Customer', gstin: g + gstinCheckChar(g) });
    const ledgerId = party.json().ledgerId;
    const v = await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: ledgerId, lines: [{ itemId: 'DM-0019', qty: 1, rate: 250 }] });
    const id = v.json().voucherId;
    await processOutbox({ force: true });
    expect((await outbox(id)).status).toBe('failed');
    expect((await outbox(id)).last_error).toMatch(/Ledger 'Surat Garments Test' does not exist/);
    const pm = await post('/api/tally/push-masters');
    expect(pm.json()).toMatchObject({ ledgers: 1, errors: [] });
    await post(`/api/tally/outbox/${(await outbox(id)).id}/retry`);
    expect((await outbox(id)).status).toBe('sent');
  });
  it('every voucher kind is accepted by Tally', async () => {
    const cust = await customer();
    const sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' order by ledger_id limit 1`)).rows[0].ledger_id;
    const s = (await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: cust, lines: [{ itemId: 'DM-0019', qty: 5, rate: 250 }] })).json().voucherId;
    const p = (await post('/api/vouchers', { type: 'Purchase', date: '2025-09-30', partyLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 50, rate: 90 }] })).json().voucherId;
    const ids = [s, p];
    await processOutbox({ force: true });   // invoices first so the notes can reference them
    ids.push((await post('/api/vouchers', { type: 'Credit Note', date: '2025-09-30', partyLedgerId: cust, refVoucherId: s, lines: [{ itemId: 'DM-0019', qty: 1, rate: 250 }] })).json().voucherId);
    ids.push((await post('/api/vouchers', { type: 'Debit Note', date: '2025-09-30', partyLedgerId: sup, refVoucherId: p, lines: [{ itemId: 'DM-0001', qty: 5, rate: 90 }] })).json().voucherId);
    ids.push((await post('/api/vouchers', { type: 'Sales Order', date: '2025-09-30', dueDate: '2025-10-14', partyLedgerId: cust, lines: [{ itemId: 'DM-0019', qty: 2, rate: 250 }] })).json().voucherId);
    ids.push((await post('/api/vouchers', { type: 'Purchase Order', date: '2025-09-30', dueDate: '2025-10-14', partyLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 20, rate: 90 }] })).json().voucherId);
    // orders have no accounting entries, yet the party line must still be in what is sent to Tally
    const { loadPushVoucher } = await import('../src/tally/outbox.js');
    const { voucherXml } = await import('../src/tally/xml.js');
    const noDue = { ...(await loadPushVoucher(ids.at(-2)!)) };
    noDue.lines = noDue.lines.map((l) => ({ ...l, order_due_date: null }));
    expect(voucherXml('X', noDue, { gstMode: 'gst' } as any)).toContain('<ORDERDUEDATE>20250930</ORDERDUEDATE>');
    for (const [id, sign] of [[ids.at(-2)!, '-500.00'], [ids.at(-1)!, '1800.00']]) {
      const v = await loadPushVoucher(id);
      expect(voucherXml('X', v, { gstMode: 'gst' } as any)).toContain(`<ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${sign}</AMOUNT>`);
    }
    ids.push((await post('/api/stock-journals', { date: '2025-09-30', out: [{ itemId: 'DM-0001', qty: 2 }], in: [{ itemId: 'DM-0019', qty: 1 }] })).json().voucherId);
    ids.push((await post('/api/job-work/material-out', { date: '2025-09-30', supplierLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 3 }] })).json().voucherId);
    await processOutbox({ force: true });
    for (const id of ids) {
      const o = await outbox(id);
      expect(o.status, `${id}: ${o.last_error}`).toBe('sent');
    }
    expect((await get(`/api/tally/preview/${s}`)).body).toContain(`REMOTEID="${s}"`);
  });
});

describe('reconciliation', () => {
  it('IMS and Tally agree on stock and party balances after everything is pushed', async () => {
    // queue any stragglers (earlier tests leave some failed/dead entries for rejected cases, which were fixed or are cancelled below)
    await pool.query(`update tally_outbox set status='pending', attempts=0, next_attempt_at=now() where status in ('failed','dead')`);
    await processOutbox({ force: true, limit: 200 });
    const open = (await pool.query(`select voucher_id, last_error from tally_outbox where status <> 'sent'`)).rows;
    expect(open).toEqual([]);
    const r = await reconcile();
    expect(r.summary.stockItems).toBeGreaterThan(300);
    expect(r.stockMismatches.filter((m) => m.name !== 'Demo Tally-Only Item')).toEqual([]);
    expect(r.partyMismatches).toEqual([]);
    expect(r.summary.signConventionFlipped).toBe(false);
  });
  it('detects a real discrepancy introduced in Tally', async () => {
    mock.state.items.get('Demo Fabric 01')!.closing += 7;
    const r = await reconcile();
    const m = r.stockMismatches.find((x) => x.name === 'Demo Fabric 01')!;
    expect(m.diff).toBeCloseTo(-7, 3);
    mock.state.items.get('Demo Fabric 01')!.closing -= 7;
  });
  it('exposes reconcile and outbox over the API with role protection', async () => {
    expect((await get('/api/tally/reconcile')).statusCode).toBe(200);
    expect((await get('/api/tally/outbox?status=sent')).json().length).toBeGreaterThan(5);
    const store = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'store', password: 'store123' } });
    const h = { authorization: `Bearer ${store.json().token}` };
    expect((await app.inject({ method: 'POST', url: '/api/tally/pull-masters', headers: h })).statusCode).toBe(403);
  });
});

describe('push masters', () => {
  it('pushes IMS-created items', async () => {
    const r = await post('/api/items', { name: 'Demo Test Jogger 2', unit: 'pcs', stockGroup: 'Lower - Sport', category: 'Lower', hsn: '6103', gstRate: 5 });
    expect(r.statusCode).toBe(201);
    const out = await pushMasters();
    expect(out.items).toBeGreaterThanOrEqual(1);
    expect(mock.state.items.has('Demo Test Jogger 2')).toBe(true);
  });
});

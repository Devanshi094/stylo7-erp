import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { freshApp, login, admin, stockOf } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { validateImport } from '../src/importer/validate.js';
import { config } from '../src/config.js';

let app: Awaited<ReturnType<typeof freshApp>>;
let A: { authorization: string };
const post = (url: string, payload: unknown, h = A) => app.inject({ method: 'POST', url, payload: payload as any, headers: h });
const get = (url: string, h = A) => app.inject({ method: 'GET', url, headers: h });

beforeAll(async () => { app = await freshApp(); A = await admin(app); });
afterAll(async () => { await app.close(); await pool.end(); });

describe('import validation (Phase 1)', () => {
  it('all dataset checks pass', async () => {
    const checks = await validateImport(config.datasetDir);
    const failed = checks.filter((c) => !c.ok);
    expect(failed).toEqual([]);
    expect(checks.length).toBeGreaterThan(25);
  });
});

describe('auth & roles', () => {
  it('rejects unauthenticated and bad logins', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/items' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'nope' } })).statusCode).toBe(401);
  });
  it('enforces role permissions', async () => {
    const sales = await login(app, 'sales', 'sales123');
    const sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' limit 1`)).rows[0].ledger_id;
    const r = await post('/api/vouchers', { type: 'Purchase', date: '2025-09-30', partyLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 1, rate: 1 }] }, sales);
    expect(r.statusCode).toBe(403);
    expect((await get('/api/admin/users', sales)).statusCode).toBe(403);
    const acct = await login(app, 'accounts', 'accounts123');
    expect((await post('/api/items', { name: 'x', unit: 'pcs' }, acct)).statusCode).toBe(403);
  });
});

describe('masters & stock', () => {
  it('lists and filters items with stock', async () => {
    const r = (await get('/api/items?category=Lower&style=Sport&size=XL&pageSize=100')).json();
    expect(r.total).toBe(5);
    expect(r.rows[0]).toHaveProperty('closing_qty');
    expect((await get('/api/items?q=Fabric')).json().total).toBe(13);
  });
  it('stock ledger running balance ends at the current stock', async () => {
    const l = (await get('/api/stock/ledger?itemId=DM-0019')).json();
    expect(l.rows[0].balance).toBe(Number(l.item.closing_qty));
  });
  it('creates an item and a party with GSTIN validation', async () => {
    const r = await post('/api/items', { name: 'Demo Test Jogger', unit: 'pcs', category: 'Lower', hsn: '6103', gstRate: 5, sellingRate: 400 });
    expect(r.statusCode).toBe(201);
    expect(r.json().itemId).toMatch(/^DM-\d{4}$/);
    const bad = await post('/api/parties', { name: 'Bad GST Co', role: 'Customer', gstin: '27AAPFU0939F1Z9' });
    expect(bad.statusCode).toBe(400);
    const { gstinCheckChar } = await import('../src/gst/rules.js');
    const g = '24AAPFU0939F1Z' + gstinCheckChar('24AAPFU0939F1Z');
    const ok = await post('/api/parties', { name: 'Gujarat Retail Test', role: 'Customer', gstin: g, creditDays: 20 });
    expect(ok.statusCode).toBe(201);
    expect((await pool.query(`select state_code from ledgers where ledger_id=$1`, [ok.json().ledgerId])).rows[0].state_code).toBe('24');
  });
});

describe('sales / purchase / returns with GST', () => {
  const item = 'DM-0019';  // Demo Lower Everyday S Navy
  let interParty = '', intraParty = '';
  beforeAll(async () => {
    interParty = (await pool.query(`select ledger_id from ledgers where name='Gujarat Retail Test'`)).rows[0].ledger_id;
    intraParty = (await pool.query(`select ledger_id from ledgers where role='Customer' and state_code='27' order by ledger_id limit 1`)).rows[0].ledger_id;
    await pool.query(`update items set opening_qty = opening_qty + 500 where item_id=$1`, [item]);
  });

  it('intra-state sale: CGST+SGST, stock falls, bill and ledger entries created and balanced', async () => {
    const before = await stockOf(item);
    const r = await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 10, rate: 200 }] });
    expect(r.statusCode).toBe(201);
    const { voucherId, net, tax, total } = r.json();
    expect([net, tax, total]).toEqual([2000, 100, 2100]);
    expect(await stockOf(item)).toBe(before - 10);
    const v = (await get(`/api/vouchers/${voucherId}`)).json();
    expect(v.lines[0]).toMatchObject({ cgst: 50, sgst: 50, igst: 0, gst_rate: 5 });
    expect(v.entries.reduce((s: number, e: any) => s + e.signed_amount, 0)).toBeCloseTo(0, 2);
    expect((await pool.query(`select remaining from bills where bill_reference=$1`, [voucherId])).rows[0].remaining).toBe(2100);
    expect(v.tally_status).toBe('pending');
  });
  it('inter-state sale uses IGST', async () => {
    const r = await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: interParty, lines: [{ itemId: item, qty: 5, rate: 200 }] });
    const v = (await get(`/api/vouchers/${r.json().voucherId}`)).json();
    expect(v.lines[0]).toMatchObject({ cgst: 0, sgst: 0, igst: 50 });
    expect(v.place_of_supply).toBe('24');
  });
  it('blocks overselling with 409 and leaves stock unchanged', async () => {
    const before = await stockOf(item);
    const r = await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: item, qty: before + 1, rate: 200 }] });
    expect(r.statusCode).toBe(409);
    expect(await stockOf(item)).toBe(before);
  });
  it('concurrent sales cannot oversell', async () => {
    await pool.query(`update items set opening_qty = opening_qty - ($2 - 15) - 0 where item_id=$1`, [item, await stockOf(item)]); // leave exactly 15
    expect(await stockOf(item)).toBe(15);
    const rs = await Promise.all([1, 2, 3].map(() => post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 10, rate: 200 }] })));
    expect(rs.filter((r) => r.statusCode === 201).length).toBe(1);
    expect(await stockOf(item)).toBe(5);
    await pool.query(`update items set opening_qty = opening_qty + 500 where item_id=$1`, [item]);
  });
  it('rejects party/type mismatch and unknown items', async () => {
    const supplier = (await pool.query(`select ledger_id from ledgers where role='Supplier' limit 1`)).rows[0].ledger_id;
    expect((await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: supplier, lines: [{ itemId: item, qty: 1, rate: 1 }] })).statusCode).toBe(400);
    expect((await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: 'NOPE', qty: 1, rate: 1 }] })).statusCode).toBe(404);
    expect((await post('/api/vouchers', { type: 'Sales', date: '30-09-2025', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 1, rate: 1 }] })).statusCode).toBe(400);
  });
  it('credit note returns stock, reduces the bill and cannot exceed the invoice', async () => {
    const s = (await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 10, rate: 100 }] })).json();
    const before = await stockOf(item);
    const cn = await post('/api/vouchers', { type: 'Credit Note', date: '2025-09-30', partyLedgerId: intraParty, refVoucherId: s.voucherId, lines: [{ itemId: item, qty: 4, rate: 100 }] });
    expect(cn.statusCode).toBe(201);
    expect(await stockOf(item)).toBe(before + 4);
    expect((await pool.query(`select remaining from bills where bill_reference=$1`, [s.voucherId])).rows[0].remaining).toBeCloseTo(1050 - 420, 2);
    const over = await post('/api/vouchers', { type: 'Credit Note', date: '2025-09-30', partyLedgerId: intraParty, refVoucherId: s.voucherId, lines: [{ itemId: item, qty: 7, rate: 100 }] });
    expect(over.statusCode).toBe(409);
  });
  it('purchase adds stock and a payable bill; debit note reverses', async () => {
    const sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' order by ledger_id limit 1`)).rows[0].ledger_id;
    const before = await stockOf('DM-0001');
    const p = (await post('/api/vouchers', { type: 'Purchase', date: '2025-09-30', partyLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 100, rate: 90 }] })).json();
    expect(await stockOf('DM-0001')).toBe(before + 100);
    expect((await pool.query(`select bill_kind from bills where bill_reference=$1`, [p.voucherId])).rows[0].bill_kind).toBe('Payable');
    const dn = await post('/api/vouchers', { type: 'Debit Note', date: '2025-09-30', partyLedgerId: sup, refVoucherId: p.voucherId, lines: [{ itemId: 'DM-0001', qty: 20, rate: 90 }] });
    expect(dn.statusCode).toBe(201);
    expect(await stockOf('DM-0001')).toBe(before + 80);
  });
  it('orders are non-posting: no stock or ledger effect', async () => {
    const before = await stockOf(item);
    const so = (await post('/api/vouchers', { type: 'Sales Order', date: '2025-09-30', dueDate: '2025-10-14', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 3, rate: 200 }] })).json();
    expect(await stockOf(item)).toBe(before);
    expect((await pool.query(`select count(*)::int n from ledger_entries where voucher_id=$1`, [so.voucherId])).rows[0].n).toBe(0);
  });
  it('cancel restores stock and removes the bill while unsent', async () => {
    const before = await stockOf(item);
    const s = (await post('/api/vouchers', { type: 'Sales', date: '2025-09-30', partyLedgerId: intraParty, lines: [{ itemId: item, qty: 2, rate: 200 }] })).json();
    expect(await stockOf(item)).toBe(before - 2);
    expect((await post(`/api/vouchers/${s.voucherId}/cancel`, {})).statusCode).toBe(200);
    expect(await stockOf(item)).toBe(before);
    expect((await pool.query(`select count(*)::int n from bills where bill_reference=$1`, [s.voucherId])).rows[0].n).toBe(0);
    expect((await post(`/api/vouchers/${s.voucherId}/cancel`, {})).statusCode).toBe(409);
    const imported = (await pool.query(`select voucher_id from vouchers where voucher_number='D-SAL-00001'`)).rows[0].voucher_id;
    expect((await post(`/api/vouchers/${imported}/cancel`, {})).statusCode).toBe(409);   // imported vouchers are Tally's
  });
});

describe('GST reports', () => {
  it('summary totals equal the sum of voucher taxes (outward net of credit notes)', async () => {
    const s = (await get('/api/gst/summary?from=2025-04-01&to=2025-09-29')).json();    // imported history only
    const q = (await pool.query(`select coalesce(sum(case when voucher_type='Credit Note' then -tax_amount else tax_amount end),0) t from vouchers where voucher_type in ('Sales','Credit Note') and date between '2025-04-01' and '2025-09-29' and status='posted'`)).rows[0].t;
    const got = s.outwardTotal.cgst + s.outwardTotal.sgst + s.outwardTotal.igst;
    expect(got).toBeCloseTo(q, 1);
    expect(s.outward.length).toBe(1);
    expect(s.outward[0].rate).toBe(5);
    expect(s.netLiability.total).toBeCloseTo(got - (s.inwardTotal.cgst + s.inwardTotal.sgst + s.inwardTotal.igst), 1);
    const h = (await get('/api/gst/hsn?from=2025-04-01&to=2025-09-29')).json();
    expect(h.length).toBeGreaterThan(0);
    expect(h.reduce((a: number, r: any) => a + r.taxable, 0)).toBeCloseTo(s.outwardTotal.taxable, 1);
  });
  it('validates GSTIN over the API and lists parties missing GSTIN', async () => {
    expect((await post('/api/gst/validate-gstin', { gstin: 'bad' })).json().valid).toBe(false);
    expect((await get('/api/gst/missing-gstin')).json().length).toBeGreaterThan(100);
  });
});

describe('production (Phase 3)', () => {
  const fg = 'DM-0019';
  it('BOM lists components with stock and unit cost', async () => {
    const b = (await get(`/api/boms/${fg}`)).json();
    expect(b.components.length).toBe(5);
    expect(b.unitCost).toBeGreaterThan(0);
  });
  it('completing an order consumes the BOM and produces the item; variance is zero when BOM is followed', async () => {
    const before = await stockOf(fg);
    const comps = (await get(`/api/boms/${fg}`)).json().components;
    const consBefore = await Promise.all(comps.map((c: any) => stockOf(c.component_item_id)));
    const po = await post('/api/production-orders', { finishedItemId: fg, qty: 20 });
    expect(po.statusCode).toBe(201);
    const done = await post(`/api/production-orders/${po.json().id}/complete`, { date: '2025-09-30' });
    expect(done.statusCode).toBe(200);
    expect(await stockOf(fg)).toBe(before + 20);
    for (let i = 0; i < comps.length; i++) expect(await stockOf(comps[i].component_item_id)).toBeCloseTo(consBefore[i] - Number(comps[i].qty_per_piece) * 20, 2);
    const v = (await get(`/api/production-orders/${po.json().id}/variance`)).json();
    expect(v.every((r: any) => Math.abs(r.variance_qty) < 0.0011)).toBe(true);
    expect((await post(`/api/production-orders/${po.json().id}/complete`, { date: '2025-09-30' })).statusCode).toBe(409);
  });
  it('actual consumption differing from the BOM shows up as variance (the 4-vs-5 component case)', async () => {
    const comps = (await get(`/api/boms/${fg}`)).json().components;
    const po = (await post('/api/production-orders', { finishedItemId: fg, qty: 10 })).json();
    const actual = comps.slice(0, 4).map((c: any) => ({ itemId: c.component_item_id, qty: Number(c.qty_per_piece) * 10 * 1.1 }));
    await post(`/api/production-orders/${po.id}/complete`, { date: '2025-09-30', actual });
    const v = (await get(`/api/production-orders/${po.id}/variance`)).json();
    const missing = v.find((r: any) => r.item_id === comps[4].component_item_id);
    expect(missing.actual_qty).toBe(0);
    expect(missing.variance_qty).toBeLessThan(0);
    expect(v.find((r: any) => r.item_id === comps[0].component_item_id).variance_qty).toBeGreaterThan(0);
  });
  it('stock journal and material-out refuse to drive stock negative', async () => {
    const r = await post('/api/stock-journals', { date: '2025-09-30', out: [{ itemId: 'DM-0001', qty: 1e9 }], in: [{ itemId: fg, qty: 1 }] });
    expect(r.statusCode).toBe(409);
    const sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' limit 1`)).rows[0].ledger_id;
    expect((await post('/api/job-work/material-out', { date: '2025-09-30', supplierLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 1e9 }] })).statusCode).toBe(409);
    const ok = await post('/api/job-work/material-out', { date: '2025-09-30', supplierLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 5 }] });
    expect(ok.statusCode).toBe(201);
  });
});

describe('reports & exports', () => {
  it('dashboard returns key figures', async () => {
    const d = (await get('/api/dashboard')).json();
    expect(d.stock.items).toBeGreaterThan(300);
    expect(d.receivables.total).toBeGreaterThan(0);
    expect(d.monthly.length).toBeGreaterThanOrEqual(6);
  });
  it('exports a valid xlsx', async () => {
    const r = await get('/api/export/stock.xlsx');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.rawPayload.subarray(0, 2).toString()).toBe('PK');
  });
  it('sales analysis by dimension, ageing and slow movers respond', async () => {
    expect((await get('/api/reports/sales-analysis?by=size')).json().length).toBeGreaterThan(0);
    expect((await get('/api/reports/ageing?kind=Receivable')).json().length).toBeGreaterThan(0);
    expect((await get('/api/reports/slow-movers')).statusCode).toBe(200);
  });
});

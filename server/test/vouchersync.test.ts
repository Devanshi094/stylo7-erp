import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { freshApp, admin } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { startMockTally, type MockTally } from '../src/tally/mockServer.js';
import { processOutbox, lookupByReference } from '../src/tally/outbox.js';
import { deleteVoucherXml, ledgerMasterXml } from '../src/tally/xml.js';
import { pullLedgerVouchers, parseTallyVouchers, syncChanges } from '../src/tally/vouchersync.js';
import { reconcile } from '../src/tally/sync.js';
import { tallyPost } from '../src/tally/client.js';

let app: Awaited<ReturnType<typeof freshApp>>; let A: { authorization: string }; let mock: MockTally;
const post = (url: string, payload: unknown = {}) => app.inject({ method: 'POST', url, payload: payload as any, headers: A });
const customer = 'L0024', bank = 'Demo Settlement Bank', custName = 'Demo Customer 004';

// a receipt exactly as someone would key it in Tally (no REFERENCE, auto-numbered)
const receiptXml = (amount: number, bill: string, billType = 'Agst Ref') => `<ENVELOPE><HEADER><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${mock.state.company}</SVCURRENTCOMPANY></STATICVARIABLES></DESC><DATA><TALLYMESSAGE>
<VOUCHER VCHTYPE="Receipt" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Receipt</VOUCHERTYPENAME><NARRATION>keyed in Tally</NARRATION><PARTYLEDGERNAME>${custName}</PARTYLEDGERNAME>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>${bank}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amount}</AMOUNT></ALLLEDGERENTRIES.LIST>
<ALLLEDGERENTRIES.LIST><LEDGERNAME>${custName}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${amount}</AMOUNT><BILLALLOCATIONS.LIST><NAME>${bill}</NAME><BILLTYPE>${billType}</BILLTYPE><AMOUNT>${amount}</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
</VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`;

beforeAll(async () => {
  app = await freshApp(); A = await admin(app);
  await pool.query(`update items set opening_qty = opening_qty + 100 where item_id='DM-0019'`);
  mock = await startMockTally();
  await pool.query(`update settings set value = value || $1::jsonb where key='tally'`, [JSON.stringify({ url: mock.url })]);
  mock.state.items.get('Demo Lower Everyday S Navy')!.closing += 100;
});
afterAll(async () => { await mock.close(); await app.close(); await pool.end(); });

describe('Tally -> IMS receipts and payments', () => {
  let invoice = '';
  it('a receipt keyed in Tally settles the IMS bill, and party balances then reconcile', async () => {
    invoice = (await post('/api/vouchers', { type: 'Sales', date: '2025-08-31', partyLedgerId: customer, lines: [{ itemId: 'DM-0019', qty: 10, rate: 200 }] })).json().voucherId;
    await processOutbox({ force: true });
    expect((await pool.query(`select remaining from bills where bill_reference=$1`, [invoice])).rows[0].remaining).toBe(2100);

    await tallyPost(receiptXml(500, invoice), mock.url);                         // entered directly in Tally
    expect((await reconcile()).summary.partyMismatches).toBe(1);                 // IMS does not know about it yet

    const r = await pullLedgerVouchers();
    expect(r).toMatchObject({ imported: 1, billsSettled: 1, warnings: [] });
    expect((await pool.query(`select remaining, status from bills where bill_reference=$1`, [invoice])).rows[0]).toMatchObject({ remaining: 1600, status: 'Open' });
    const v = (await pool.query(`select voucher_type, source, party_name, total_amount from vouchers where voucher_id like 'TLY-%'`)).rows;
    expect(v).toEqual([{ voucher_type: 'Receipt', source: 'tally', party_name: custName, total_amount: 500 }]);
    expect((await reconcile()).summary.partyMismatches).toBe(0);
  });
  it('is idempotent: pulling again imports nothing', async () => {
    const r = await pullLedgerVouchers();
    expect(r.imported).toBe(0);
    expect(r.alreadyKnown).toBeGreaterThanOrEqual(1);
    expect((await pool.query(`select remaining from bills where bill_reference=$1`, [invoice])).rows[0].remaining).toBe(1600);
  });
  it('a full settlement marks the bill Paid', async () => {
    await tallyPost(receiptXml(1600, invoice), mock.url);
    await pullLedgerVouchers();
    expect((await pool.query(`select remaining, status from bills where bill_reference=$1`, [invoice])).rows[0]).toMatchObject({ remaining: 0, status: 'Paid' });
  });
  it('vouchers the IMS already has (matched by REFERENCE) are not imported again', async () => {
    const before = (await pool.query(`select count(*)::int n from vouchers`)).rows[0].n;
    // the IMS-created sales voucher is a "Sales" in Tally, but a Receipt carrying an existing IMS number must be treated as known
    await tallyPost(receiptXml(1, invoice).replace('<NARRATION>', `<REFERENCE>${invoice}</REFERENCE><NARRATION>`), mock.url).catch(() => {});
    const r = await pullLedgerVouchers();
    expect(r.imported).toBe(0);
    expect((await pool.query(`select count(*)::int n from vouchers`)).rows[0].n).toBe(before);
  });
  it('warns about unknown bills and unbalanced or unknown-ledger vouchers instead of failing', async () => {
    await tallyPost(receiptXml(10, 'NO-SUCH-BILL'), mock.url);
    const r = await pullLedgerVouchers();
    expect(r.imported).toBe(1);
    expect(r.warnings.join(' ')).toMatch(/does not have/);
  });
  it('parses the live response shape (typed elements, empty bill lists, optional/cancelled vouchers)', () => {
    const xml = `<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER REMOTEID="x"><DATE TYPE="Date">20250502</DATE><GUID>g-1</GUID><NARRATION TYPE="String">n</NARRATION><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><VOUCHERNUMBER>7</VOUCHERNUMBER><REFERENCE TYPE="String">D-PAY-00007</REFERENCE>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME TYPE="String">Demo Supplier 001</LEDGERNAME><AMOUNT TYPE="Amount">-50.00</AMOUNT><BILLALLOCATIONS.LIST><NAME>D-PUR-1</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT TYPE="Amount">-50.00</AMOUNT></BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME TYPE="String">Cash</LEDGERNAME><AMOUNT TYPE="Amount">50.00</AMOUNT><BILLALLOCATIONS.LIST>      </BILLALLOCATIONS.LIST></ALLLEDGERENTRIES.LIST></VOUCHER>
      <VOUCHER><GUID>g-2</GUID><ISOPTIONAL>Yes</ISOPTIONAL><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>`;
    const v = parseTallyVouchers(xml);
    expect(v).toHaveLength(2);
    expect(v[0]).toMatchObject({ guid: 'g-1', type: 'Payment', date: '2025-05-02', reference: 'D-PAY-00007', cancelled: false });
    expect(v[0].entries[0].bills).toEqual([{ name: 'D-PUR-1', billType: 'Agst Ref', amount: -50 }]);
    expect(v[0].entries[1].bills).toEqual([]);
    expect(v[1].cancelled).toBe(true);
  });
  it('is available over the API for accounts/admin only', async () => {
    expect((await post('/api/tally/pull-vouchers')).statusCode).toBe(200);
    const s = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'sales', password: 'sales123' } });
    expect((await app.inject({ method: 'POST', url: '/api/tally/pull-vouchers', headers: { authorization: `Bearer ${s.json().token}` } })).statusCode).toBe(403);
  });
});

describe('changes made in Tally show up without a full pull', () => {
  const stock = async () => Number((await pool.query(`select closing_qty from stock_on_hand where item_id='DM-0019'`)).rows[0].closing_qty);
  const status = async (id: string) => (await pool.query(`select status from vouchers where voucher_id=$1`, [id])).rows[0].status;
  const changedOnly = () => mock.state.requests.filter((r) => r.includes('VoucherTypeName')).length;

  it('a delete cancels that sale only, and nothing is read while Tally is unchanged', async () => {
    const make = async () => (await post('/api/vouchers', { type: 'Sales', date: '2025-08-31', partyLedgerId: customer, lines: [{ itemId: 'DM-0019', qty: 2, rate: 200 }] })).json().voucherId as string;
    const before = await stock();
    const gone = await make(), kept = await make();
    await processOutbox({ force: true });
    expect((await syncChanges())!.imported).toBe(0);                 // first run reads everything once
    const full = changedOnly();
    const quiet = mock.state.requests.length;
    expect(await syncChanges()).toBeNull();
    expect(mock.state.requests.length).toBe(quiet + 1);             // only the counter was asked
    const [inTally] = await lookupByReference(gone, '2025-08-31');
    await tallyPost(deleteVoucherXml(mock.state.company, 'Sales', inTally.number, inTally.date), mock.url);   // deleted by a person in Tally
    expect((await syncChanges())!.deleted).toBe(1);
    expect(changedOnly()).toBe(full);                               // no voucher-type-by-type re-read
    expect(await status(gone)).toBe('cancelled');
    expect(await status(kept)).toBe('posted');
    expect(await stock()).toBe(before - 2);
    // leave no trace for the tests below
    await post(`/api/vouchers/${kept}/cancel`, { reason: 'test tidy up' });
    await processOutbox({ force: true });
    await syncChanges();
  });

  it('a new receipt and a new party keyed in Tally arrive on the next check', async () => {
    await tallyPost(ledgerMasterXml(mock.state.company, { name: 'Demo Walk In Buyer', group: 'Sundry Debtors', billwise: true }, {} as any), mock.url);
    await tallyPost(receiptXml(10, 'ADV-QUICK', 'Advance'), mock.url);
    const r = (await syncChanges())!;
    expect(r.imported).toBe(1);
    expect((await pool.query(`select 1 from ledgers where name='Demo Walk In Buyer'`)).rowCount).toBe(1);
    const [v] = [...mock.state.vouchers.values()].filter((x) => x.entries.some((e) => e.bills.some((b) => b.name === 'ADV-QUICK')));
    await tallyPost(deleteVoucherXml(mock.state.company, 'Receipt', v.number, v.date), mock.url);
    expect((await syncChanges())!.deleted).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('Tally -> IMS sales, purchases and stock vouchers entered directly in Tally', () => {
  let app2: Awaited<ReturnType<typeof freshApp>>; let mock2: MockTally;
  const env = (company: string, body: string) => `<ENVELOPE><HEADER><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${company}</SVCURRENTCOMPANY></STATICVARIABLES></DESC><DATA><TALLYMESSAGE>${body}</TALLYMESSAGE></DATA></BODY></ENVELOPE>`;
  const line = (item: string, qty: number, rate: number, unit: string, inward: boolean, ledger?: string) => `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${item}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${inward ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE>${rate}.00/${unit}</RATE><AMOUNT>${inward ? '-' : ''}${qty * rate}.00</AMOUNT><ACTUALQTY>${qty} ${unit}</ACTUALQTY><BILLEDQTY>${qty} ${unit}</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME></BATCHALLOCATIONS.LIST>${ledger ? `<ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>${ledger}</LEDGERNAME><ISDEEMEDPOSITIVE>${inward ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${inward ? '-' : ''}${qty * rate}.00</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>` : ''}</ALLINVENTORYENTRIES.LIST>`;
  const sales = (item: string, qty: number, rate: number) => env(mock2.state.company, `<VOUCHER VCHTYPE="Sales" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><NARRATION>keyed in Tally</NARRATION><PARTYLEDGERNAME>${custName}</PARTYLEDGERNAME>${line(item, qty, rate, 'pcs', false, 'Demo Domestic Sales')}
    <LEDGERENTRIES.LIST><LEDGERNAME>Demo Output Tax</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${qty * rate * 0.05}</AMOUNT></LEDGERENTRIES.LIST>
    <LEDGERENTRIES.LIST><LEDGERNAME>${custName}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-${qty * rate * 1.05}</AMOUNT><BILLALLOCATIONS.LIST><NAME>TALLY-INV-1</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>-${qty * rate * 1.05}</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST></VOUCHER>`);

  beforeAll(async () => {
    app2 = await freshApp(); mock2 = await startMockTally();
    await pool.query(`update settings set value = value || $1::jsonb where key='tally'`, [JSON.stringify({ url: mock2.url })]);
  });
  afterAll(async () => { await mock2.close(); await app2.close(); });
  const stock = async (id: string) => Number((await pool.query(`select closing_qty from stock_on_hand where item_id=$1`, [id])).rows[0].closing_qty);

  it('imports a sale keyed in Tally: stock, GST split, ledger postings and the bill', async () => {
    const before = await stock('DM-0019');
    await tallyPost(sales('Demo Lower Everyday S Navy', 4, 200), mock2.url);
    expect((await reconcile()).summary.stockMismatches).toBe(1);                       // Tally moved, IMS has not
    const r = await pullLedgerVouchers();
    expect(r).toMatchObject({ imported: 1, billsCreated: 1, warnings: [] });
    expect(r.byType).toEqual({ Sales: 1 });
    expect(await stock('DM-0019')).toBe(before - 4);
    const v = (await pool.query(`select * from vouchers where source='tally'`)).rows[0];
    expect(v).toMatchObject({ voucher_type: 'Sales', party_name: custName, net_amount: 800, tax_amount: 40, total_amount: 840, status: 'posted' });
    const l = (await pool.query(`select * from inventory_lines where voucher_id=$1`, [v.voucher_id])).rows[0];
    expect(l).toMatchObject({ item_id: 'DM-0019', qty: 4, stock_direction: 'OUT', stock_change: -4, gst_rate: 5, cgst: 20, sgst: 20, igst: 0 });
    const sum = (await pool.query(`select sum(signed_amount) s, count(*)::int n from ledger_entries where voucher_id=$1`, [v.voucher_id])).rows[0];
    expect(Math.abs(sum.s)).toBeLessThan(0.005); expect(sum.n).toBe(3);                  // party, sales ledger, tax
    expect((await pool.query(`select bill_kind, original_total, remaining from bills where bill_reference='TALLY-INV-1'`)).rows[0]).toMatchObject({ bill_kind: 'Receivable', original_total: 840, remaining: 840 });
    const rec = await reconcile();
    expect(rec.summary.stockMismatches).toBe(0); expect(rec.summary.partyMismatches).toBe(0);
  });
  it('is idempotent', async () => {
    const r = await pullLedgerVouchers();
    expect(r.imported).toBe(0);
    expect((await pool.query(`select count(*)::int n from vouchers where source='tally'`)).rows[0].n).toBe(1);
  });
  it('imports a purchase, a stock journal and a material-out; the stock then reconciles', async () => {
    const sup = (await pool.query(`select name from ledgers where role='Supplier' order by ledger_id limit 1`)).rows[0].name;
    const purchase = env(mock2.state.company, `<VOUCHER VCHTYPE="Purchase" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Purchase</VOUCHERTYPENAME><PARTYLEDGERNAME>${sup}</PARTYLEDGERNAME>${line('Demo Fabric 01', 10, 90, 'mtr', true, 'Demo Material Purchases')}
      <LEDGERENTRIES.LIST><LEDGERNAME>Demo Input Tax</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-45</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>${sup}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>945</AMOUNT><BILLALLOCATIONS.LIST><NAME>TALLY-PUR-1</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>945</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST></VOUCHER>`);
    const sj = env(mock2.state.company, `<VOUCHER VCHTYPE="Stock Journal" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME><NARRATION>keyed in Tally</NARRATION>${line('Demo Fabric 01', 3, 90, 'mtr', false)}${line('Demo Lower Everyday S Navy', 1, 150, 'pcs', true)}</VOUCHER>`);
    const mo = env(mock2.state.company, `<VOUCHER VCHTYPE="Material Out" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Material Out</VOUCHERTYPENAME><PARTYLEDGERNAME>${sup}</PARTYLEDGERNAME>${line('Demo Fabric 01', 2, 90, 'mtr', false)}</VOUCHER>`);
    for (const x of [purchase, sj, mo]) await tallyPost(x, mock2.url);
    const f1 = await stock('DM-0001'), g1 = await stock('DM-0019');
    const r = await pullLedgerVouchers();
    expect(r).toMatchObject({ imported: 3, warnings: [] });
    expect(r.byType).toEqual({ Purchase: 1, 'Stock Journal': 1, 'Material Out': 1 });
    expect(await stock('DM-0001')).toBeCloseTo(f1 + 10 - 3 - 2, 3);
    expect(await stock('DM-0019')).toBe(g1 + 1);
    const rec = await reconcile();
    expect(rec.summary.stockMismatches).toBe(0); expect(rec.summary.partyMismatches).toBe(0);
    expect((await pool.query(`select bill_kind, remaining from bills where bill_reference='TALLY-PUR-1'`)).rows[0]).toMatchObject({ bill_kind: 'Payable', remaining: 945 });
  });
  it('a sales order does not move stock', async () => {
    const before = await stock('DM-0019');
    await tallyPost(env(mock2.state.company, `<VOUCHER VCHTYPE="Sales Order" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Sales Order</VOUCHERTYPENAME><PARTYLEDGERNAME>${custName}</PARTYLEDGERNAME>${line('Demo Lower Everyday S Navy', 5, 200, 'pcs', false)}</VOUCHER>`), mock2.url);
    const r = await pullLedgerVouchers();
    expect(r.byType).toEqual({ 'Sales Order': 1 });
    expect(await stock('DM-0019')).toBe(before);
    expect((await pool.query(`select count(*)::int n from ledger_entries le join vouchers v on v.voucher_id=le.voucher_id where v.voucher_type='Sales Order' and v.source='tally'`)).rows[0].n).toBe(0);
  });
  it('a credit note settles the bill and returns stock', async () => {
    const before = await stock('DM-0019');
    await tallyPost(env(mock2.state.company, `<VOUCHER VCHTYPE="Credit Note" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Credit Note</VOUCHERTYPENAME><PARTYLEDGERNAME>${custName}</PARTYLEDGERNAME>${line('Demo Lower Everyday S Navy', 1, 200, 'pcs', true, 'Demo Sales Returns')}
      <LEDGERENTRIES.LIST><LEDGERNAME>Demo Output Tax</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-10</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>${custName}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>210</AMOUNT><BILLALLOCATIONS.LIST><NAME>TALLY-INV-1</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>210</AMOUNT></BILLALLOCATIONS.LIST></LEDGERENTRIES.LIST></VOUCHER>`), mock2.url);
    const r = await pullLedgerVouchers();
    expect(r).toMatchObject({ imported: 1, billsSettled: 1 });
    expect(await stock('DM-0019')).toBe(before + 1);
    expect((await pool.query(`select remaining from bills where bill_reference='TALLY-INV-1'`)).rows[0].remaining).toBe(630);
    expect((await reconcile()).summary).toMatchObject({ stockMismatches: 0, partyMismatches: 0 });
  });
  it('skips (and reports) a voucher with an item the IMS does not know, leaving stock untouched', async () => {
    mock2.state.items.set('Demo Tally-Only Item', { parent: 'Fabric', unit: 'mtr', closing: 0 });
    await tallyPost(env(mock2.state.company, `<VOUCHER VCHTYPE="Stock Journal" ACTION="Create"><DATE>20250831</DATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME>${line('Demo Tally-Only Item', 5, 10, 'mtr', true)}${line('Demo Fabric 01', 1, 90, 'mtr', false)}</VOUCHER>`), mock2.url);
    const f = await stock('DM-0001');
    const r = await pullLedgerVouchers();
    expect(r.imported).toBe(0);
    expect(r.warnings.join(' ')).toMatch(/pull masters first.*Demo Tally-Only Item/s);
    expect(await stock('DM-0001')).toBe(f);
  });
  it('parses invoice lines the way live Tally returns them (typed elements, leading spaces in quantities)', () => {
    const v = parseTallyVouchers(`<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER><GUID>g</GUID><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><PARTYLEDGERNAME TYPE="String">P</PARTYLEDGERNAME><DATE TYPE="Date">20250831</DATE>
      <ALLINVENTORYENTRIES.LIST><STOCKITEMNAME TYPE="String">X</STOCKITEMNAME><ISDEEMEDPOSITIVE TYPE="Logical">No</ISDEEMEDPOSITIVE><RATE TYPE="Rate">218.00/pcs</RATE><AMOUNT TYPE="Amount">436.00</AMOUNT><ACTUALQTY TYPE="Quantity"> 2 pcs</ACTUALQTY><BATCHALLOCATIONS.LIST><GODOWNNAME TYPE="String">Main Location</GODOWNNAME></BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>
      <ALLLEDGERENTRIES.LIST><LEDGERNAME>A</LEDGERNAME><AMOUNT TYPE="Amount">1</AMOUNT></ALLLEDGERENTRIES.LIST><LEDGERENTRIES.LIST><LEDGERNAME>A</LEDGERNAME><AMOUNT TYPE="Amount">1</AMOUNT></LEDGERENTRIES.LIST></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>`)[0];
    expect(v.lines).toEqual([{ item: 'X', qty: 2, unit: 'pcs', rate: 218, amount: 436, isIn: false, godown: 'Main Location' }]);
    expect(v.party).toBe('P');
    expect(v.entries).toHaveLength(1);                  // not double counted
  });
});

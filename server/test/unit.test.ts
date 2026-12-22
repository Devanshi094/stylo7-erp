import { describe, it, expect } from 'vitest';
import { gstinCheckChar, validateGstin, splitTax, apparelRateForPrice, round2 } from '../src/gst/rules.js';
import { esc, voucherXml, parseImportResponse, parseBalance, type PushVoucher } from '../src/tally/xml.js';

const mkGstin = (first14: string) => first14 + gstinCheckChar(first14);

describe('GSTIN validation', () => {
  it('accepts a structurally valid GSTIN with the right checksum', () => {
    const g = mkGstin('27AAPFU0939F1Z');
    expect(validateGstin(g)).toMatchObject({ valid: true, stateCode: '27' });
  });
  it('rejects wrong checksum, bad format and unknown state', () => {
    const g = mkGstin('27AAPFU0939F1Z');
    const bad = g.slice(0, 14) + (g[14] === 'A' ? 'B' : 'A');
    expect(validateGstin(bad).valid).toBe(false);
    expect(validateGstin('NOTAGSTIN').valid).toBe(false);
    expect(validateGstin(mkGstin('99AAPFU0939F1Z')).valid).toBe(false);
  });
  it('is case-insensitive and trims', () => {
    expect(validateGstin('  ' + mkGstin('29ABCDE1234F1Z').toLowerCase() + ' ').valid).toBe(true);
  });
});

describe('GST split', () => {
  it('splits intra-state into equal CGST/SGST that sum exactly', () => {
    const s = splitTax(10.01, '27', '27');
    expect(s.igst).toBe(0);
    expect(round2(s.cgst + s.sgst)).toBe(10.01);
  });
  it('uses IGST for inter-state', () => {
    expect(splitTax(50, '27', '24')).toEqual({ cgst: 0, sgst: 0, igst: 50 });
  });
  it('apparel slab: <=2500 5%, above 18%', () => {
    expect(apparelRateForPrice(2500)).toBe(5);
    expect(apparelRateForPrice(2500.01)).toBe(18);
  });
});

describe('Tally XML', () => {
  it('escapes special and control characters', () => {
    expect(esc(`A&B <"x"> 'y'\u0001`)).toBe('A&amp;B &lt;&quot;x&quot;&gt; &apos;y&apos;');
  });
  it('parses balances', () => {
    expect(parseBalance('1,234.500 mtr')).toBe(1234.5);
    expect(parseBalance('-890050.00')).toBe(-890050);
    expect(parseBalance(undefined)).toBe(0);
    expect(parseBalance({ '#text': '176 pcs', '@_TYPE': 'Quantity' })).toBe(176);
  });
  it('parses import responses incl. line errors', () => {
    const r = parseImportResponse('<RESPONSE><CREATED>0</CREATED><ERRORS>2</ERRORS><LINEERROR>bad one</LINEERROR><LINEERROR>bad two</LINEERROR></RESPONSE>');
    expect(r).toMatchObject({ created: 0, errors: 2, lineErrors: ['bad one', 'bad two'] });
  });
  const sale: PushVoucher = {
    voucher_id: 'S7-SAL-000001', voucher_type: 'Sales', voucher_number: 'S7-SAL-000001', date: '2025-09-30', party_name: 'Demo Customer 001 & Co', narration: 'x < y',
    tax_amount: 50, place_of_supply: '24',
    lines: [{ item_name: 'Demo Lower Classic S Navy', unit: 'pcs', qty: 10, rate: 100, line_amount: 1000, stock_direction: 'OUT', godown: 'Main Location', accounting_ledger: 'Demo Domestic Sales', order_due_date: null, cgst: 0, sgst: 0, igst: 50 }],
    entries: [
      { ledger_name: 'Demo Customer 001 & Co', signed_amount: -1050, source: 'Ledger' },
      { ledger_name: 'Demo Domestic Sales', signed_amount: 1000, source: 'Inventory Allocation' },
      { ledger_name: 'Demo Output Tax', signed_amount: 50, source: 'Ledger' },
    ],
    bills: [{ bill_reference: 'S7-SAL-000001', bill_type: 'New Ref', signed_amount: -1050, due_date: '2025-10-15' }],
  };
  it('builds a Sales voucher: REMOTEID, escaped names, signs, bill credit period', () => {
    const x = voucherXml('CO & Sons', sale, { gstMode: 'demo', salesLedger: 'x', purchaseLedger: 'y' });
    expect(x).toContain('REMOTEID="S7-SAL-000001"');
    expect(x).toContain('<SVCURRENTCOMPANY>CO &amp; Sons</SVCURRENTCOMPANY>');
    expect(x).toContain('<PARTYLEDGERNAME>Demo Customer 001 &amp; Co</PARTYLEDGERNAME>');
    expect(x).toContain('<DATE>20250930</DATE>');
    expect(x).toContain('<AMOUNT>-1050.00</AMOUNT>');         // party debit
    expect(x).toContain('<BILLCREDITPERIOD>15 Days</BILLCREDITPERIOD>');
    expect(x).toContain('<ACTUALQTY>10 pcs</ACTUALQTY>');
    expect(x).toContain('<LEDGERNAME>Demo Output Tax</LEDGERNAME>');
  });
  it('in GST mode splits the tax ledger into IGST for inter-state', () => {
    const x = voucherXml('C', sale, { gstMode: 'gst', outputCgst: 'Output CGST', outputSgst: 'Output SGST', outputIgst: 'Output IGST' });
    expect(x).toContain('<LEDGERNAME>Output IGST</LEDGERNAME>');
    expect(x).not.toContain('Output CGST');
    expect(x).toContain('<PLACEOFSUPPLY>24</PLACEOFSUPPLY>');
  });
});

import { XMLParser } from 'fast-xml-parser';

// ---- escaping / formatting ----
export const esc = (v: unknown) =>
  String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export const tallyDate = (d: string) => d.replaceAll('-', '');
const amt = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const qtyStr = (q: number, unit: string) => `${Number(q.toFixed(3))} ${unit}`;

const ARRAY_TAGS = new Set(['ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIESIN.LIST', 'INVENTORYENTRIESOUT.LIST', 'LEDGERENTRIES.LIST', 'ALLLEDGERENTRIES.LIST', 'VOUCHER', 'LEDGER', 'STOCKITEM', 'STOCKGROUP', 'UNIT', 'COMPANY', 'TALLYMESSAGE', 'BILLALLOCATIONS.LIST', 'BATCHALLOCATIONS.LIST']);
export const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, trimValues: true, isArray: (name) => ARRAY_TAGS.has(name) });

// ---- request envelopes ----
const wrapImport = (company: string, report: string, messages: string) => `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>${esc(report)}</ID></HEADER>
 <BODY>
  <DESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></DESC>
  <DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${messages}</TALLYMESSAGE></DATA>
 </BODY>
</ENVELOPE>`;

export function collectionRequest(opts: { company?: string; id: string; type: string; fetch: string[]; from?: string; to?: string; filterFormula?: string }) {
  const sv = [
    '<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>',
    opts.company ? `<SVCURRENTCOMPANY>${esc(opts.company)}</SVCURRENTCOMPANY>` : '',
    opts.from ? `<SVFROMDATE>${tallyDate(opts.from)}</SVFROMDATE>` : '',
    opts.to ? `<SVTODATE>${tallyDate(opts.to)}</SVTODATE>` : '',
  ].join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${esc(opts.id)}</ID></HEADER>
 <BODY><DESC>
  <STATICVARIABLES>${sv}</STATICVARIABLES>
  <TDL><TDLMESSAGE>
   <COLLECTION NAME="${esc(opts.id)}" ISMODIFY="No">
    <TYPE>${esc(opts.type)}</TYPE>
    <FETCH>${opts.fetch.map(esc).join(',')}</FETCH>
    ${opts.filterFormula ? '<FILTERS>S7Filter</FILTERS>' : ''}
   </COLLECTION>
   ${opts.filterFormula ? `<SYSTEM TYPE="Formulae" NAME="S7Filter">${esc(opts.filterFormula)}</SYSTEM>` : ''}
  </TDLMESSAGE></TDL>
 </DESC></BODY>
</ENVELOPE>`;
}

export const companyListRequest = () => collectionRequest({ id: 'S7CompanyList', type: 'Company', fetch: ['NAME'] });

// ---- master XML ----
export interface TaxLedgerCfg { gstMode: 'demo' | 'gst'; [k: string]: any }

export function ledgerMasterXml(company: string, l: { name: string; group: string; billwise: boolean; gstin?: string | null; stateName?: string | null }, cfg: TaxLedgerCfg) {
  const gst = cfg.gstMode === 'gst' && l.gstin
    ? `<COUNTRYNAME>India</COUNTRYNAME><LEDSTATENAME>${esc(l.stateName ?? '')}</LEDSTATENAME><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE><PARTYGSTIN>${esc(l.gstin)}</PARTYGSTIN>` : '';
  return wrapImport(company, 'All Masters', `<LEDGER NAME="${esc(l.name)}" ACTION="Create"><PARENT>${esc(l.group)}</PARENT><ISBILLWISEON>${l.billwise ? 'Yes' : 'No'}</ISBILLWISEON>${gst}<LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>${esc(l.name)}</NAME></NAME.LIST><LANGUAGEID>1033</LANGUAGEID></LANGUAGENAME.LIST></LEDGER>`);
}

export function stockItemMasterXml(company: string, i: { name: string; group: string; unit: string; hsn?: string | null; gstRate?: number }, cfg: TaxLedgerCfg) {
  const rate = i.gstRate ?? 0;
  const gst = cfg.gstMode === 'gst' && i.hsn
    ? `<GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE><GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY><HSNDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><HSNCODE>${esc(i.hsn)}</HSNCODE></HSNDETAILS.LIST>`
      + `<GSTDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><TAXABILITY>Taxable</TAXABILITY><STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>`
      + `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>Central Tax</GSTRATEDUTYHEAD><GSTRATE>${rate / 2}</GSTRATE></RATEDETAILS.LIST>`
      + `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>State Tax</GSTRATEDUTYHEAD><GSTRATE>${rate / 2}</GSTRATE></RATEDETAILS.LIST>`
      + `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD><GSTRATE>${rate}</GSTRATE></RATEDETAILS.LIST></STATEWISEDETAILS.LIST></GSTDETAILS.LIST>` : '';
  return wrapImport(company, 'All Masters', `<STOCKITEM NAME="${esc(i.name)}" ACTION="Create"><PARENT>${esc(i.group)}</PARENT><BASEUNITS>${esc(i.unit)}</BASEUNITS><ISBATCHWISEON>No</ISBATCHWISEON><COSTINGMETHOD>Average Cost</COSTINGMETHOD><VALUATIONMETHOD>Avg. Price</VALUATIONMETHOD>${gst}<LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>${esc(i.name)}</NAME></NAME.LIST><LANGUAGEID>1033</LANGUAGEID></LANGUAGENAME.LIST></STOCKITEM>`);
}

// ---- voucher XML ----
export interface PushVoucher {
  voucher_id: string; voucher_type: string; voucher_number: string; date: string; party_name: string | null; narration: string | null;
  tax_amount: number; credit_days?: number | null; place_of_supply?: string | null;
  lines: { item_name: string; unit: string; qty: number; rate: number; line_amount: number; stock_direction: 'IN' | 'OUT' | 'ORDER'; godown: string; accounting_ledger: string | null; order_due_date: string | null; cgst: number; sgst: number; igst: number }[];
  entries: { ledger_name: string; signed_amount: number; source: string | null }[];
  bills: { bill_reference: string; bill_type: string; signed_amount: number; due_date: string | null }[];
}

// Tally refuses "0 Days", so an order with no due date (or due the same day) is sent with its own date instead
const batch = (godown: string, line: PushVoucher['lines'][number], signedAmount: number, orderNo?: string, dueDays?: number, orderDate?: string) =>
  `<BATCHALLOCATIONS.LIST><GODOWNNAME>${esc(godown)}</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${amt(signedAmount)}</AMOUNT><ACTUALQTY>${qtyStr(line.qty, line.unit)}</ACTUALQTY><BILLEDQTY>${qtyStr(line.qty, line.unit)}</BILLEDQTY>${orderNo ? `<ORDERNO>${esc(orderNo)}</ORDERNO>${dueDays ? `<ORDERDUEDATE P="${dueDays} Days">${dueDays} Days</ORDERDUEDATE>` : `<ORDERDUEDATE>${orderDate}</ORDERDUEDATE>`}<INCLVATRATE>0</INCLVATRATE>` : ''}</BATCHALLOCATIONS.LIST>`;

function daysBetween(a: string, b: string) { return Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000)); }

export function voucherXml(company: string, v: PushVoucher, cfg: TaxLedgerCfg): string {
  // an IMS stock adjustment is a (one-sided) Stock Journal in Tally
  const t = v.voucher_type === 'Stock Adjustment' ? 'Stock Journal' : v.voucher_type;
  const isOrder = t === 'Sales Order' || t === 'Purchase Order';
  const isInvoice = ['Sales', 'Purchase', 'Credit Note', 'Debit Note'].includes(t);
  const isStockOnly = t === 'Stock Journal' || t === 'Material Out';
  const view = isStockOnly ? 'Multi Consumption Voucher View' : 'Invoice Voucher View';
  const head = `<DATE>${tallyDate(v.date)}</DATE><VOUCHERTYPENAME>${esc(t)}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(v.voucher_number)}</VOUCHERNUMBER><REFERENCE>${esc(v.voucher_number)}</REFERENCE>`
    + `<NARRATION>${esc(v.narration ?? '')}</NARRATION><ISINVOICE>${isInvoice ? 'Yes' : 'No'}</ISINVOICE><PERSISTEDVIEW>${view}</PERSISTEDVIEW>${isStockOnly ? `<OBJVIEW>${view}</OBJVIEW>` : ''}`
    + (v.party_name ? `<PARTYLEDGERNAME>${esc(v.party_name)}</PARTYLEDGERNAME>` : '')
    + (cfg.gstMode === 'gst' && v.place_of_supply ? `<PLACEOFSUPPLY>${esc(v.place_of_supply)}</PLACEOFSUPPLY>` : '');

  let body = '';
  if (isStockOnly) {
    for (const l of v.lines) {
      const tag = l.stock_direction === 'IN' ? 'INVENTORYENTRIESIN.LIST' : 'INVENTORYENTRIESOUT.LIST';
      const signed = l.stock_direction === 'IN' ? -l.line_amount : l.line_amount;
      body += `<${tag}><STOCKITEMNAME>${esc(l.item_name)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${l.stock_direction === 'IN' ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE>${amt(l.rate)}/${esc(l.unit)}</RATE><AMOUNT>${amt(signed)}</AMOUNT><ACTUALQTY>${qtyStr(l.qty, l.unit)}</ACTUALQTY><BILLEDQTY>${qtyStr(l.qty, l.unit)}</BILLEDQTY>${batch(l.godown, l, signed)}</${tag}>`;
    }
  } else {
    for (const l of v.lines) {
      const inward = isOrder ? t === 'Purchase Order' : l.stock_direction === 'IN';
      const signed = inward ? -l.line_amount : l.line_amount;
      const due = l.order_due_date ? daysBetween(v.date, l.order_due_date) : 0;
      const accName = l.accounting_ledger ?? (isOrder ? (t === 'Sales Order' ? cfg.salesLedger : cfg.purchaseLedger) : null);
      const ledger = accName ? `<ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>${esc(accName)}</LEDGERNAME><ISDEEMEDPOSITIVE>${inward ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><AMOUNT>${amt(signed)}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>` : '';
      body += `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${esc(l.item_name)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${inward ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE>${amt(l.rate)}/${esc(l.unit)}</RATE><AMOUNT>${amt(signed)}</AMOUNT><ACTUALQTY>${qtyStr(l.qty, l.unit)}</ACTUALQTY><BILLEDQTY>${qtyStr(l.qty, l.unit)}</BILLEDQTY>${batch(l.godown, l, signed, isOrder ? v.voucher_number : undefined, due, tallyDate(v.date))}${ledger}</ALLINVENTORYENTRIES.LIST>`;
    }
    // party + tax ledger entries (item-side postings travel inside the inventory allocations)
    const party = v.entries.find((e) => e.source === 'Ledger' && e.ledger_name === v.party_name);
    const taxEntries = v.entries.filter((e) => e.source === 'Ledger' && e !== party);
    if (cfg.gstMode === 'gst' && taxEntries.length) {
      // single tax amount -> CGST+SGST or IGST using the voucher's line-level split
      const c = v.lines.reduce((s, l) => s + l.cgst, 0), s2 = v.lines.reduce((s, l) => s + l.sgst, 0), i = v.lines.reduce((s, l) => s + l.igst, 0);
      const out = t === 'Sales' || t === 'Credit Note';
      const names = out ? [cfg.outputCgst, cfg.outputSgst, cfg.outputIgst] : [cfg.inputCgst, cfg.inputSgst, cfg.inputIgst];
      const sign = Math.sign(taxEntries[0].signed_amount) || 1;
      ([[names[0], c], [names[1], s2], [names[2], i]] as [string, number][]).forEach(([n, a]) => {
        if (a > 0) body += `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(n)}</LEDGERNAME><ISDEEMEDPOSITIVE>${sign < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>${amt(sign * a)}</AMOUNT></LEDGERENTRIES.LIST>`;
      });
    } else {
      for (const e of taxEntries) body += `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(e.ledger_name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${e.signed_amount < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>No</ISPARTYLEDGER><AMOUNT>${amt(e.signed_amount)}</AMOUNT></LEDGERENTRIES.LIST>`;
    }
    // Orders post nothing, so they have no party entry, but Tally only keeps the customer/supplier if a party line is sent
    if (isOrder && v.party_name) {
      const total = v.lines.reduce((s, l) => s + l.line_amount, 0);
      const signed = t === 'Sales Order' ? -total : total;
      body += `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(v.party_name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${signed < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${amt(signed)}</AMOUNT></LEDGERENTRIES.LIST>`;
    }
    if (party) {
      const ba = v.bills.map((b) => `<BILLALLOCATIONS.LIST><NAME>${esc(b.bill_reference)}</NAME><BILLTYPE>${esc(b.bill_type)}</BILLTYPE><AMOUNT>${amt(b.signed_amount)}</AMOUNT>${b.bill_type === 'New Ref' && b.due_date ? `<BILLCREDITPERIOD>${daysBetween(v.date, b.due_date)} Days</BILLCREDITPERIOD>` : ''}</BILLALLOCATIONS.LIST>`).join('');
      body += `<LEDGERENTRIES.LIST><LEDGERNAME>${esc(party.ledger_name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${party.signed_amount < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>${amt(party.signed_amount)}</AMOUNT>${ba}</LEDGERENTRIES.LIST>`;
    }
  }
  return wrapImport(company, 'Vouchers', `<VOUCHER REMOTEID="${esc(v.voucher_id)}" VCHTYPE="${esc(t)}" ACTION="Create">${head}${body}</VOUCHER>`);
}

// ---- response parsing ----
export interface ImportResult { created: number; altered: number; ignored: number; errors: number; lineErrors: string[]; raw: string }
export function parseImportResponse(text: string): ImportResult {
  const j: any = parser.parse(text);
  const r = j?.RESPONSE ?? j?.ENVELOPE?.BODY?.DATA?.IMPORTRESULT ?? j?.ENVELOPE?.BODY?.IMPORTRESULT ?? {};
  const n = (x: unknown) => Number(x ?? 0) || 0;
  const le = ([] as any[]).concat(r.LINEERROR ?? []).map(String);
  return { created: n(r.CREATED), altered: n(r.ALTERED), ignored: n(r.IGNORED), errors: n(r.ERRORS), lineErrors: le, raw: text.slice(0, 500) };
}

/** Pull rows (as plain objects) out of a Collection export response. */
export function parseCollection(text: string, tag: string): Record<string, any>[] {
  const j: any = parser.parse(text);
  const col = j?.ENVELOPE?.BODY?.DATA?.COLLECTION ?? {};
  const rows = col[tag] ?? [];
  return ([] as any[]).concat(rows).map((r) => (typeof r === 'object' ? r : { '#text': r }));
}
export const txt = (v: any): string => (v && typeof v === 'object' ? String(v['#text'] ?? '') : String(v ?? '')).trim();
export const nameOf = (r: Record<string, any>) => String(r['@_NAME'] ?? txt(r.NAME) ?? '').trim();
/** "1234.500 mtr" / "-1500.00" / "1,234.00 Dr" -> number */
export function parseBalance(s: unknown): number {
  // live Tally sends typed elements, e.g. {"#text":"176 pcs","@_TYPE":"Quantity"}
  const raw = s && typeof s === 'object' ? (s as any)['#text'] : s;
  const m = String(raw ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : 0;
}

/** Group Summary (exploded) report -> ledger name -> signed closing balance (Tally convention: debit negative). Zero-balance ledgers are omitted by Tally. */
export function parseGroupSummary(text: string): Map<string, number> {
  const j: any = parser.parse(text);
  const env = j?.ENVELOPE ?? {};
  const names = ([] as any[]).concat(env.DSPACCNAME ?? []);
  const infos = ([] as any[]).concat(env.DSPACCINFO ?? []);
  const out = new Map<string, number>();
  names.forEach((n, i) => {
    const name = txt(n?.DSPDISPNAME);
    const info = infos[i] ?? {};
    const dr = parseBalance(info?.DSPCLDRAMT?.DSPCLDRAMTA), cr = parseBalance(info?.DSPCLCRAMT?.DSPCLCRAMTA);
    if (name) out.set(name, Math.round((dr + cr) * 100) / 100);
  });
  return out;
}

export const groupSummaryRequest = (company: string, group: string, from: string, to: string) =>
  `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Group Summary</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY><SVFROMDATE>${tallyDate(from)}</SVFROMDATE><SVTODATE>${tallyDate(to)}</SVTODATE><GROUPNAME>${esc(group)}</GROUPNAME><EXPLODEFLAG>Yes</EXPLODEFLAG></STATICVARIABLES></DESC></BODY></ENVELOPE>`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Tally style date for the DATE attribute, e.g. 31-Aug-2025, from 20250831 or 2025-08-31. */
export function tallyDisplayDate(d: string): string {
  const x = d.replaceAll('-', '');
  return `${Number(x.slice(6, 8))}-${MONTHS[Number(x.slice(4, 6)) - 1]}-${x.slice(0, 4)}`;
}

/** Delete one voucher, addressed by type + Tally's own voucher number + date (the form live TallyPrime accepts). */
export function deleteVoucherXml(company: string, type: string, number: string, date: string): string {
  return wrapImport(company, 'Vouchers', `<VOUCHER DATE="${tallyDisplayDate(date)}" TAGNAME="Voucher Number" TAGVALUE="${esc(number)}" VCHTYPE="${esc(type)}" ACTION="Delete"><DATE>${date.replaceAll('-', '')}</DATE><VOUCHERTYPENAME>${esc(type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(number)}</VOUCHERNUMBER></VOUCHER>`);
}

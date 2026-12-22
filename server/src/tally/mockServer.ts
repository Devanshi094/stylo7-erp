/**
 * Mock TallyPrime HTTP gateway for development and tests.
 * Seeds masters from the dataset's 01-Masters.xml and closing balances from the reference CSVs, answers the XML requests the
 * connector sends, and applies imported vouchers to its in-memory balances. It models Tally's documented request/response
 * shapes but is NOT Tally: verify against a live TallyPrime before trusting production behaviour.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { parser, esc, parseBalance, txt } from './xml.js';

export interface MockState {
  company: string;
  units: Map<string, number>;
  groups: Map<string, string>;
  items: Map<string, { parent: string; unit: string; closing: number }>;
  ledgers: Map<string, { parent: string; billwise: boolean; closing: number }>;
  vouchers: Map<string, { number: string; reference: string; guid: string; narration: string; type: string; date: string; xml: string; entries: { ledger: string; amount: number; bills: { name: string; type: string; amount: number }[] }[]; party: string; lines: { item: string; qty: number; unit: string; rate: number; amount: number; isIn: boolean; godown: string }[] }>;
  requests: string[];
  altVch: number; altMst: number;   // Tally's change counters
  alterIds: Map<string, number>;    // voucher key -> AlterID
  // fault injection
  down: boolean;            // refuse (destroy) every connection
  dropAfterApply: boolean;  // apply the next voucher, then kill the socket without answering (ambiguous failure)
  eduMode: boolean;         // reject voucher dates other than the 1st, 2nd and 31st, like Tally educational mode
  utf16: boolean;           // answer in UTF-16LE with BOM
}
/** Undo a voucher's effect on the mock balances and remove it (what Tally does on Delete). */
export function mockRemoveVoucher(state: MockState, key: string): boolean {
  const v = state.vouchers.get(key); if (!v) return false;
  if (!v.type.endsWith('Order')) {
    for (const l of v.lines) { const it = state.items.get(l.item); if (it) it.closing -= (l.isIn ? 1 : -1) * l.qty; }
    for (const e of v.entries) { const l = state.ledgers.get(e.ledger); if (l) l.closing -= e.amount; }
  }
  state.vouchers.delete(key); state.alterIds.delete(key); state.altVch++; return true;
}
/** Simulate a user editing a voucher inside Tally: change a line quantity (stock and ledger balances follow). Same GUID, same Reference. */
export function mockEditVoucherQty(state: MockState, key: string, lineIndex: number, newQty: number): void {
  const v = state.vouchers.get(key); if (!v) throw new Error('no such voucher');
  state.alterIds.set(key, ++state.altVch);
  const l = v.lines[lineIndex]; const ratio = newQty / l.qty;
  const it = state.items.get(l.item)!; it.closing += (l.isIn ? 1 : -1) * (newQty - l.qty);
  const oldAmount = l.amount; l.qty = newQty; l.amount = Math.round(oldAmount * ratio * 100) / 100;
  const diff = l.amount - oldAmount;
  if (Math.abs(diff) > 0.004) for (const e of v.entries) { // scale every posting proportionally
    const ne = Math.round(e.amount * (1 + diff / (v.lines.reduce((a, x) => a + x.amount, 0) - diff)) * 100) / 100; const l2 = state.ledgers.get(e.ledger); if (l2) l2.closing += ne - e.amount; e.amount = ne; for (const b of e.bills) b.amount = ne;
  }
}
export interface MockTally { url: string; port: number; state: MockState; close: () => Promise<void> }

const mockSeq = { n: 0 };
const arr = (v: any): any[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const nm = (n: any) => String(n?.['@_NAME'] ?? txt(n?.NAME)).trim();
const qty = (s: unknown) => parseBalance(s);

function seed(state: MockState, dataset: string) {
  const readCsv = (f: string) => parseCsv(fs.readFileSync(path.join(dataset, 'CSV', f)), { columns: true, bom: true, skip_empty_lines: true }) as Record<string, string>[];
  const x: any = parser.parse(fs.readFileSync(path.join(dataset, 'Tally XML', '01-Masters.xml'), 'utf8'));
  const msgs = arr(x?.ENVELOPE?.BODY?.IMPORTDATA?.REQUESTDATA?.TALLYMESSAGE);
  for (const m of msgs) {
    for (const u of arr(m.UNIT)) state.units.set(nm(u), Number(txt(u.DECIMALPLACES)) || 0);
    for (const g of arr(m.STOCKGROUP)) state.groups.set(nm(g), txt(g.PARENT));
    for (const i of arr(m.STOCKITEM)) state.items.set(nm(i), { parent: txt(i.PARENT), unit: txt(i.BASEUNITS), closing: 0 });
    for (const l of arr(m.LEDGER)) state.ledgers.set(nm(l), { parent: txt(l.PARENT), billwise: txt(l.ISBILLWISEON) === 'Yes', closing: 0 });
  }
  for (const r of readCsv('stock_snapshot.csv')) { const it = state.items.get(r.item_name); if (it) it.closing = Number(r.closing_qty); }
  // 'Cash' is a built-in TallyPrime ledger, so it is absent from the XML masters but present in every company
  if (!state.ledgers.has('Cash')) state.ledgers.set('Cash', { parent: 'Cash-in-Hand', billwise: false, closing: 0 });
  for (const r of readCsv('ledger_balance.csv')) { const l = state.ledgers.get(r.ledger_name); if (l) l.closing = Number(r.tally_signed_balance); }
}

function collectionResponse(state: MockState, req: any): string {
  const col = req?.ENVELOPE?.BODY?.DESC?.TDL?.TDLMESSAGE?.COLLECTION ?? {};
  const type = String(col.TYPE ?? '');
  const formula = String(req?.ENVELOPE?.BODY?.DESC?.TDL?.TDLMESSAGE?.SYSTEM?.['#text'] ?? req?.ENVELOPE?.BODY?.DESC?.TDL?.TDLMESSAGE?.SYSTEM ?? '');
  let rows = '';
  const bal = (n: number, unit?: string) => `${n}${unit ? ' ' + unit : ''}`;
  if (type === 'Company') rows = `<COMPANY NAME="${esc(state.company)}"><NAME>${esc(state.company)}</NAME><ALTVCHID>${state.altVch}</ALTVCHID><ALTMSTID>${state.altMst}</ALTMSTID></COMPANY>`;
  else if (type === 'Unit') for (const [n, d] of state.units) rows += `<UNIT NAME="${esc(n)}"><NAME>${esc(n)}</NAME><DECIMALPLACES>${d}</DECIMALPLACES></UNIT>`;
  else if (type === 'StockGroup') for (const [n, p] of state.groups) rows += `<STOCKGROUP NAME="${esc(n)}"><PARENT>${esc(p)}</PARENT></STOCKGROUP>`;
  else if (type === 'StockItem') for (const [n, i] of state.items) rows += `<STOCKITEM NAME="${esc(n)}"><PARENT>${esc(i.parent)}</PARENT><BASEUNITS>${esc(i.unit)}</BASEUNITS><CLOSINGBALANCE>${bal(Math.round(i.closing * 1000) / 1000, i.unit)}</CLOSINGBALANCE></STOCKITEM>`;
  else if (type === 'Ledger') for (const [n, l] of state.ledgers) rows += `<LEDGER NAME="${esc(n)}"><PARENT>${esc(l.parent)}</PARENT><ISBILLWISEON>${l.billwise ? 'Yes' : 'No'}</ISBILLWISEON><CLOSINGBALANCE>${(Math.round(l.closing * 100) / 100).toFixed(2)}</CLOSINGBALANCE></LEDGER>`;
  else if (type === 'Voucher') {
    const mt = formula.match(/VoucherTypeName\s*=\s*"([^"]*)"/i), mr = [...formula.matchAll(/Reference\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);
    const since = Number(formula.match(/AlterID\s*>\s*(\d+)/i)?.[1] ?? -1);
    for (const [key, v] of state.vouchers) {
      if ((state.alterIds.get(key) ?? 0) <= since) continue;
      if ((mt && v.type !== mt[1]) || (mr.length && !mr.includes(v.reference))) continue;
      rows += `<VOUCHER><DATE TYPE="Date">${v.date}</DATE><GUID>${esc(v.guid)}</GUID><NARRATION TYPE="String">${esc(v.narration)}</NARRATION><VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME><VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER><REFERENCE TYPE="String">${esc(v.reference)}</REFERENCE><ISCANCELLED>No</ISCANCELLED><PARTYLEDGERNAME TYPE="String">${esc(v.party)}</PARTYLEDGERNAME>`
        + v.lines.map((l) => `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME TYPE="String">${esc(l.item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE TYPE="Logical">${l.isIn ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE><RATE TYPE="Rate">${l.rate.toFixed(2)}/${esc(l.unit)}</RATE><AMOUNT TYPE="Amount">${l.amount.toFixed(2)}</AMOUNT><ACTUALQTY TYPE="Quantity"> ${l.qty} ${esc(l.unit)}</ACTUALQTY><BATCHALLOCATIONS.LIST><GODOWNNAME TYPE="String">${esc(l.godown)}</GODOWNNAME></BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`).join('')
        + v.entries.map((e) => `<ALLLEDGERENTRIES.LIST><LEDGERNAME TYPE="String">${esc(e.ledger)}</LEDGERNAME><AMOUNT TYPE="Amount">${e.amount.toFixed(2)}</AMOUNT>`
          + (e.bills.length ? e.bills.map((b) => `<BILLALLOCATIONS.LIST><NAME>${esc(b.name)}</NAME><BILLTYPE>${esc(b.type)}</BILLTYPE><AMOUNT TYPE="Amount">${b.amount.toFixed(2)}</AMOUNT></BILLALLOCATIONS.LIST>`).join('') : '<BILLALLOCATIONS.LIST> </BILLALLOCATIONS.LIST>')
          + '</ALLLEDGERENTRIES.LIST>').join('') + '</VOUCHER>';
    }
  }
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>${rows}</COLLECTION></DATA></BODY></ENVELOPE>`;
}

const result = (c: number, a: number, e: number, errs: string[] = []) =>
  `<RESPONSE><CREATED>${c}</CREATED><ALTERED>${a}</ALTERED><DELETED>0</DELETED><LASTVCHID>0</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>${e}</ERRORS><CANCELLED>0</CANCELLED>${errs.map((x) => `<LINEERROR>${esc(x)}</LINEERROR>`).join('')}</RESPONSE>`;

function importResponse(state: MockState, req: any, raw: string, ctl: { dropAfterApply: boolean }): string {
  const body = req?.ENVELOPE?.BODY;
  const messages = arr(body?.DATA?.TALLYMESSAGE ?? body?.IMPORTDATA?.REQUESTDATA?.TALLYMESSAGE);
  let created = 0, deleted = 0; const errs: string[] = [];
  for (const m of messages) {
    for (const l of arr(m.LEDGER)) {
      if (!state.groups && false) break;
      const n = nm(l);
      if (state.ledgers.has(n)) { errs.push(`Ledger '${n}' already exists`); continue; }
      state.ledgers.set(n, { parent: txt(l.PARENT), billwise: txt(l.ISBILLWISEON) === 'Yes', closing: 0 }); created++; state.altMst++;
    }
    for (const i of arr(m.STOCKITEM)) {
      const n = nm(i);
      if (state.items.has(n)) { errs.push(`Stock item '${n}' already exists`); continue; }
      state.items.set(n, { parent: txt(i.PARENT), unit: txt(i.BASEUNITS), closing: 0 }); created++; state.altMst++;
    }
    for (const v of arr(m.VOUCHER)) {
      if (String(v['@_ACTION'] ?? '') === 'Delete') {
        const num = String(v['@_TAGVALUE'] ?? txt(v.VOUCHERNUMBER)), vt = String(v['@_VCHTYPE'] ?? txt(v.VOUCHERTYPENAME));
        const hit = [...state.vouchers.entries()].find(([, x]) => x.number === num && x.type === vt);
        if (!hit) { errs.push(`Voucher ${vt} ${num} not found`); continue; }
        mockRemoveVoucher(state, hit[0]); deleted++; continue;
      }
      const number = txt(v.VOUCHERNUMBER), reference = txt(v.REFERENCE), type = txt(v.VOUCHERTYPENAME), date = txt(v.DATE), remote = String(v['@_REMOTEID'] ?? ((reference || number) || `auto-${state.vouchers.size + 1}`));
      const problems: string[] = [];
      if (!/^\d{8}$/.test(date)) problems.push(`Invalid voucher date '${date}'`);
      else if (state.eduMode && !['01', '02', '31'].includes(date.slice(6))) problems.push(`Educational mode: voucher date ${date} is not allowed (only 1st, 2nd and 31st)`);
      if (state.vouchers.has(remote) || (reference && [...state.vouchers.values()].some((x) => x.reference === reference && x.type === type))) problems.push(`Duplicate voucher ${type} ${reference || number}`);
      const party = txt(v.PARTYLEDGERNAME);
      if (party && !state.ledgers.has(party)) problems.push(`Ledger '${party}' does not exist`);
      const inv = [...arr(v['ALLINVENTORYENTRIES.LIST']), ...arr(v['INVENTORYENTRIESIN.LIST']), ...arr(v['INVENTORYENTRIESOUT.LIST'])];
      for (const e of inv) if (!state.items.has(txt(e.STOCKITEMNAME))) problems.push(`Stock item '${txt(e.STOCKITEMNAME)}' does not exist`);
      const ents = [...arr(v['LEDGERENTRIES.LIST']), ...arr(v['ALLLEDGERENTRIES.LIST'])];
      const ledNames = [...ents.map((e) => txt(e.LEDGERNAME)), ...inv.flatMap((e) => arr(e['ACCOUNTINGALLOCATIONS.LIST']).map((a) => txt(a.LEDGERNAME)))];
      for (const n of ledNames) if (!state.ledgers.has(n)) problems.push(`Ledger '${n}' does not exist`);
      if (problems.length) { errs.push(...problems); continue; }
      // apply effects (orders are non-posting and do not move stock)
      const isOrder = type.endsWith('Order');
      if (!isOrder) {
        for (const e of inv) {
          const it = state.items.get(txt(e.STOCKITEMNAME))!;
          it.closing += (txt(e.ISDEEMEDPOSITIVE) === 'Yes' ? 1 : -1) * qty(e.ACTUALQTY);
        }
        for (const e of ents) state.ledgers.get(txt(e.LEDGERNAME))!.closing += Number(txt(e.AMOUNT));
        for (const e of inv) for (const a of arr(e['ACCOUNTINGALLOCATIONS.LIST'])) state.ledgers.get(txt(a.LEDGERNAME))!.closing += Number(txt(a.AMOUNT));
      }
      const seq = ++mockSeq.n;   // monotonic: GUIDs and numbers are never reused after a delete, like Tally
      state.alterIds.set(remote, ++state.altVch);
      state.vouchers.set(remote, { number: String(seq), reference, guid: `MOCK-GUID-${seq}`, narration: txt(v.NARRATION), type, date, xml: raw,
        party, lines: inv.map((e) => { const q = txt(e.ACTUALQTY); return { item: txt(e.STOCKITEMNAME), qty: qty(q), unit: q.replace(/^[\s\d.,-]+/, '').trim(), rate: parseBalance(String(txt(e.RATE)).split('/')[0]), amount: Math.abs(Number(txt(e.AMOUNT))), isIn: txt(e.ISDEEMEDPOSITIVE) === 'Yes', godown: txt(arr(e['BATCHALLOCATIONS.LIST'])[0]?.GODOWNNAME) || 'Main Location' }; }),
        // like live Tally, the posting list also contains the sales/purchase-ledger postings that travel inside the stock lines
        entries: [...ents.map((e) => ({ ledger: txt(e.LEDGERNAME), amount: Number(txt(e.AMOUNT)), bills: arr(e['BILLALLOCATIONS.LIST']).map((b) => ({ name: txt(b.NAME), type: txt(b.BILLTYPE), amount: Number(txt(b.AMOUNT)) })) })),
          ...(isOrder ? [] : [...inv.flatMap((e) => arr(e['ACCOUNTINGALLOCATIONS.LIST'])).reduce((m, a) => m.set(txt(a.LEDGERNAME), (m.get(txt(a.LEDGERNAME)) ?? 0) + Number(txt(a.AMOUNT))), new Map<string, number>())].map(([ledger, amount]) => ({ ledger, amount, bills: [] })))] });
      created++;
    }
  }
  if (ctl.dropAfterApply && created > 0) throw new Error('DROP');
  return result(created, 0, errs.length, errs).replace('<DELETED>0</DELETED>', `<DELETED>${deleted}</DELETED>`);
}

export async function startMockTally(opts: { port?: number; dataset?: string; company?: string } = {}): Promise<MockTally> {
  const dataset = opts.dataset ?? process.env.DATASET_DIR ?? 'D:/STYL07/Apparel-Manufacturing-Synthetic-Tally-Demo';
  const state: MockState = {
    company: opts.company ?? 'DEMO APPAREL WORKS - SYNTHETIC', units: new Map(), groups: new Map(), items: new Map(), ledgers: new Map(), vouchers: new Map(), requests: [], altVch: 1, altMst: 1, alterIds: new Map(),
    down: false, dropAfterApply: false, eduMode: false, utf16: false,
  };
  seed(state, dataset);
  const server = http.createServer((req, res) => {
    if (state.down) { req.socket.destroy(); return; }
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      state.requests.push(raw);
      let out: string;
      try {
        const x: any = parser.parse(raw);
        const kind = String(x?.ENVELOPE?.HEADER?.TALLYREQUEST ?? '');
        if (kind === 'Export' && String(x?.ENVELOPE?.HEADER?.TYPE) === 'Data') {
          const co = String(x?.ENVELOPE?.BODY?.DESC?.STATICVARIABLES?.SVCURRENTCOMPANY ?? '');
          const gname = String(x?.ENVELOPE?.BODY?.DESC?.STATICVARIABLES?.GROUPNAME ?? '');
          if (String(x?.ENVELOPE?.HEADER?.ID) === 'Group Summary') {
            let rows = '';
            for (const [n, l] of state.ledgers) if (l.parent === gname && Math.abs(l.closing) >= 0.005) rows += `<DSPACCNAME><DSPDISPNAME>${esc(n)}</DSPDISPNAME></DSPACCNAME><DSPACCINFO><DSPCLDRAMT><DSPCLDRAMTA>${l.closing < 0 ? l.closing.toFixed(2) : ''}</DSPCLDRAMTA></DSPCLDRAMT><DSPCLCRAMT><DSPCLCRAMTA>${l.closing > 0 ? l.closing.toFixed(2) : ''}</DSPCLCRAMTA></DSPCLCRAMT></DSPACCINFO>`;
            out = `<ENVELOPE>${rows}</ENVELOPE>`;
          } else out = co === state.company ? `<ENVELOPE><DSPACCNAME><DSPDISPNAME>Trial Balance</DSPDISPNAME></DSPACCNAME></ENVELOPE>` : '<RESPONSE>Could not set SVCurrentCompany</RESPONSE>';
        } else if (kind === 'Export') out = collectionResponse(state, x);
        else if (kind.startsWith('Import')) {
          const ctl = { dropAfterApply: state.dropAfterApply };
          try { out = importResponse(state, x, raw, ctl); }
          catch (e: any) { if (e.message === 'DROP') { state.dropAfterApply = false; req.socket.destroy(); return; } throw e; }
        } else out = '<RESPONSE>Unknown request</RESPONSE>';
      } catch (e: any) { out = `<RESPONSE><ERRORS>1</ERRORS><LINEERROR>${esc(e.message)}</LINEERROR></RESPONSE>`; }
      if (state.utf16) {
        res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-16' });
        res.end(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(out, 'utf16le')]));
      } else { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(out); }
    });
  });
  await new Promise<void>((r) => server.listen(opts.port ?? 0, '127.0.0.1', r));
  const port = (server.address() as any).port as number;
  return { url: `http://127.0.0.1:${port}`, port, state, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) };
}

if (process.argv[1] && process.argv[1].endsWith('mockServer.ts')) {
  startMockTally({ port: Number(process.env.MOCK_PORT ?? 9000) }).then((m) => console.log(`Mock Tally listening on ${m.url}`));
}

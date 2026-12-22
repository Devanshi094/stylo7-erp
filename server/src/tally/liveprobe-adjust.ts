// Live probe (writes then removes ONE test voucher in Tally): proves a one-sided Stock Journal (stock adjustment) and the Delete request work on the real TallyPrime.
import { pool } from '../db/pool.js';
import { tallyConfig, tallyPost } from './client.js';
import { voucherXml, deleteVoucherXml, parseImportResponse } from './xml.js';
import { lookupByReference } from './outbox.js';
const { company, cfg } = await tallyConfig();
const REF = 'S7-ADJ-PROBE';
const date = '2025-08-31';
const item = (await pool.query(`select i.item_id, i.name, i.unit, i.hsn, i.standard_cost from items i join stock_on_hand s using(item_id) where s.closing_qty > 5 order by i.item_id limit 1`)).rows[0];
const dir = process.argv[2] === 'in' ? 'IN' : 'OUT';
const v: any = { voucher_id: REF, voucher_number: REF, voucher_type: 'Stock Adjustment', date, narration: 'IMS test probe - stock adjustment', party_name: null, party_ledger_id: null, posting: false, tax_amount: 0, net_amount: 1, total_amount: 1,
  lines: [{ item_id: item.item_id, item_name: item.name, godown: 'Main Location', qty: 1, unit: item.unit, rate: Number(item.standard_cost), line_amount: Number(item.standard_cost), stock_direction: dir, stock_change: dir === 'IN' ? 1 : -1, hsn: item.hsn, cgst: 0, sgst: 0, igst: 0 }], entries: [], bills: [] };
const before = await lookupByReference(REF, date);
console.log('already there before:', before.length);
const res = parseImportResponse(await tallyPost(voucherXml(company, v, cfg as any)));
console.log('create ->', JSON.stringify({ created: res.created, errors: res.errors, lineErrors: res.lineErrors }));
const found = await lookupByReference(REF, date);
console.log('found by reference:', JSON.stringify(found));
for (const f of found) {
  const raw = await tallyPost(deleteVoucherXml(company, f.type, f.number, f.date || date));
  console.log('delete ->', raw.match(/<DELETED>\d+<\/DELETED>/)?.[0], raw.match(/<ERRORS>\d+<\/ERRORS>/)?.[0]);
}
console.log('left after delete:', (await lookupByReference(REF, date)).length);
await pool.end();

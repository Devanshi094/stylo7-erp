// Live probe (writes then removes test orders in Tally): proves Sales and Purchase Orders are accepted, with and without a due date, and keep their party.
import { pool } from '../db/pool.js';
import { tallyConfig, tallyPost } from './client.js';
import { voucherXml, deleteVoucherXml, collectionRequest, parseCollection, txt } from './xml.js';
const { company, cfg } = await tallyConfig();
const date = '2025-08-31';
const item = (await pool.query(`select i.name, i.unit from items i join stock_on_hand s using(item_id) where s.closing_qty > 5 order by i.item_id limit 1`)).rows[0];
let n = 0;
for (const [type, role] of [['Sales Order', 'Customer'], ['Purchase Order', 'Supplier']]) {
  const party = (await pool.query(`select name, state_code from ledgers where role=$1 order by ledger_id limit 1`, [role])).rows[0];
  for (const due of [null, '2025-09-15']) {
    const ref = `S7-ORD-PROBE${++n}`;
    const v: any = { voucher_id: ref, voucher_number: ref, voucher_type: type, date, narration: 'IMS test probe - order', party_name: party.name, place_of_supply: party.state_code, tax_amount: 0, entries: [], bills: [],
      lines: [{ item_name: item.name, godown: 'Main Location', qty: 1, unit: item.unit, rate: 10, line_amount: 10, stock_direction: 'ORDER', accounting_ledger: null, order_due_date: due, cgst: 0, sgst: 0, igst: 0 }] };
    await tallyPost(voucherXml(company, v, cfg as any));
    const q = collectionRequest({ company, id: 'S7Probe', type: 'Voucher', fetch: ['VOUCHERNUMBER', 'REFERENCE', 'DATE', 'PARTYLEDGERNAME'], from: date, to: date, filterFormula: `$Reference = "${ref}"` });
    const found = parseCollection(await tallyPost(q), 'VOUCHER');
    console.log(type, due ?? 'no due date', '| sent:', party.name, '| Tally holds:', found.map((f) => txt(f.PARTYLEDGERNAME) || '(blank)').join(',') || 'NOT CREATED');
    for (const f of found) await tallyPost(deleteVoucherXml(company, type, txt(f.VOUCHERNUMBER), txt(f.DATE) || date));
    console.log('  left after delete:', parseCollection(await tallyPost(q), 'VOUCHER').length);
  }
}
await pool.end();

import fs from 'node:fs';
import path from 'node:path';
import { pool } from '../db/pool.js';
import { readCsv, num } from './csv.js';

export interface Check { name: string; ok: boolean; detail: string }

/** Verifies the loaded database against VALIDATION.json and the dataset's reference CSV snapshots. */
export async function validateImport(dir: string): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail = '') => checks.push({ name, ok, detail });
  const vj = JSON.parse(fs.readFileSync(path.join(dir, 'VALIDATION.json'), 'utf8').replace(/^\uFEFF/, ''));

  const cnt = async (t: string) => (await pool.query(`select count(*)::int n from ${t}`)).rows[0].n as number;
  const tableMap: Record<string, string> = { ledger_groups: 'ledger_groups', ledgers: 'ledgers', units: 'units', stock_groups: 'stock_groups', stock_items: 'items',
    sample_bom: 'boms', voucher_types: 'voucher_types', vouchers: 'vouchers', ledger_entries: 'ledger_entries', inventory_lines: 'inventory_lines',
    bill_allocations: 'bill_allocations', bill_outstanding: 'bills' };
  for (const [k, t] of Object.entries(tableMap)) {
    const expect = vj.tables[k];
    // IMS adds the 'Purchase Order' voucher type on init; pulling masters from Tally adds Tally's built-in 'Profit & Loss A/c' ledger
    const got = k === 'voucher_types' ? (await cnt(t)) - 1
      : k === 'ledgers' ? Number((await pool.query(`select count(*)::int n from ledgers where name <> 'Profit & Loss A/c'`)).rows[0].n)
      : await cnt(t);
    add(`rows: ${k}`, got === expect, `expected ${expect}, got ${got}`);
  }
  const vt = (await pool.query(`select voucher_type, count(*)::int n from vouchers group by 1`)).rows;
  for (const [t, n] of Object.entries(vj.voucher_types as Record<string, number>)) {
    const got = vt.find((r) => r.voucher_type === t)?.n ?? 0;
    add(`voucher type count: ${t}`, got === n, `expected ${n}, got ${got}`);
  }

  const tb = (await pool.query(`select sum(debit) d, sum(credit) c from ledger_entries`)).rows[0];
  add('trial balance debits = credits', Math.abs(tb.d - tb.c) < 0.005, `Dr ${tb.d} Cr ${tb.c}`);
  // Tally's Trial Balance lists NET closing balances per ledger: sum of debit-side closing balances
  const net = (await pool.query(`select sum(case when b < 0 then -b else 0 end) d, sum(case when b > 0 then b else 0 end) c from
      (select l.opening_balance + coalesce(sum(e.signed_amount),0) b from ledgers l left join ledger_entries e on e.ledger_id=l.ledger_id group by l.ledger_id, l.opening_balance) x`)).rows[0];
  add('Tally Trial Balance total (net closing balances) matches native company', Math.abs(net.d - vj.native_tally_checks.trial_balance_debits) < 0.01 && Math.abs(net.c - vj.native_tally_checks.trial_balance_credits) < 0.01, `Dr ${net.d} Cr ${net.c} vs ${vj.native_tally_checks.trial_balance_debits}`);
  const unbal = (await pool.query(`select count(*)::int n from (select voucher_id from ledger_entries group by 1 having abs(sum(signed_amount)) > 0.005) x`)).rows[0].n;
  add('every posting voucher balances', unbal === 0, `${unbal} unbalanced`);

  // stock closing vs stock_snapshot.csv
  const snap = readCsv(dir, 'stock_snapshot.csv');
  const soh = new Map((await pool.query(`select item_id, closing_qty from stock_on_hand`)).rows.map((r) => [r.item_id, Number(r.closing_qty)]));
  const badStock = snap.filter((s) => Math.abs((soh.get(s.item_id) ?? NaN) - num(s.closing_qty)) > 0.0015);
  add('closing stock = stock_snapshot.csv (all items)', badStock.length === 0 && snap.length === soh.size, `${snap.length - badStock.length}/${snap.length} match${badStock[0] ? `; first diff ${badStock[0].item_id}` : ''}`);
  const neg = [...soh.values()].filter((q) => q < -0.0005).length;
  add('no negative stock', neg === 0, `${neg} negative`);

  // bills vs bill_outstanding.csv, and recomputed from allocations
  const bo = readCsv(dir, 'bill_outstanding.csv');
  const bills = new Map((await pool.query(`select bill_reference, remaining, original_total, status from bills`)).rows.map((r) => [r.bill_reference, r]));
  const badBill = bo.filter((b) => { const r = bills.get(b.bill_reference); return !r || Math.abs(r.remaining - num(b.remaining)) > 0.005 || r.status !== b.status; });
  add('bills = bill_outstanding.csv (all bills)', badBill.length === 0 && bo.length === bills.size, `${bo.length - badBill.length}/${bo.length} match`);
  const alloc = (await pool.query(`select bill_reference,
      sum(case when bill_type='New Ref' then abs(signed_amount) else 0 end) orig,
      sum(case when bill_type='Agst Ref' then abs(signed_amount) else 0 end) settled
      from bill_allocations group by 1`)).rows;
  const am = new Map(alloc.map((a) => [a.bill_reference, a]));
  let badRecompute = 0;
  for (const [ref, b] of bills) {
    const a = am.get(ref);
    if (!a || Math.abs(a.orig - b.original_total) > 0.01 || Math.abs(a.orig - a.settled - b.remaining) > 0.01) badRecompute++;
  }
  add('bill remaining recomputes from allocations', badRecompute === 0, `${badRecompute} mismatches`);

  // ledger balances
  const lb = readCsv(dir, 'ledger_balance.csv');
  const calc = new Map((await pool.query(`select l.ledger_id, l.opening_balance + coalesce(sum(e.signed_amount),0) bal from ledgers l left join ledger_entries e on e.ledger_id=l.ledger_id group by l.ledger_id, l.opening_balance`)).rows.map((r) => [r.ledger_id, Number(r.bal)]));
  const badLb = lb.filter((r) => r.ledger_id !== 'L0000' && r.ledger_id in Object.fromEntries(calc) && Math.abs((calc.get(r.ledger_id) ?? NaN) - num(r.tally_signed_balance)) > 0.01);
  add('ledger balances = ledger_balance.csv', badLb.length === 0, `${lb.length - badLb.length}/${lb.length} match`);

  // GST integrity
  const gst = (await pool.query(`select count(*)::int n from (select v.voucher_id from vouchers v join inventory_lines l on l.voucher_id=v.voucher_id
      where v.voucher_type in ('Sales','Purchase','Credit Note','Debit Note') group by v.voucher_id, v.tax_amount
      having abs(sum(l.cgst+l.sgst+l.igst) - v.tax_amount) > 0.005) x`)).rows[0].n;
  add('GST split sums to voucher tax (all taxed vouchers)', gst === 0, `${gst} mismatches`);
  return checks;
}

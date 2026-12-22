import fs from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { readCsv, nz, num, numOrNull, type Row } from './csv.js';
import { defaultHsn, splitTax, syntheticState, round2 } from '../gst/rules.js';

async function bulk(c: pg.PoolClient, table: string, cols: string[], rows: unknown[][]) {
  if (!rows.length) return;
  const per = Math.max(1, Math.floor(60000 / cols.length));
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const params: unknown[] = [];
    const tuples = chunk.map((r, ri) => {
      r.forEach((v) => params.push(v));
      return '(' + cols.map((_, ci) => '$' + (ri * cols.length + ci + 1)).join(',') + ')';
    });
    await c.query(`insert into ${table} (${cols.join(',')}) values ${tuples.join(',')}`, params);
  }
}

const REORDER: Record<string, number> = { Lower: 25, Capri: 25, Shorts: 25, 'Raw Material': 1000, Packing: 500, Scrap: 0, WIP: 0 };

export interface LoadResult { counts: Record<string, number> }

/** Loads the 15 CSV tables into Postgres inside the caller's transaction. */
export async function loadDataset(c: pg.PoolClient, dir: string): Promise<LoadResult> {
  const counts: Record<string, number> = {};
  const settings = await c.query(`select value from settings where key='company'`);
  const companyState: string = settings.rows[0]?.value?.stateCode ?? '27';

  // wipe previous seed data (IMS-owned tables only; users/settings/sequences preserved)
  await c.query(`truncate tally_outbox, tally_log, sync_events, stock_movements, production_orders, boms, bills, bill_allocations, inventory_lines, ledger_entries,
    vouchers, voucher_types, ledgers, ledger_groups, items, godowns, stock_groups, units restart identity cascade`);
  await c.query(`update number_sequences set last_value = 0`);

  const company = readCsv(dir, 'company.csv')[0];
  await c.query(`update settings set value = value || $1::jsonb where key='company'`, [JSON.stringify({
    name: company.company_name, financialYearStart: company.financial_year_start, booksStart: company.books_start, currency: company.currency, country: company.country,
  })]);
  counts.company = 1;

  const units = readCsv(dir, 'units.csv');
  await bulk(c, 'units', ['unit', 'formal_name', 'decimal_places'], units.map((r) => [r.unit, r.formal_name, num(r.decimal_places)]));
  counts.units = units.length;

  const sg = readCsv(dir, 'stock_groups.csv');
  await bulk(c, 'stock_groups', ['name', 'parent'], sg.map((r) => [r.stock_group, nz(r.parent)]));
  counts.stock_groups = sg.length;

  await bulk(c, 'godowns', ['name'], [['Main Location']]);

  const items = readCsv(dir, 'stock_items.csv');
  await bulk(c, 'items', ['item_id', 'name', 'stock_group', 'category', 'style', 'size', 'colour', 'unit', 'standard_cost', 'selling_rate', 'opening_qty', 'hsn', 'gst_rate', 'reorder_level'],
    items.map((r) => {
      const h = defaultHsn(r.category, r.stock_group);
      return [r.item_id, r.item_name, nz(r.stock_group), nz(r.category), nz(r.style), nz(r.size), nz(r.colour), r.unit,
        num(r.standard_cost), num(r.standard_selling_rate), num(r.opening_qty), h.hsn, h.rate, REORDER[r.category] ?? 0];
    }));
  counts.stock_items = items.length;
  const itemHsn = new Map(items.map((r) => [r.item_id, defaultHsn(r.category, r.stock_group).hsn]));

  const lg = readCsv(dir, 'ledger_groups.csv');
  await bulk(c, 'ledger_groups', ['name', 'parent'], lg.map((r) => [r.group_name, nz(r.parent)]));
  counts.ledger_groups = lg.length;

  const ledgers = readCsv(dir, 'ledgers.csv');
  await bulk(c, 'ledgers', ['ledger_id', 'name', 'group_name', 'role', 'billwise', 'credit_days', 'email', 'phone', 'gstin', 'state_code', 'opening_balance'],
    ledgers.map((r) => [r.ledger_id, r.ledger_name, nz(r.group), nz(r.role), r.billwise === 'Yes', numOrNull(r.credit_days), nz(r.email), nz(r.phone), nz(r.gstin),
      r.role === 'Customer' || r.role === 'Supplier' ? syntheticState(r.ledger_id) : null, num(r.opening_balance)]));
  counts.ledgers = ledgers.length;
  const stateOf = new Map<string, string>(ledgers.filter((r) => r.role === 'Customer' || r.role === 'Supplier').map((r) => [r.ledger_id, syntheticState(r.ledger_id)]));

  const vt = readCsv(dir, 'voucher_types.csv');
  await bulk(c, 'voucher_types', ['voucher_type', 'affects_inventory', 'posting'], vt.map((r) => [r.voucher_type, r.affects_inventory === 'Yes', r.posting === 'Yes']));
  counts.voucher_types = vt.length;
  await c.query(`insert into voucher_types(voucher_type,affects_inventory,posting) values ('Purchase Order',false,false) on conflict do nothing`);

  const vouchers = readCsv(dir, 'vouchers.csv');
  const salesSide = new Set(['Sales', 'Credit Note', 'Sales Order']);
  await bulk(c, 'vouchers', ['voucher_id', 'voucher_type', 'voucher_number', 'date', 'party_ledger_id', 'party_name', 'narration', 'net_amount', 'tax_amount', 'total_amount', 'posting', 'source', 'place_of_supply'],
    vouchers.map((r) => [r.voucher_id, r.voucher_type, r.voucher_number, r.date, nz(r.party_ledger_id), nz(r.party_name), nz(r.narration),
      num(r.net_amount), num(r.tax_amount), num(r.total_amount), r.posting === 'Yes', 'import',
      r.party_ledger_id ? (salesSide.has(r.voucher_type) ? stateOf.get(r.party_ledger_id) ?? companyState : companyState) : null]));
  counts.vouchers = vouchers.length;
  const vById = new Map(vouchers.map((r) => [r.voucher_id, r]));

  const le = readCsv(dir, 'ledger_entries.csv');
  await bulk(c, 'ledger_entries', ['voucher_id', 'ledger_id', 'ledger_name', 'signed_amount', 'debit', 'credit', 'source'],
    le.map((r) => [r.voucher_id, nz(r.ledger_id), r.ledger_name, num(r.signed_amount_tally), num(r.debit), num(r.credit), nz(r.source)]));
  counts.ledger_entries = le.length;

  // inventory lines with GST allocation (tax spread across the lines of each taxed voucher; remainder on last line)
  const il = readCsv(dir, 'inventory_lines.csv');
  const byVoucher = new Map<string, Row[]>();
  for (const r of il) { const a = byVoucher.get(r.voucher_id) ?? []; a.push(r); byVoucher.set(r.voucher_id, a); }
  const taxed = new Set(['Sales', 'Purchase', 'Credit Note', 'Debit Note']);
  const lineRows: unknown[][] = [];
  for (const [vid, lines] of byVoucher) {
    const v = vById.get(vid)!;
    const tax = num(v.tax_amount);
    const isTaxed = taxed.has(v.voucher_type) && tax > 0;
    const base = lines.reduce((s, l) => s + Math.abs(num(l.line_amount)), 0);
    const salesVoucher = v.voucher_type === 'Sales' || v.voucher_type === 'Credit Note';
    const supplierState = salesVoucher ? companyState : (stateOf.get(v.party_ledger_id) ?? companyState);
    const pos = salesVoucher ? (stateOf.get(v.party_ledger_id) ?? companyState) : companyState;
    let allocated = 0;
    lines.forEach((l, idx) => {
      let lineTax = 0;
      if (isTaxed) {
        lineTax = idx === lines.length - 1 ? round2(tax - allocated) : round2((tax * Math.abs(num(l.line_amount))) / base);
        allocated = round2(allocated + lineTax);
      }
      const sp = splitTax(lineTax, supplierState, pos);
      lineRows.push([l.voucher_id, l.item_id, l.item_name, l.godown || 'Main Location', num(l.qty), l.unit, num(l.rate), num(l.line_amount), l.stock_direction, num(l.stock_change),
        nz(l.accounting_ledger), nz(l.order_due_date), itemHsn.get(l.item_id) ?? null, isTaxed ? 5 : 0, sp.cgst, sp.sgst, sp.igst]);
    });
  }
  await bulk(c, 'inventory_lines', ['voucher_id', 'item_id', 'item_name', 'godown', 'qty', 'unit', 'rate', 'line_amount', 'stock_direction', 'stock_change', 'accounting_ledger', 'order_due_date', 'hsn', 'gst_rate', 'cgst', 'sgst', 'igst'], lineRows);
  counts.inventory_lines = lineRows.length;

  const ba = readCsv(dir, 'bill_allocations.csv');
  await bulk(c, 'bill_allocations', ['voucher_id', 'ledger_id', 'bill_reference', 'bill_type', 'signed_amount', 'due_date'],
    ba.map((r) => [r.voucher_id, nz(r.ledger_id), r.bill_reference, r.bill_type, num(r.signed_amount_tally), nz(r.due_date)]));
  counts.bill_allocations = ba.length;

  const bo = readCsv(dir, 'bill_outstanding.csv');
  await bulk(c, 'bills', ['bill_reference', 'party_ledger_id', 'party_name', 'bill_kind', 'invoice_date', 'due_date', 'original_total', 'remaining', 'status', 'days_overdue'],
    bo.map((r) => [r.bill_reference, r.party_ledger_id, r.party_name, r.bill_kind, nz(r.invoice_date), nz(r.due_date), num(r.original_total), num(r.remaining), r.status, num(r.days_overdue)]));
  counts.bill_outstanding = bo.length;

  const bom = readCsv(dir, 'sample_bom.csv');
  await bulk(c, 'boms', ['finished_item_id', 'component_item_id', 'qty_per_piece', 'component_unit'], bom.map((r) => [r.finished_item_id, r.component_item_id, num(r.component_qty_per_piece), r.component_unit]));
  counts.sample_bom = bom.length;

  // masters in the dataset come from Tally (01-Masters.xml), so they count as already synced
  await c.query(`update items set tally_synced_at = now()`);
  await c.query(`update ledgers set tally_synced_at = now()`);

  // the dataset's reference snapshots are validated, not loaded (stock/ledger balances are derived)
  counts.stock_snapshot = readCsv(dir, 'stock_snapshot.csv').length;
  counts.ledger_balance = readCsv(dir, 'ledger_balance.csv').length;
  void fs; void path;

  // continue voucher numbering of seed prefixes is separate (S7-*), nothing to bump
  return { counts };
}

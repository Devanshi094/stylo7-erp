import type { FastifyInstance } from 'fastify';
import ExcelJS from 'exceljs';
import { pool } from '../db/pool.js';
import { guard } from '../auth.js';
import { gstRange, gstSummary, hsnSummary, gstRegister } from './gst.js';

async function asOf(q: any): Promise<string> {
  return q.asOf ?? (await pool.query(`select coalesce(max(date), current_date)::text d from vouchers`)).rows[0].d;
}

export async function dashboard(as: string) {
  const one = async (s: string, a: unknown[] = []) => (await pool.query(s, a)).rows[0];
  const stock = await one(`select round(sum(closing_qty*standard_cost) filter (where category in ('Lower','Capri','Shorts'))::numeric,2) fg_value,
      round(sum(closing_qty*standard_cost) filter (where category = 'Raw Material')::numeric,2) rm_value,
      count(*) filter (where closing_qty <= reorder_level and reorder_level > 0)::int low_items, count(*)::int items from stock_on_hand`);
  const recv = await one(`select coalesce(sum(remaining),0) total, coalesce(sum(remaining) filter (where status='Overdue'),0) overdue, count(*)::int n from bills where bill_kind='Receivable' and remaining>0.005`);
  const pay = await one(`select coalesce(sum(remaining),0) total, coalesce(sum(remaining) filter (where status='Overdue'),0) overdue, count(*)::int n from bills where bill_kind='Payable' and remaining>0.005`);
  const sales30 = await one(`select coalesce(sum(net_amount),0) v, count(*)::int n from vouchers where voucher_type='Sales' and status='posted' and date > ($1::date - 30) and date <= $1::date`, [as]);
  const monthly = (await pool.query(`select to_char(date_trunc('month',date),'YYYY-MM') as month,
      round(sum(net_amount) filter (where voucher_type='Sales')::numeric,2) sales, round(sum(net_amount) filter (where voucher_type='Purchase')::numeric,2) purchases
      from vouchers where status='posted' and voucher_type in ('Sales','Purchase') group by 1 order by 1`)).rows;
  const byCategory = (await pool.query(`select i.category, round(sum(l.line_amount)::numeric,2) amount, sum(l.qty)::numeric qty from inventory_lines l join items i on i.item_id=l.item_id join vouchers v on v.voucher_id=l.voucher_id
      where v.voucher_type='Sales' and v.status='posted' group by 1 order by 2 desc`)).rows;
  const ageing = (await pool.query(`select case when days_overdue<=0 then 'Not due' when days_overdue<=30 then '1-30' when days_overdue<=60 then '31-60' when days_overdue<=90 then '61-90' else '90+' end bucket,
      round(sum(remaining)::numeric,2) amount, count(*)::int n from bills where bill_kind='Receivable' and remaining>0.005 group by 1`)).rows;
  const outbox = (await pool.query(`select status, count(*)::int n from tally_outbox group by 1`)).rows;
  return { asOf: as, stock, receivables: recv, payables: pay, sales30, monthly, byCategory, ageing, outbox };
}

export async function salesAnalysis(dim: string, from: string, to: string) {
  if (!['category', 'style', 'size', 'colour'].includes(dim)) throw new Error('bad dimension');
  return (await pool.query(`select coalesce(i.${dim},'-') key, round(sum(case when v.voucher_type='Credit Note' then -l.line_amount else l.line_amount end)::numeric,2) amount,
      sum(case when v.voucher_type='Credit Note' then -l.qty else l.qty end)::numeric qty
      from inventory_lines l join items i on i.item_id=l.item_id join vouchers v on v.voucher_id=l.voucher_id
      where v.voucher_type in ('Sales','Credit Note') and v.status='posted' and v.date between $1 and $2 group by 1 order by 2 desc`, [from, to])).rows;
}

async function sheet(reply: any, name: string, columns: { header: string; key: string; width?: number }[], rows: any[]) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(name);
  ws.columns = columns.map((c) => ({ ...c, width: c.width ?? 18 }));
  ws.addRows(rows); ws.getRow(1).font = { bold: true }; ws.views = [{ state: 'frozen', ySplit: 1 }];
  const buf = await wb.xlsx.writeBuffer();
  return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', `attachment; filename="${name}.xlsx"`).send(Buffer.from(buf));
}

export async function reportRoutes(app: FastifyInstance) {
  app.get('/api/dashboard', { preHandler: guard() }, async (req) => dashboard(await asOf(req.query)));
  app.get('/api/reports/sales-analysis', { preHandler: guard() }, async (req) => { const q = req.query as any; const r = gstRange(q); return salesAnalysis(q.by ?? 'category', r.from, r.to); });
  app.get('/api/reports/low-stock', { preHandler: guard() }, async () =>
    (await pool.query(`select item_id, name, category, unit, closing_qty, reorder_level from stock_on_hand where reorder_level > 0 and closing_qty <= reorder_level order by closing_qty/nullif(reorder_level,0), item_id limit 500`)).rows);
  app.get('/api/reports/slow-movers', { preHandler: guard() }, async (req) => {
    const as = await asOf(req.query); const days = Number((req.query as any).days ?? 90);
    return (await pool.query(`select s.item_id, s.name, s.category, s.closing_qty, round((s.closing_qty*s.standard_cost)::numeric,2) value, max(l.date) last_sale
      from stock_on_hand s left join (select item_id, date from stock_ledger where movement_type='SALE' and not reversed) l on l.item_id=s.item_id
      where s.category in ('Lower','Capri','Shorts') and s.closing_qty > 0 group by s.item_id, s.name, s.category, s.closing_qty, s.standard_cost
      having max(l.date) is null or max(l.date) < ($1::date - $2::int) order by value desc limit 200`, [as, days])).rows;
  });
  app.get('/api/reports/ageing', { preHandler: guard() }, async (req) => {
    const kind = (req.query as any).kind === 'Payable' ? 'Payable' : 'Receivable';
    return (await pool.query(`select party_name, party_ledger_id,
      round(sum(remaining) filter (where days_overdue<=0)::numeric,2) not_due, round(sum(remaining) filter (where days_overdue between 1 and 30)::numeric,2) d30,
      round(sum(remaining) filter (where days_overdue between 31 and 60)::numeric,2) d60, round(sum(remaining) filter (where days_overdue between 61 and 90)::numeric,2) d90,
      round(sum(remaining) filter (where days_overdue>90)::numeric,2) d90plus, round(sum(remaining)::numeric,2) total
      from bills where bill_kind=$1 and remaining>0.005 group by 1,2 order by total desc`, [kind])).rows;
  });

  // ---- Excel exports ----
  app.get('/api/export/stock.xlsx', { preHandler: guard() }, async (req, reply) => {
    const rows = (await pool.query(`select item_id, name, category, style, size, colour, unit, closing_qty, standard_cost, round(closing_qty*standard_cost,2) value, hsn, gst_rate from stock_on_hand order by item_id`)).rows;
    return sheet(reply, 'stock', ['item_id', 'name', 'category', 'style', 'size', 'colour', 'unit', 'closing_qty', 'standard_cost', 'value', 'hsn', 'gst_rate'].map((k) => ({ header: k, key: k })), rows);
  });
  app.get('/api/export/outstanding.xlsx', { preHandler: guard() }, async (req, reply) => {
    const rows = (await pool.query(`select bill_reference, party_name, bill_kind, invoice_date, due_date, original_total, remaining, status, days_overdue from bills where remaining>0.005 order by bill_kind, due_date`)).rows;
    return sheet(reply, 'outstanding', Object.keys(rows[0] ?? { bill_reference: 1 }).map((k) => ({ header: k, key: k })), rows);
  });
  app.get('/api/export/sales-register.xlsx', { preHandler: guard() }, async (req, reply) => {
    const r = gstRange(req.query);
    const rows = (await pool.query(`select voucher_number, voucher_type, date, party_name, net_amount, tax_amount, total_amount, status from vouchers where voucher_type in ('Sales','Credit Note') and date between $1 and $2 order by date, voucher_number`, [r.from, r.to])).rows;
    return sheet(reply, 'sales-register', ['voucher_number', 'voucher_type', 'date', 'party_name', 'net_amount', 'tax_amount', 'total_amount', 'status'].map((k) => ({ header: k, key: k })), rows);
  });
  app.get('/api/export/gst-register.xlsx', { preHandler: guard() }, async (req, reply) => {
    const q = req.query as any; const r = gstRange(q);
    const rows = await gstRegister(q.kind === 'inward' ? 'inward' : 'outward', r.from, r.to);
    return sheet(reply, 'gst-register', ['voucher_number', 'voucher_type', 'date', 'party_name', 'gstin', 'place_of_supply', 'taxable', 'cgst', 'sgst', 'igst', 'total_amount'].map((k) => ({ header: k, key: k })), rows);
  });
  app.get('/api/export/gst-summary.xlsx', { preHandler: guard() }, async (req, reply) => {
    const r = gstRange(req.query); const s = await gstSummary(r.from, r.to); const h = await hsnSummary(r.from, r.to);
    const wb = new ExcelJS.Workbook();
    const w1 = wb.addWorksheet('Outward by rate'); w1.columns = ['rate', 'taxable', 'cgst', 'sgst', 'igst'].map((k) => ({ header: k, key: k, width: 16 })); w1.addRows(s.outward);
    const w2 = wb.addWorksheet('Inward (ITC)'); w2.columns = w1.columns; w2.addRows(s.inward);
    const w3 = wb.addWorksheet('HSN summary'); w3.columns = ['hsn', 'unit', 'rate', 'qty', 'taxable', 'cgst', 'sgst', 'igst'].map((k) => ({ header: k, key: k, width: 14 })); w3.addRows(h);
    for (const w of [w1, w2, w3]) w.getRow(1).font = { bold: true };
    const buf = await wb.xlsx.writeBuffer();
    return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', 'attachment; filename="gst-summary.xlsx"').send(Buffer.from(buf));
  });
}

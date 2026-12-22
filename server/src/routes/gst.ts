import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { guard } from '../auth.js';
import { validateGstin, STATE_CODES } from '../gst/rules.js';

// Outward = Sales - Credit Notes; Inward (ITC) = Purchases - Debit Notes. Orders never carry tax liability.
const OUT = `('Sales','Credit Note')`, IN = `('Purchase','Debit Note')`;

export function gstRange(q: any) {
  return { from: q.from ?? '0001-01-01', to: q.to ?? '9999-12-31' };
}

export async function gstSummary(from: string, to: string) {
  const sql = (types: string) => `select l.gst_rate rate,
      round(sum(case when v.voucher_type in ('Credit Note','Debit Note') then -l.line_amount else l.line_amount end)::numeric,2) taxable,
      round(sum(case when v.voucher_type in ('Credit Note','Debit Note') then -l.cgst else l.cgst end)::numeric,2) cgst,
      round(sum(case when v.voucher_type in ('Credit Note','Debit Note') then -l.sgst else l.sgst end)::numeric,2) sgst,
      round(sum(case when v.voucher_type in ('Credit Note','Debit Note') then -l.igst else l.igst end)::numeric,2) igst
    from inventory_lines l join vouchers v on v.voucher_id=l.voucher_id
    where v.status='posted' and v.voucher_type in ${types} and v.date between $1 and $2 group by l.gst_rate order by l.gst_rate`;
  const outward = (await pool.query(sql(OUT), [from, to])).rows;
  const inward = (await pool.query(sql(IN), [from, to])).rows;
  const tot = (rows: any[]) => rows.reduce((a, r) => ({ taxable: a.taxable + r.taxable, cgst: a.cgst + r.cgst, sgst: a.sgst + r.sgst, igst: a.igst + r.igst }), { taxable: 0, cgst: 0, sgst: 0, igst: 0 });
  const o = tot(outward), i = tot(inward);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return {
    from, to, outward, inward, outwardTotal: o, inwardTotal: i,
    netLiability: { cgst: r2(o.cgst - i.cgst), sgst: r2(o.sgst - i.sgst), igst: r2(o.igst - i.igst), total: r2(o.cgst + o.sgst + o.igst - i.cgst - i.sgst - i.igst) },
  };
}

export async function hsnSummary(from: string, to: string) {
  return (await pool.query(`select l.hsn, l.unit, l.gst_rate rate,
      round(sum(case when v.voucher_type='Credit Note' then -l.qty else l.qty end)::numeric,3) qty,
      round(sum(case when v.voucher_type='Credit Note' then -l.line_amount else l.line_amount end)::numeric,2) taxable,
      round(sum(case when v.voucher_type='Credit Note' then -l.cgst else l.cgst end)::numeric,2) cgst,
      round(sum(case when v.voucher_type='Credit Note' then -l.sgst else l.sgst end)::numeric,2) sgst,
      round(sum(case when v.voucher_type='Credit Note' then -l.igst else l.igst end)::numeric,2) igst
    from inventory_lines l join vouchers v on v.voucher_id=l.voucher_id
    where v.status='posted' and v.voucher_type in ${OUT} and v.date between $1 and $2 group by 1,2,3 order by 1,3`, [from, to])).rows;
}

export async function gstRegister(kind: 'outward' | 'inward', from: string, to: string) {
  const types = kind === 'outward' ? OUT : IN;
  return (await pool.query(`select v.voucher_number, v.voucher_type, v.date, v.party_name, l2.gstin, v.place_of_supply, l2.state_code,
      round(sum(l.line_amount)::numeric,2) taxable, round(sum(l.cgst)::numeric,2) cgst, round(sum(l.sgst)::numeric,2) sgst, round(sum(l.igst)::numeric,2) igst, v.total_amount
    from vouchers v join inventory_lines l on l.voucher_id=v.voucher_id left join ledgers l2 on l2.ledger_id=v.party_ledger_id
    where v.status='posted' and v.voucher_type in ${types} and v.date between $1 and $2
    group by v.voucher_number, v.voucher_type, v.date, v.party_name, l2.gstin, v.place_of_supply, l2.state_code, v.total_amount order by v.date, v.voucher_number`, [from, to])).rows;
}

export async function gstRoutes(app: FastifyInstance) {
  app.get('/api/gst/summary', { preHandler: guard() }, async (req) => { const r = gstRange(req.query); return gstSummary(r.from, r.to); });
  app.get('/api/gst/hsn', { preHandler: guard() }, async (req) => { const r = gstRange(req.query); return hsnSummary(r.from, r.to); });
  app.get('/api/gst/register', { preHandler: guard() }, async (req) => {
    const q = req.query as any; const r = gstRange(q);
    return gstRegister(q.kind === 'inward' ? 'inward' : 'outward', r.from, r.to);
  });
  app.get('/api/gst/states', { preHandler: guard() }, async () => STATE_CODES);
  app.post('/api/gst/validate-gstin', { preHandler: guard() }, async (req) => validateGstin(z.object({ gstin: z.string() }).parse(req.body).gstin));
  app.get('/api/gst/missing-gstin', { preHandler: guard() }, async () =>
    (await pool.query(`select ledger_id, name, role, state_code from ledgers where role in ('Customer','Supplier') and (gstin is null or gstin='') order by ledger_id limit 500`)).rows);
  app.put('/api/gst/items/:id', { preHandler: guard('store', 'accounts') }, async (req) => {
    const b = z.object({ hsn: z.string().regex(/^\d{4,8}$/), gstRate: z.number().min(0).max(40) }).parse(req.body);
    await pool.query(`update items set hsn=$2, gst_rate=$3 where item_id=$1`, [(req.params as any).id, b.hsn, b.gstRate]);
    return { ok: true };
  });
}

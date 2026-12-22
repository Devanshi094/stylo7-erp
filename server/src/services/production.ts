import type pg from 'pg';
import { z } from 'zod';
import { HttpError, nextNumber, audit, getSetting, round2, round3, lockedStock } from './common.js';
import { enqueueOutbox } from './vouchers.js';

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const stockJournalInput = z.object({
  date: dateStr,
  narration: z.string().max(500).optional(),
  out: z.array(z.object({ itemId: z.string(), qty: z.number().positive() })).min(1),
  in: z.array(z.object({ itemId: z.string(), qty: z.number().positive() })).min(1),
  productionOrderId: z.number().int().optional(),
});
export const materialOutInput = z.object({
  date: dateStr,
  supplierLedgerId: z.string(),
  narration: z.string().max(500).optional(),
  lines: z.array(z.object({ itemId: z.string(), qty: z.number().positive() })).min(1),
});

async function loadItems(c: pg.PoolClient, ids: string[]) {
  const r = await c.query(`select * from items where item_id = any($1)`, [ids]);
  const m = new Map(r.rows.map((x) => [x.item_id, x]));
  for (const id of ids) if (!m.has(id)) throw new HttpError(404, `Item ${id} not found`);
  return m;
}

async function insertLines(c: pg.PoolClient, vid: string, godown: string, items: Map<string, any>, lines: { itemId: string; qty: number }[], dir: 'IN' | 'OUT') {
  for (const l of lines) {
    const it = items.get(l.itemId);
    const rate = Number(it.standard_cost);
    await c.query(`insert into inventory_lines(voucher_id,item_id,item_name,godown,qty,unit,rate,line_amount,stock_direction,stock_change,hsn)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [vid, it.item_id, it.name, godown, l.qty, it.unit, rate, round2(l.qty * rate), dir, dir === 'IN' ? l.qty : -l.qty, it.hsn]);
  }
}

export async function createStockJournal(c: pg.PoolClient, input: z.infer<typeof stockJournalInput>, username: string) {
  const cfg = await getSetting<any>(c, 'tally');
  const ids = [...input.out.map((l) => l.itemId), ...input.in.map((l) => l.itemId)];
  const items = await loadItems(c, ids);
  const stock = await lockedStock(c, input.out.map((l) => l.itemId));
  const need = new Map<string, number>();
  for (const l of input.out) need.set(l.itemId, (need.get(l.itemId) ?? 0) + l.qty);
  for (const [id, q] of need) {
    const have = stock.get(id)?.qty ?? 0;
    if (q > have + 1e-9) throw new HttpError(409, `Insufficient stock for ${items.get(id).name}: need ${q}, have ${round3(have)}`, { itemId: id, need: q, have });
  }
  const number = await nextNumber(c, 'Stock Journal');
  const value = round2(input.in.reduce((s, l) => s + l.qty * Number(items.get(l.itemId).standard_cost), 0));
  await c.query(`insert into vouchers(voucher_id,voucher_type,voucher_number,date,narration,net_amount,total_amount,posting,source,created_by)
    values ($1,'Stock Journal',$1,$2,$3,$4,$4,false,'ims',$5)`, [number, input.date, input.narration ?? 'Manufacturing / stock transfer', value, username]);
  await insertLines(c, number, cfg.godown ?? 'Main Location', items, input.out, 'OUT');
  await insertLines(c, number, cfg.godown ?? 'Main Location', items, input.in, 'IN');
  await enqueueOutbox(c, number, 'Stock Journal');
  await audit(c, username, 'create', 'voucher', number, { type: 'Stock Journal' });
  return { voucherId: number };
}

export const ADJUSTMENT_REASONS = ['Physical count correction', 'Damaged', 'Lost / missing', 'Found extra', 'Sample issued', 'Quality rejection', 'Other'] as const;
export const stockAdjustmentInput = z.object({
  itemId: z.string().min(1),
  direction: z.enum(['IN', 'OUT']),
  qty: z.number().positive().max(1_000_000),
  reason: z.enum(ADJUSTMENT_REASONS),
  note: z.string().max(300).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  clientRequestId: z.string().min(8).max(80).optional(),
});

/** Correct stock for a reason that is not a sale/purchase/production (count difference, damage, loss). Always leaves an ADJUSTMENT movement with the reason. */
export async function createStockAdjustment(c: pg.PoolClient, input: z.infer<typeof stockAdjustmentInput>, username: string) {
  if (input.clientRequestId) {
    await c.query('select pg_advisory_xact_lock(hashtext($1))', [input.clientRequestId]);
    const ex = (await c.query(`select voucher_id from vouchers where client_request_id=$1`, [input.clientRequestId])).rows[0];
    if (ex) return { voucherId: ex.voucher_id, duplicate: true };
  }
  const cfg = await getSetting<any>(c, 'tally');
  const items = await loadItems(c, [input.itemId]);
  const it = items.get(input.itemId);
  if (input.direction === 'OUT') {
    const have = (await lockedStock(c, [input.itemId])).get(input.itemId)?.qty ?? 0;
    if (input.qty > have + 1e-9) throw new HttpError(409, `Cannot remove ${input.qty}: only ${round3(have)} of ${it.name} in stock`, { itemId: input.itemId, have });
  }
  const number = await nextNumber(c, 'Stock Adjustment');
  const value = round2(input.qty * Number(it.standard_cost));
  const narration = `Stock adjustment: ${input.reason}${input.note ? ' - ' + input.note : ''}`;
  await c.query(`insert into vouchers(voucher_id,voucher_type,voucher_number,date,narration,net_amount,total_amount,posting,source,created_by,client_request_id)
    values ($1,'Stock Adjustment',$1,$2,$3,$4,$4,false,'ims',$5,$6)`, [number, input.date, narration, value, username, input.clientRequestId ?? null]);
  await insertLines(c, number, cfg.godown ?? 'Main Location', items, [{ itemId: input.itemId, qty: input.qty }], input.direction);
  await enqueueOutbox(c, number, 'Stock Adjustment');
  await audit(c, username, 'create', 'voucher', number, { type: 'Stock Adjustment', reason: input.reason, direction: input.direction, qty: input.qty });
  return { voucherId: number };
}

export async function createMaterialOut(c: pg.PoolClient, input: z.infer<typeof materialOutInput>, username: string) {
  const cfg = await getSetting<any>(c, 'tally');
  const sup = (await c.query(`select * from ledgers where ledger_id=$1 and role='Supplier'`, [input.supplierLedgerId])).rows[0];
  if (!sup) throw new HttpError(404, 'Job-work supplier not found');
  const items = await loadItems(c, input.lines.map((l) => l.itemId));
  const stock = await lockedStock(c, input.lines.map((l) => l.itemId));
  for (const l of input.lines) {
    const have = stock.get(l.itemId)?.qty ?? 0;
    if (l.qty > have + 1e-9) throw new HttpError(409, `Insufficient stock for ${items.get(l.itemId).name}: need ${l.qty}, have ${round3(have)}`);
  }
  const number = await nextNumber(c, 'Material Out');
  const value = round2(input.lines.reduce((s, l) => s + l.qty * Number(items.get(l.itemId).standard_cost), 0));
  await c.query(`insert into vouchers(voucher_id,voucher_type,voucher_number,date,party_ledger_id,party_name,narration,net_amount,total_amount,posting,source,created_by)
    values ($1,'Material Out',$1,$2,$3,$4,$5,$6,$6,false,'ims',$7)`, [number, input.date, sup.ledger_id, sup.name, input.narration ?? 'Material issued for outside job work', value, username]);
  await insertLines(c, number, cfg.godown ?? 'Main Location', items, input.lines, 'OUT');
  await enqueueOutbox(c, number, 'Material Out');
  await audit(c, username, 'create', 'voucher', number, { type: 'Material Out' });
  return { voucherId: number };
}

export async function bomFor(c: { query: pg.Pool['query'] }, finishedItemId: string) {
  const r = await c.query(`select b.component_item_id, i.name, b.qty_per_piece, b.component_unit, i.standard_cost, s.closing_qty
    from boms b join items i on i.item_id=b.component_item_id join stock_on_hand s on s.item_id=b.component_item_id
    where b.finished_item_id=$1 order by b.component_item_id`, [finishedItemId]);
  return r.rows;
}

export async function createProductionOrder(c: pg.PoolClient, input: { finishedItemId: string; qty: number; plannedDate?: string; notes?: string }, username: string) {
  const it = (await c.query(`select item_id, category from items where item_id=$1`, [input.finishedItemId])).rows[0];
  if (!it) throw new HttpError(404, 'Finished item not found');
  const bom = await bomFor(c, input.finishedItemId);
  if (!bom.length) throw new HttpError(400, 'No BOM defined for this item');
  const number = await nextNumber(c, 'Production Order');
  const r = await c.query(`insert into production_orders(number, finished_item_id, qty, planned_date, notes, created_by) values ($1,$2,$3,$4,$5,$6) returning id`,
    [number, input.finishedItemId, input.qty, input.plannedDate ?? null, input.notes ?? null, username]);
  await audit(c, username, 'create', 'production_order', number);
  return { id: r.rows[0].id, number };
}

/** Complete: consumes the BOM (or the supplied actuals) and produces the finished item via a Stock Journal. */
export async function completeProductionOrder(c: pg.PoolClient, id: number, opts: { date: string; producedQty?: number; actual?: { itemId: string; qty: number }[] }, username: string) {
  const po = (await c.query(`select * from production_orders where id=$1 for update`, [id])).rows[0];
  if (!po) throw new HttpError(404, 'Production order not found');
  if (po.status !== 'planned') throw new HttpError(409, `Order is already ${po.status}`);
  const produced = opts.producedQty ?? Number(po.qty);
  const bom = await bomFor(c, po.finished_item_id);
  const out = opts.actual?.length ? opts.actual : bom.map((b) => ({ itemId: b.component_item_id, qty: round3(Number(b.qty_per_piece) * produced) }));
  const sj = await createStockJournal(c, { date: opts.date, narration: `Production ${po.number}`, out, in: [{ itemId: po.finished_item_id, qty: produced }] }, username);
  await c.query(`update production_orders set status='completed', completed_date=$2, voucher_id=$3 where id=$1`, [id, opts.date, sj.voucherId]);
  return { voucherId: sj.voucherId };
}

export async function bomVariance(c: { query: pg.Pool['query'] }, id: number) {
  const po = (await c.query(`select * from production_orders where id=$1`, [id])).rows[0];
  if (!po || !po.voucher_id) throw new HttpError(404, 'Completed production order not found');
  const produced = Number((await c.query(`select coalesce(sum(qty),0) q from inventory_lines where voucher_id=$1 and stock_direction='IN'`, [po.voucher_id])).rows[0].q);
  const r = await c.query(`
    select coalesce(b.component_item_id, a.item_id) item_id, i.name, i.unit, i.standard_cost,
           round(coalesce(b.qty_per_piece,0) * $2::numeric, 3) as planned_qty, coalesce(a.qty,0) as actual_qty
    from (select * from boms where finished_item_id=$1) b
    full join (select item_id, sum(qty) qty from inventory_lines where voucher_id=$3 and stock_direction='OUT' group by 1) a on a.item_id=b.component_item_id
    join items i on i.item_id = coalesce(b.component_item_id, a.item_id)
    order by 1`, [po.finished_item_id, produced, po.voucher_id]);
  return r.rows.map((x) => ({ ...x, variance_qty: round3(Number(x.actual_qty) - Number(x.planned_qty)), variance_value: round2((Number(x.actual_qty) - Number(x.planned_qty)) * Number(x.standard_cost)) }));
}

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, tx } from '../db/pool.js';
import { guard } from '../auth.js';
import { HttpError, audit } from '../services/common.js';
import { bomFor, bomVariance, completeProductionOrder, createMaterialOut, createProductionOrder, createStockJournal, createStockAdjustment, stockAdjustmentInput, ADJUSTMENT_REASONS, materialOutInput, stockJournalInput } from '../services/production.js';

export async function productionRoutes(app: FastifyInstance) {
  app.get('/api/boms/:itemId', { preHandler: guard() }, async (req) => {
    const id = (req.params as any).itemId;
    const rows = await bomFor(pool, id);
    return { itemId: id, components: rows, unitCost: Math.round(rows.reduce((s, r) => s + Number(r.qty_per_piece) * Number(r.standard_cost), 0) * 100) / 100 };
  });
  app.put('/api/boms/:itemId', { preHandler: guard('store') }, async (req) => {
    const id = (req.params as any).itemId;
    const b = z.object({ components: z.array(z.object({ itemId: z.string(), qtyPerPiece: z.number().positive() })).min(1) }).parse(req.body);
    await tx(async (c) => {
      const ids = b.components.map((x) => x.itemId);
      const r = await c.query(`select item_id, unit from items where item_id = any($1)`, [ids]);
      if (r.rowCount !== new Set(ids).size) throw new HttpError(400, 'Unknown component item');
      const unit = new Map(r.rows.map((x) => [x.item_id, x.unit]));
      await c.query(`delete from boms where finished_item_id=$1`, [id]);
      for (const x of b.components) await c.query(`insert into boms values ($1,$2,$3,$4)`, [id, x.itemId, x.qtyPerPiece, unit.get(x.itemId)]);
      await audit(c, req.user.username, 'update', 'bom', id);
    });
    return { ok: true };
  });

  app.get('/api/production-orders', { preHandler: guard() }, async () =>
    (await pool.query(`select p.*, i.name item_name from production_orders p join items i on i.item_id=p.finished_item_id order by p.id desc limit 200`)).rows);
  app.post('/api/production-orders', { preHandler: guard('store') }, async (req, reply) => {
    const b = z.object({ finishedItemId: z.string(), qty: z.number().positive(), plannedDate: z.string().optional(), notes: z.string().optional() }).parse(req.body);
    return reply.code(201).send(await tx((c) => createProductionOrder(c, b, req.user.username)));
  });
  app.post('/api/production-orders/:id/complete', { preHandler: guard('store') }, async (req) => {
    const b = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), producedQty: z.number().positive().optional(), actual: z.array(z.object({ itemId: z.string(), qty: z.number().positive() })).optional() }).parse(req.body);
    return tx((c) => completeProductionOrder(c, Number((req.params as any).id), b, req.user.username));
  });
  app.post('/api/production-orders/:id/cancel', { preHandler: guard('store') }, async (req) => {
    const r = await pool.query(`update production_orders set status='cancelled' where id=$1 and status='planned'`, [(req.params as any).id]);
    if (!r.rowCount) throw new HttpError(409, 'Only planned orders can be cancelled');
    return { ok: true };
  });
  app.get('/api/production-orders/:id/variance', { preHandler: guard() }, async (req) => bomVariance(pool, Number((req.params as any).id)));

  app.post('/api/stock-journals', { preHandler: guard('store') }, async (req, reply) => reply.code(201).send(await tx((c) => createStockJournal(c, stockJournalInput.parse(req.body), req.user.username))));
  app.get('/api/stock/adjustment-reasons', { preHandler: guard() }, async () => ADJUSTMENT_REASONS);
  app.post('/api/stock/adjustments', { preHandler: guard('store') }, async (req, reply) => {
    const r: any = await tx((c) => createStockAdjustment(c, stockAdjustmentInput.parse(req.body), req.user.username));
    return reply.code(r.duplicate ? 200 : 201).send(r);
  });
  app.post('/api/job-work/material-out', { preHandler: guard('store') }, async (req, reply) => reply.code(201).send(await tx((c) => createMaterialOut(c, materialOutInput.parse(req.body), req.user.username))));
  app.get('/api/job-work', { preHandler: guard() }, async () =>
    (await pool.query(`select v.voucher_id, v.voucher_number, v.date, v.party_name, v.net_amount, v.narration, o.status tally_status
       from vouchers v left join tally_outbox o on o.voucher_id=v.voucher_id and o.action='create' where v.voucher_type='Material Out' order by v.date desc, v.voucher_id desc limit 200`)).rows);

  // scrap & WIP overview
  app.get('/api/production/wip-scrap', { preHandler: guard() }, async () =>
    (await pool.query(`select item_id, name, category, unit, closing_qty from stock_on_hand where category in ('WIP','Scrap') order by category, item_id`)).rows);
}

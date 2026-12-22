import type { FastifyInstance } from 'fastify';
import { pool } from '../db/pool.js';
import { guard } from '../auth.js';
import { HttpError, audit } from '../services/common.js';
import { ping, pullMasters, pushMasters, reconcile } from '../tally/sync.js';
import { processOutbox, loadPushVoucher } from '../tally/outbox.js';
import { pullLedgerVouchers } from '../tally/vouchersync.js';
import { tallyConfig, TallyUnreachable } from '../tally/client.js';
import { voucherXml } from '../tally/xml.js';

const wrap = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn(); } catch (e) {
    if (e instanceof TallyUnreachable) throw new HttpError(503, e.message);
    throw e;
  }
};

export async function tallyRoutes(app: FastifyInstance) {
  const mgr = guard('accounts');

  app.get('/api/tally/status', { preHandler: guard() }, async () => {
    const conn = await ping();
    const { cfg } = await tallyConfig();
    const outbox = (await pool.query(`select status, count(*)::int n from tally_outbox group by 1`)).rows;
    const lastPull = (await pool.query(`select at, message from tally_log where kind='pull' and ok order by id desc limit 1`)).rows[0] ?? null;
    const lastPush = (await pool.query(`select at from tally_log where kind='push' and ok order by id desc limit 1`)).rows[0] ?? null;
    const lastRecon = (await pool.query(`select at, ok, message from tally_log where kind='reconcile' order by id desc limit 1`)).rows[0] ?? null;
    return { connection: conn, gstMode: cfg.gstMode, outbox, lastPull, lastPush, lastRecon };
  });
  app.post('/api/tally/pull-masters', { preHandler: mgr }, async (req) => {
    const r = await wrap(pullMasters); await audit(pool, req.user.username, 'tally-pull', 'masters', undefined, r); return r;
  });
  app.post('/api/tally/push-masters', { preHandler: mgr }, async (req) => {
    const r = await wrap(pushMasters); await audit(pool, req.user.username, 'tally-push', 'masters', undefined, r); return r;
  });
  app.post('/api/tally/pull-vouchers', { preHandler: mgr }, async (req) => {
    const r = await wrap(() => pullLedgerVouchers()); await audit(pool, req.user.username, 'tally-pull', 'vouchers', undefined, { ...r, warnings: r.warnings.length }); return r;
  });
  app.get('/api/tally/outbox', { preHandler: guard() }, async (req) => {
    const s = (req.query as any).status;
    return (await pool.query(`select o.*, v.date, v.party_name, v.total_amount from tally_outbox o join vouchers v on v.voucher_id=o.voucher_id
      ${s ? 'where o.status=$1' : ''} order by o.id desc limit 300`, s ? [s] : [])).rows;
  });
  app.post('/api/tally/outbox/process', { preHandler: mgr }, async (req) => {
    const force = (req.body as any)?.force === true;
    const r = await processOutbox({ force }); await audit(pool, req.user.username, 'tally-sync', 'outbox', undefined, { sent: r.sent, processed: r.processed }); return r;
  });
  app.post('/api/tally/outbox/:id/retry', { preHandler: mgr }, async (req) => {
    const id = Number((req.params as any).id);
    const r = await pool.query(`update tally_outbox set status='pending', next_attempt_at=now(), attempts = case when status='dead' then 0 else attempts end where id=$1 and status not in ('sent','cancelled')`, [id]);
    if (!r.rowCount) throw new HttpError(409, 'Entry not found or already sent');
    return processOutbox({ ids: [id] });
  });
  app.get('/api/tally/preview/:voucherId', { preHandler: guard() }, async (req, reply) => {
    const v = await loadPushVoucher((req.params as any).voucherId).catch(() => null);
    if (!v) throw new HttpError(404, 'Voucher not found');
    const { company, cfg } = await tallyConfig();
    return reply.header('Content-Type', 'text/xml; charset=utf-8').send(voucherXml(company, v, cfg as any));
  });
  app.get('/api/tally/reconcile', { preHandler: guard('accounts') }, async () => wrap(reconcile));
  app.get('/api/tally/log', { preHandler: guard() }, async () => (await pool.query(`select * from tally_log order by id desc limit 200`)).rows);
}

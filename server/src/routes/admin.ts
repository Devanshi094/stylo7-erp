import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { guard } from '../auth.js';
import { HttpError, audit, getSetting } from '../services/common.js';
import { hashPassword, isProd, passwordProblem } from '../security.js';
import { runImport } from '../importer/run.js';
import { validateImport } from '../importer/validate.js';
import { config } from '../config.js';

export async function adminRoutes(app: FastifyInstance) {
  app.get('/api/admin/users', { preHandler: guard('admin') }, async () => {
    return (await pool.query(`select id, username, role, active, must_change_password, locked_until, password_changed_at, created_at from app_users order by id`)).rows;
  });
  const adminOnly = async (req: any) => { if (req.user.role !== 'admin') throw new HttpError(403, 'Admin only'); };
  app.post('/api/admin/users', { preHandler: guard('admin') }, async (req, reply) => {
    await adminOnly(req);
    const b = z.object({ username: z.string().min(3).max(50).regex(/^[A-Za-z0-9._-]+$/), password: z.string().max(200), role: z.enum(['admin', 'store', 'sales', 'accounts']) }).parse(req.body);
    const prob = passwordProblem(b.password, b.username);
    if (prob) throw new HttpError(400, prob);
    // the admin chooses a starting password; the user must replace it at first login
    await pool.query(`insert into app_users(username,password_hash,role,must_change_password) values ($1,$2,$3,true)`, [b.username, hashPassword(b.password), b.role]);
    await audit(pool, req.user.username, 'create', 'user', b.username, { role: b.role });
    return reply.code(201).send({ ok: true });
  });
  app.put('/api/admin/users/:id', { preHandler: guard('admin') }, async (req) => {
    await adminOnly(req);
    const b = z.object({ password: z.string().max(200).optional(), role: z.enum(['admin', 'store', 'sales', 'accounts']).optional(), active: z.boolean().optional() }).parse(req.body);
    const id = Number((req.params as any).id);
    const target = (await pool.query(`select * from app_users where id=$1`, [id])).rows[0];
    if (!target) throw new HttpError(404, 'User not found');
    if (b.password) { const prob = passwordProblem(b.password, target.username); if (prob) throw new HttpError(400, prob); }
    const losingAdmin = target.role === 'admin' && target.active && ((b.role && b.role !== 'admin') || b.active === false);
    if (losingAdmin) {
      const others = (await pool.query(`select count(*)::int n from app_users where role='admin' and active and id <> $1`, [id])).rows[0].n;
      if (others === 0) throw new HttpError(409, 'Cannot remove or disable the last active admin');
    }
    // any change to password, role or active flag ends that user's existing sessions
    const bump = b.password !== undefined || b.role !== undefined || b.active !== undefined;
    await pool.query(`update app_users set password_hash=coalesce($2,password_hash), role=coalesce($3,role), active=coalesce($4,active),
      must_change_password = case when $2::text is not null then true else must_change_password end,
      failed_attempts = case when $2::text is not null or $4 = true then 0 else failed_attempts end,
      locked_until = case when $2::text is not null or $4 = true then null else locked_until end,
      token_version = token_version + $5 where id=$1`, [id, b.password ? hashPassword(b.password) : null, b.role ?? null, b.active ?? null, bump ? 1 : 0]);
    await audit(pool, req.user.username, 'update', 'user', String(id), { ...b, password: b.password ? '***' : undefined });
    return { ok: true };
  });
  app.get('/api/admin/audit', { preHandler: guard('admin') }, async () => {
    return (await pool.query(`select * from audit_log order by id desc limit 300`)).rows;
  });
  app.get('/api/admin/settings', { preHandler: guard('admin') }, async () => ({ company: await getSetting(pool, 'company'), tally: await getSetting(pool, 'tally') }));
  app.put('/api/admin/settings/:key', { preHandler: guard('admin') }, async (req) => {
    const key = (req.params as any).key; if (!['company', 'tally'].includes(key)) throw new HttpError(404, 'Unknown settings key');
    const body = z.record(z.any()).parse(req.body);
    await pool.query(`update settings set value = value || $2::jsonb where key=$1`, [key, JSON.stringify(body)]);
    await audit(pool, req.user.username, 'update', 'settings', key, body);
    return { ok: true };
  });
  app.get('/api/admin/validate', { preHandler: guard('admin') }, async () => validateImport(config.datasetDir));
  app.post('/api/admin/reseed', { preHandler: guard('admin') }, async (req) => {
    // destructive: wipes every document. Needs an explicit confirmation phrase and is off in production unless ALLOW_RESEED=1.
    if (isProd() && process.env.ALLOW_RESEED !== '1') throw new HttpError(403, 'Reloading the demo dataset is disabled in production (set ALLOW_RESEED=1 to allow)');
    if ((req.body as any)?.confirm !== 'WIPE ALL DATA') throw new HttpError(400, `Send {"confirm":"WIPE ALL DATA"} to confirm`);
    const force = (req.body as any)?.force === true;
    const r = await runImport(config.datasetDir, force);
    await audit(pool, req.user.username, 'reseed', 'dataset');
    return r;
  });
}

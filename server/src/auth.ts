import '@fastify/jwt';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { pool } from './db/pool.js';

declare module '@fastify/jwt' {
  interface FastifyJWT { payload: { sub: number; username: string; role: string; tv: number }; user: { sub: number; username: string; role: string; tv: number } }
}
export type Role = 'admin' | 'store' | 'sales' | 'accounts';

async function check(req: FastifyRequest, reply: FastifyReply, roles: Role[], allowPending: boolean) {
  try { await req.jwtVerify(); } catch { return reply.code(401).send({ error: 'Not authenticated' }); }
  // The database is the authority: a disabled user, a changed password/role (token_version) or a deleted user ends the session at once.
  const u = (await pool.query(`select username, role, active, token_version, must_change_password from app_users where id=$1`, [req.user.sub])).rows[0];
  if (!u || !u.active || u.token_version !== req.user.tv) return reply.code(401).send({ error: 'Session expired, please sign in again' });
  if (u.must_change_password && !allowPending) return reply.code(403).send({ error: 'You must change your password before continuing', code: 'PASSWORD_CHANGE_REQUIRED' });
  req.user = { ...req.user, username: u.username, role: u.role };
  if (roles.length && u.role !== 'admin' && !roles.includes(u.role as Role)) return reply.code(403).send({ error: `Role '${u.role}' cannot do this` });
}

/** Route guard: any authenticated user, or one of the listed roles (admin always passes). */
export function guard(...roles: Role[]) {
  return (req: FastifyRequest, reply: FastifyReply) => check(req, reply, roles, false);
}
/** Same, but usable while a password change is still pending (the change-password and me routes). */
export function guardPending() {
  return (req: FastifyRequest, reply: FastifyReply) => check(req, reply, [], true);
}

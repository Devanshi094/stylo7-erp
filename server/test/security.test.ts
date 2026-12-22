import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { freshApp, login } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { config } from '../src/config.js';
import { buildApp } from '../src/app.js';
import { seedUsers } from '../src/db/init.js';
import { passwordProblem, hashPassword } from '../src/security.js';

let app: Awaited<ReturnType<typeof freshApp>>; let A: { authorization: string };
const call = (method: string, url: string, payload?: unknown, h: Record<string, string> = A) => app.inject({ method: method as any, url, payload: payload as any, headers: h });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const strong = 'Tr0ub4dor-Stylo-9';

beforeAll(async () => {
  app = await freshApp();
  await pool.query(`delete from app_users where username in ('locktest','newbie')`);   // leftovers from a previous run
  A = await login(app, 'admin', 'admin123');
});
afterAll(async () => { await app.close(); await pool.end(); });

describe('password policy', () => {
  it('rejects short, single-class, common and username-containing passwords', () => {
    expect(passwordProblem('short1')).toMatch(/at least 10/);
    expect(passwordProblem('onlyletterslong')).toMatch(/letters and numbers/);
    expect(passwordProblem('1234567890')).toMatch(/letters and numbers/);
    expect(passwordProblem('Password123')).toMatch(/too common/);
    expect(passwordProblem('rajesh-Pass-2026', 'rajesh')).toMatch(/username/);
    expect(passwordProblem(strong, 'admin')).toBeNull();
  });
});

describe('login lockout', () => {
  beforeAll(async () => { await pool.query(`insert into app_users(username,password_hash,role) values ('locktest',$1,'sales')`, [hashPassword(strong)]); });
  const attempt = (password: string, username = 'locktest') => app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

  it('locks the account after 5 wrong passwords, even for the right password, and says nothing that distinguishes cases', async () => {
    const unknown = await attempt('whatever-123', 'no-such-user');
    for (let i = 0; i < 5; i++) expect((await attempt('wrong-password-1')).statusCode).toBe(401);
    const locked = await attempt(strong);
    expect(locked.statusCode).toBe(401);
    expect(locked.json()).toEqual(unknown.json());                                   // same message as an unknown user
    const row = (await pool.query(`select locked_until from app_users where username='locktest'`)).rows[0];
    expect(new Date(row.locked_until).getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    expect((await pool.query(`select count(*)::int n from audit_log where action='login-failed' and username='locktest'`)).rows[0].n).toBeGreaterThanOrEqual(5);
  });
  it('works again after the lock expires and the failure counter resets on success', async () => {
    await pool.query(`update app_users set locked_until = now() - interval '1 minute' where username='locktest'`);
    for (let i = 0; i < 3; i++) await attempt('wrong-password-1');
    expect((await attempt(strong)).statusCode).toBe(200);
    expect((await pool.query(`select failed_attempts from app_users where username='locktest'`)).rows[0].failed_attempts).toBe(0);
  });
  it('an admin reset unlocks the account', async () => {
    for (let i = 0; i < 5; i++) await attempt('wrong-password-1');
    const id = (await pool.query(`select id from app_users where username='locktest'`)).rows[0].id;
    expect((await call('PUT', `/api/admin/users/${id}`, { password: 'N3w-Temp-Pass-77' })).statusCode).toBe(200);
    expect((await attempt('N3w-Temp-Pass-77')).statusCode).toBe(200);
  });
});

describe('forced password change and session revocation', () => {
  let token = ''; let id = 0;
  it('weak passwords cannot be set by an admin; a strong one creates a must-change account', async () => {
    expect((await call('POST', '/api/admin/users', { username: 'newbie', password: 'weak', role: 'store' })).statusCode).toBe(400);
    expect((await call('POST', '/api/admin/users', { username: 'newbie', password: 'Temp-Start-4821', role: 'store' })).statusCode).toBe(201);
    const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'newbie', password: 'Temp-Start-4821' } });
    expect(r.json().user.mustChangePassword).toBe(true);
    token = r.json().token; id = (await pool.query(`select id from app_users where username='newbie'`)).rows[0].id;
  });
  it('until the password is changed every route except me/change-password is blocked', async () => {
    const r = await call('GET', '/api/items', undefined, bearer(token));
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await call('GET', '/api/auth/me', undefined, bearer(token))).json().mustChangePassword).toBe(true);
  });
  it('change-password verifies the current password and applies the policy', async () => {
    const cp = (currentPassword: string, newPassword: string) => call('POST', '/api/auth/change-password', { currentPassword, newPassword }, bearer(token));
    expect((await cp('wrong-current-1', strong)).statusCode).toBe(400);
    expect((await cp('Temp-Start-4821', 'short')).statusCode).toBe(400);
    expect((await cp('Temp-Start-4821', 'Temp-Start-4821')).json().error).toMatch(/different/);
    const ok = await cp('Temp-Start-4821', strong);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.mustChangePassword).toBe(false);
    const old = token; token = ok.json().token;
    expect((await call('GET', '/api/items', undefined, bearer(token))).statusCode).toBe(200);
    expect((await call('GET', '/api/items', undefined, bearer(old))).statusCode).toBe(401);       // the pre-change token is dead
  });
  it('disabling a user ends their session immediately; re-enabling does not resurrect the old token', async () => {
    expect((await call('PUT', `/api/admin/users/${id}`, { active: false })).statusCode).toBe(200);
    expect((await call('GET', '/api/items', undefined, bearer(token))).statusCode).toBe(401);
    expect((await call('PUT', `/api/admin/users/${id}`, { active: true })).statusCode).toBe(200);
    expect((await call('GET', '/api/items', undefined, bearer(token))).statusCode).toBe(401);
  });
  it('refuses to disable or demote the last active admin', async () => {
    const adminId = (await pool.query(`select id from app_users where username='admin'`)).rows[0].id;
    expect((await call('PUT', `/api/admin/users/${adminId}`, { active: false })).statusCode).toBe(409);
    expect((await call('PUT', `/api/admin/users/${adminId}`, { role: 'sales' })).statusCode).toBe(409);
  });
});

describe('tokens', () => {
  it('rejects tokens signed with another secret, alg=none, and expired tokens', async () => {
    const payload = { sub: 1, username: 'admin', role: 'admin', tv: 0 };
    expect((await call('GET', '/api/items', undefined, bearer(jwt.sign(payload, 'x'.repeat(40))))).statusCode).toBe(401);
    const none = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url') + '.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.';
    expect((await call('GET', '/api/items', undefined, bearer(none))).statusCode).toBe(401);
    expect((await call('GET', '/api/items', undefined, bearer(jwt.sign(payload, config.jwtSecret, { expiresIn: -10 })))).statusCode).toBe(401);
  });
});

describe('access control', () => {
  it('admin-only endpoints reject other roles', async () => {
    const sales = await login(app, 'sales', 'sales123');
    for (const [m, u] of [['GET', '/api/admin/settings'], ['GET', '/api/admin/validate'], ['GET', '/api/admin/audit'], ['GET', '/api/admin/users'], ['POST', '/api/admin/reseed']] as const) {
      expect((await call(m, u, m === 'POST' ? {} : undefined, sales)).statusCode, `${m} ${u}`).toBe(403);
    }
  });
  it('reseed needs the confirmation phrase and is blocked in production', async () => {
    expect((await call('POST', '/api/admin/reseed', { force: true })).statusCode).toBe(400);
    process.env.NODE_ENV = 'production';
    try { expect((await call('POST', '/api/admin/reseed', { force: true, confirm: 'WIPE ALL DATA' })).statusCode).toBe(403); } finally { process.env.NODE_ENV = 'test'; }
  });
  it('a sales user cannot cancel a purchase document', async () => {
    const store = await login(app, 'store', 'store123');
    const sup = (await pool.query(`select ledger_id from ledgers where role='Supplier' limit 1`)).rows[0].ledger_id;
    const p = await call('POST', '/api/vouchers', { type: 'Purchase', date: '2025-09-30', partyLedgerId: sup, lines: [{ itemId: 'DM-0001', qty: 1, rate: 90 }] }, store);
    expect(p.statusCode).toBe(201);
    const sales = await login(app, 'sales', 'sales123');
    expect((await call('POST', `/api/vouchers/${p.json().voucherId}/cancel`, {}, sales)).statusCode).toBe(403);
    expect((await call('POST', `/api/vouchers/${p.json().voucherId}/cancel`, {}, store)).statusCode).toBe(200);
  });
});

describe('HTTP hardening', () => {
  it('sends security headers and no CORS headers by default', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/health', headers: { origin: 'https://evil.example' } });
    expect(r.headers['content-security-policy']).toContain("default-src 'self'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
  it('rate-limits login attempts per client', async () => {
    const saved = config.loginRateLimit; config.loginRateLimit = 3;
    const limited = await buildApp();
    try {
      const codes: number[] = [];
      for (let i = 0; i < 5; i++) codes.push((await limited.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ratetest', password: 'x' } })).statusCode);
      expect(codes.slice(0, 3)).toEqual([401, 401, 401]);
      expect(codes.slice(3)).toEqual([429, 429]);
    } finally { config.loginRateLimit = saved; await limited.close(); }
  });
  it('rejects oversized and malformed login bodies cleanly', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'a'.repeat(500), password: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: { $ne: '' }, password: 'x' } as any })).statusCode).toBe(400);
  });
});

describe('first-run user seeding', () => {
  it('flags accounts that still use the well-known default passwords', async () => {
    process.env.ALLOW_DEMO_USERS = '0';
    try {
      await seedUsers();
      const rows = (await pool.query(`select username, must_change_password from app_users where username in ('admin','store','sales','accounts') order by 1`)).rows;
      expect(rows.every((r) => r.must_change_password)).toBe(true);
      expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'admin123' } })).json().user.mustChangePassword).toBe(true);
    } finally {
      process.env.ALLOW_DEMO_USERS = '1';
      await pool.query(`update app_users set must_change_password=false, token_version=token_version+1 where username in ('admin','store','sales','accounts')`);
    }
  });
  it('creates a single admin from ADMIN_PASSWORD on an empty install, rejecting weak values', async () => {
    await pool.query(`update app_users set username = username || '_old'`);   // simulate an empty install without losing the other tests' rows
    await pool.query(`alter table app_users disable trigger all`);
    const saved = (await pool.query(`select * from app_users`)).rows;
    await pool.query(`delete from app_users`);
    process.env.ALLOW_DEMO_USERS = '0';
    try {
      process.env.ADMIN_PASSWORD = 'weak';
      await expect(seedUsers()).rejects.toThrow(/ADMIN_PASSWORD rejected/);
      process.env.ADMIN_PASSWORD = strong;
      await seedUsers();
      const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: strong } });
      expect(r.statusCode).toBe(200);
      expect(r.json().user).toMatchObject({ role: 'admin', mustChangePassword: false });
      expect((await pool.query(`select count(*)::int n from app_users`)).rows[0].n).toBe(1);
    } finally {
      delete process.env.ADMIN_PASSWORD; process.env.ALLOW_DEMO_USERS = '1';
      await pool.query(`delete from app_users`);
      for (const u of saved) await pool.query(`insert into app_users(id,username,password_hash,role,active,must_change_password,failed_attempts,locked_until,token_version,created_at) values ($1,regexp_replace($2,'_old$',''),$3,$4,$5,$6,$7,$8,$9,$10)`,
        [u.id, u.username, u.password_hash, u.role, u.active, u.must_change_password, u.failed_attempts, u.locked_until, u.token_version, u.created_at]);
      await pool.query(`alter table app_users enable trigger all`);
    }
  });
});

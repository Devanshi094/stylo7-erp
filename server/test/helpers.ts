import { buildApp } from '../src/app.js';
import { initDb } from '../src/db/init.js';
import { runImport } from '../src/importer/run.js';
import { config } from '../src/config.js';
import { pool } from '../src/db/pool.js';

export async function freshApp() {
  await initDb();
  await runImport(config.datasetDir, true);
  // each test file starts from clean demo accounts (security tests flag/lock some of them)
  await pool.query(`update app_users set must_change_password=false, active=true, locked_until=null, failed_attempts=0 where username in ('admin','store','sales','accounts')`);
  return buildApp();
}

export async function login(app: Awaited<ReturnType<typeof buildApp>>, username: string, password: string) {
  const r = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  if (r.statusCode !== 200) throw new Error('login failed ' + r.body);
  return { authorization: `Bearer ${r.json().token}` };
}

export const admin = (app: any) => login(app, 'admin', 'admin123');

export async function firstCustomer(state?: string) {
  const r = await pool.query(`select ledger_id from ledgers where role='Customer' ${state ? 'and state_code=$1' : ''} order by ledger_id limit 1`, state ? [state] : []);
  return r.rows[0].ledger_id as string;
}
export async function stockOf(itemId: string) {
  return Number((await pool.query(`select closing_qty from stock_on_hand where item_id=$1`, [itemId])).rows[0].closing_qty);
}

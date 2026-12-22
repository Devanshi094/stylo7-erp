/**
 * Ready-made TEST logins for hands-on testing (see TEST-GUIDE-SIMPLE.md).
 *   npm run test-users          create or reset the four test accounts (they never ask for a password change)
 *   npm run test-users:remove   delete them again
 *
 * These passwords are written in a guide, so they are NOT secret: remove the accounts (or never run this) on a real installation.
 * They satisfy the normal password rules; only the "must change at first login" flag is left off.
 */
import { requireConfig } from '../config.js';
import { pool } from '../db/pool.js';
import { hashPassword, passwordProblem } from '../security.js';

export const TEST_USERS: { username: string; password: string; role: 'admin' | 'sales' | 'store' | 'accounts' }[] = [
  { username: 'test.admin', password: 'Stylo7-Admin-2026', role: 'admin' },
  { username: 'test.sales', password: 'Stylo7-Sales-2026', role: 'sales' },
  { username: 'test.store', password: 'Stylo7-Store-2026', role: 'store' },
  { username: 'test.accounts', password: 'Stylo7-Accounts-2026', role: 'accounts' },
];

async function main() {
  requireConfig();
  const remove = process.argv.includes('--remove');
  if (remove) {
    // also the throw-away people the story guide creates
    const names = [...TEST_USERS.map((u) => u.username), 'story.newhire'];
    const r = await pool.query(`delete from app_users where username = any($1)`, [names]);
    console.log(`Removed ${r.rowCount} test account(s).`);
    return;
  }
  for (const u of TEST_USERS) {
    const prob = passwordProblem(u.password, u.username);
    if (prob) throw new Error(`Test password for ${u.username} breaks the password rules: ${prob}`);
    await pool.query(
      `insert into app_users(username, password_hash, role, active, must_change_password, password_changed_at)
       values ($1, $2, $3, true, false, now())
       on conflict (username) do update set password_hash = excluded.password_hash, role = excluded.role, active = true,
         must_change_password = false, failed_attempts = 0, locked_until = null, token_version = app_users.token_version + 1, password_changed_at = now()`,
      [u.username, hashPassword(u.password), u.role]);
  }
  console.log('Test accounts are ready:');
  for (const u of TEST_USERS) console.log(`  ${u.username.padEnd(14)} ${u.password.padEnd(22)} (${u.role})`);
  console.log('Remove them later with: npm run test-users:remove');
}

main().then(() => pool.end()).catch((e) => { console.error('ERROR:', e.message); process.exit(1); });

import bcrypt from 'bcryptjs';
import { requireConfig } from '../config.js';
import { KNOWN_DEFAULTS, hashPassword, randomPassword, passwordProblem } from '../security.js';
import { pool } from './pool.js';
import { runMigrations } from './migrate.js';

export async function initDb() {
  requireConfig();
  await runMigrations();
  await pool.query(`insert into settings(key,value) values
    ('company', $1::jsonb), ('tally', $2::jsonb)
    on conflict (key) do nothing`, [
    JSON.stringify({ name: 'DEMO APPAREL WORKS - SYNTHETIC', stateCode: '27', gstin: '', currency: 'INR' }),
    JSON.stringify({
      gstMode: 'demo',               // 'demo' = single Demo Output/Input Tax ledgers; 'gst' = CGST/SGST/IGST ledgers
      salesLedger: 'Demo Domestic Sales',
      purchaseLedger: 'Demo Material Purchases',
      salesReturnLedger: 'Demo Sales Returns',
      purchaseReturnLedger: 'Demo Purchase Returns',
      outputTaxLedger: 'Demo Output Tax',
      inputTaxLedger: 'Demo Input Tax',
      outputCgst: 'Output CGST', outputSgst: 'Output SGST', outputIgst: 'Output IGST',
      inputCgst: 'Input CGST', inputSgst: 'Input SGST', inputIgst: 'Input IGST',
      godown: 'Main Location',
    })]);
  // number sequences for IMS-originated vouchers (prefix S7- avoids clashing with demo D- numbers)
  const seqs: [string, string][] = [['Sales', 'S7-SAL'], ['Purchase', 'S7-PUR'], ['Credit Note', 'S7-CN'], ['Debit Note', 'S7-DN'],
    ['Sales Order', 'S7-SO'], ['Purchase Order', 'S7-PO'], ['Stock Journal', 'S7-SJ'], ['Material Out', 'S7-MO'], ['Stock Adjustment', 'S7-ADJ'], ['Production Order', 'S7-PRD']];
  for (const [t, p] of seqs) {
    await pool.query('insert into number_sequences(voucher_type,prefix) values ($1,$2) on conflict do nothing', [t, p]);
  }
  await pool.query(`insert into voucher_types(voucher_type,affects_inventory,posting) values ('Purchase Order',false,false) on conflict do nothing`);
  await seedUsers();
}

if (process.argv[1] && process.argv[1].endsWith('init.ts')) {
  initDb().then(() => { console.log('db initialised'); return pool.end(); }).catch((e) => { console.error(e); process.exit(1); });
}

/**
 * First run: create ONE admin with a password from ADMIN_PASSWORD (or a random one printed once). Never seeds well-known passwords.
 * ALLOW_DEMO_USERS=1 (tests only) seeds the four development accounts. Accounts found still using a known default password are
 * forced to change it at next login.
 */
export async function seedUsers() {
  const count = (await pool.query(`select count(*)::int n from app_users`)).rows[0].n;
  if (process.env.ALLOW_DEMO_USERS === '1') {
    for (const [u, p] of Object.entries(KNOWN_DEFAULTS)) {
      await pool.query(`insert into app_users(username,password_hash,role) values ($1,$2,$3) on conflict do nothing`, [u, bcrypt.hashSync(p, 4), u]);
    }
    return;
  }
  if (count === 0) {
    const given = process.env.ADMIN_PASSWORD;
    if (given) { const prob = passwordProblem(given, 'admin'); if (prob) throw new Error(`ADMIN_PASSWORD rejected: ${prob}`); }
    const pw = given ?? randomPassword();
    await pool.query(`insert into app_users(username,password_hash,role,must_change_password,password_changed_at) values ('admin',$1,'admin',$2,now())`, [hashPassword(pw), !given]);
    if (!given) console.log(`\n=== FIRST RUN: admin account created ===\n  username: admin\n  password: ${pw}\n  (shown once; you must change it at first login)\n`);
    return;
  }
  // existing installs: force a change for any account still on a known default password
  const rows = (await pool.query(`select id, username, password_hash from app_users where not must_change_password`)).rows;
  for (const r of rows) {
    const d = KNOWN_DEFAULTS[r.username];
    if (d && bcrypt.compareSync(d, r.password_hash)) {
      await pool.query(`update app_users set must_change_password=true, token_version = token_version + 1 where id=$1`, [r.id]);
      console.warn(`SECURITY: account '${r.username}' uses a well-known default password; it must be changed at next login.`);
    }
  }
}

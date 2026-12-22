import { pullLedgerVouchers } from './vouchersync.js';
import { reconcile, ping } from './sync.js';
import { pool } from '../db/pool.js';
const p = await ping();
if (!p.reachable || !p.companyLoaded) { console.log('Tally not ready:', JSON.stringify(p)); await pool.end(); process.exit(1); }
const t = Date.now();
const r = await pullLedgerVouchers();
console.log('pull vouchers:', JSON.stringify({ ...r, warnings: r.warnings.slice(0, 5), warningCount: r.warnings.length }), `${Date.now() - t}ms`);
const rec = await reconcile();
console.log('reconcile:', JSON.stringify(rec.summary));
if (rec.partyMismatches.length) console.log('party diffs:', JSON.stringify(rec.partyMismatches.slice(0, 5)));
await pool.end();

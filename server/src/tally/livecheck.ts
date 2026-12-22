// Read-only smoke test against a live TallyPrime gateway: `npm run tally:check`
// Reads from Tally only (ping, master pull into the IMS database, reconciliation). Pushes nothing.
import { ping, pullMasters, reconcile } from './sync.js';
import { pool } from '../db/pool.js';

const r = await ping();
console.log('ping:', JSON.stringify(r));
if (r.reachable && r.companyLoaded) {
  console.log('pull masters:', JSON.stringify(await pullMasters()));
  const rec = await reconcile();
  console.log('reconcile:', JSON.stringify(rec.summary));
  if (rec.stockMismatches.length) console.log('stock differences (first 5):', JSON.stringify(rec.stockMismatches.slice(0, 5)));
  if (rec.partyMismatches.length) console.log('party differences (first 5):', JSON.stringify(rec.partyMismatches.slice(0, 5)));
}
await pool.end();

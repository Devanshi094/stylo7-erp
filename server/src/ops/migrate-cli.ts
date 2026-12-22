// Apply pending database migrations now (takes a verified backup first). Used by DEPLOY-NEW-VERSION before the service restarts.
import { runMigrations } from '../db/migrate.js';
import { pool } from '../db/pool.js';
await runMigrations({ log: (m: string) => console.log(m) } as any);
const r = await pool.query(`select version, name, applied_at from schema_migrations order by version`);
for (const x of r.rows) console.log(`  migration ${x.version} ${x.name}`);
const n = await pool.query(`select count(*)::int n from stock_movements`).catch(() => null);
if (n) console.log(`  stock movements recorded: ${n.rows[0].n}`);
await pool.end();

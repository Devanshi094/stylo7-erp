import { config, requireConfig } from '../config.js';
import { pool, tx } from '../db/pool.js';
import { initDb } from '../db/init.js';
import { loadDataset } from './load.js';
import { validateImport } from './validate.js';

export async function runImport(dir = config.datasetDir, force = false) {
  requireConfig();
  await initDb();
  const ims = (await pool.query(`select count(*)::int n from vouchers where source='ims'`)).rows[0].n;
  if (ims > 0 && !force) throw new Error(`${ims} IMS-created vouchers exist; re-seeding would delete them. Re-run with --force to wipe.`);
  const r = await tx((c) => loadDataset(c, dir));
  const checks = await validateImport(dir);
  return { counts: r.counts, checks };
}

if (process.argv[1] && process.argv[1].endsWith('run.ts')) {
  runImport(undefined, process.argv.includes('--force')).then(({ counts, checks }) => {
    console.log('loaded', counts);
    for (const c of checks) console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}  ${c.detail}`);
    const failed = checks.filter((c) => !c.ok).length;
    console.log(failed ? `\n${failed} CHECK(S) FAILED` : `\nall ${checks.length} checks passed`);
    return pool.end().then(() => process.exit(failed ? 1 : 0));
  }).catch((e) => { console.error(e); process.exit(1); });
}

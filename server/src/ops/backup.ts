/**
 * Database backup and restore for the IMS (PostgreSQL custom-format dumps).
 *   npm run backup                 -> backups/stylo7-YYYYMMDD-HHMMSS.dump  (+ .sha256), keeps the newest BACKUP_KEEP (default 14)
 *   npm run backup:verify          -> restores the newest dump into a scratch database and compares row counts, then drops it
 *   npm run restore -- <file> [--target <db>] [--yes]
 * The database password is passed through the environment (PGPASSWORD), never on a command line.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../config.js';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));

export function dbParts(url = config.databaseUrl) {
  const u = new URL(url);
  return { host: u.hostname, port: u.port || '5432', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.replace(/^\//, '') };
}

export function pgBin(tool: 'pg_dump' | 'pg_restore'): string {
  const exe = process.platform === 'win32' ? `${tool}.exe` : tool;
  if (process.env.PG_BIN) return path.join(process.env.PG_BIN, exe);
  if (process.platform === 'win32') {
    const base = 'C:\\Program Files\\PostgreSQL';
    if (fs.existsSync(base)) {
      for (const v of fs.readdirSync(base).sort((a, b) => Number(b) - Number(a))) {
        const p = path.join(base, v, 'bin', exe);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return exe;   // rely on PATH
}

export const backupDir = () => path.resolve(process.env.BACKUP_DIR ?? path.join(here, '../../../backups'));
const env = (d: ReturnType<typeof dbParts>) => ({ ...process.env, PGPASSWORD: d.password });
const conn = (d: ReturnType<typeof dbParts>) => ['-h', d.host, '-p', d.port, '-U', d.user];

export interface BackupResult { file: string; bytes: number; sha256: string; tocEntries: number; pruned: string[] }

export async function runBackup(): Promise<BackupResult> {
  const d = dbParts();
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 19);
  const file = path.join(dir, `${d.database}-${stamp}.dump`);
  await run(pgBin('pg_dump'), [...conn(d), '-Fc', '--no-owner', '-f', file, d.database], { env: env(d), maxBuffer: 1 << 26 });
  const bytes = fs.statSync(file).size;
  // a dump that cannot be listed is not a backup
  const toc = (await run(pgBin('pg_restore'), ['--list', file], { maxBuffer: 1 << 26 })).stdout.split('\n').filter((l) => l && !l.startsWith(';')).length;
  if (bytes < 1024 || toc < 10) { fs.rmSync(file, { force: true }); throw new Error(`Backup looks empty or corrupt (${bytes} bytes, ${toc} objects); removed`); }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(`${file}.sha256`, `${sha256}  ${path.basename(file)}\n`);
  // retention
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP ?? 14));
  const all = fs.readdirSync(dir).filter((f) => f.startsWith(`${d.database}-`) && f.endsWith('.dump')).sort();
  const pruned = all.slice(0, Math.max(0, all.length - keep));
  for (const f of pruned) { fs.rmSync(path.join(dir, f), { force: true }); fs.rmSync(path.join(dir, `${f}.sha256`), { force: true }); }
  return { file, bytes, sha256, tocEntries: toc, pruned };
}

export function checkSha(file: string): boolean {
  const side = `${file}.sha256`;
  if (!fs.existsSync(side)) return false;
  const want = fs.readFileSync(side, 'utf8').split(/\s+/)[0];
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') === want;
}

export function latestBackup(): string | null {
  const dir = backupDir();
  if (!fs.existsSync(dir)) return null;
  const d = dbParts();
  const all = fs.readdirSync(dir).filter((f) => f.startsWith(`${d.database}-`) && f.endsWith('.dump')).sort();
  return all.length ? path.join(dir, all[all.length - 1]) : null;
}

const KEY_TABLES = ['items', 'ledgers', 'vouchers', 'inventory_lines', 'ledger_entries', 'bills', 'app_users', 'tally_outbox'];

async function counts(database: string, d: ReturnType<typeof dbParts>) {
  const c = new pg.Client({ host: d.host, port: Number(d.port), user: d.user, password: d.password, database });
  await c.connect();
  try {
    const out: Record<string, number> = {};
    for (const t of KEY_TABLES) out[t] = Number((await c.query(`select count(*) n from ${t}`)).rows[0].n);
    return out;
  } finally { await c.end(); }
}

/** Restore a dump into `target` (created if missing). Refuses to touch the live database unless allowLive. */
export async function restoreBackup(file: string, target: string, opts: { allowLive?: boolean } = {}) {
  const d = dbParts();
  if (!/^[A-Za-z0-9_]+$/.test(target)) throw new Error('Target database name may contain only letters, digits and underscore');
  if (target === d.database && !opts.allowLive) throw new Error(`Refusing to overwrite the live database '${target}'. Restore to another name, or pass --overwrite-live --yes.`);
  // accept a path relative to the app root or just a file name from the backups folder
  if (!fs.existsSync(file)) {
    const alt = [path.resolve(here, '../../..', file), path.join(backupDir(), path.basename(file))].find((c) => fs.existsSync(c));
    if (alt) file = alt;
  }
  if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);
  if (fs.existsSync(`${file}.sha256`) && !checkSha(file)) throw new Error('Checksum mismatch: the backup file has been altered or is damaged');
  const admin = new pg.Client({ host: d.host, port: Number(d.port), user: d.user, password: d.password, database: 'postgres' });
  await admin.connect();
  try { if (!(await admin.query(`select 1 from pg_database where datname=$1`, [target])).rowCount) await admin.query(`create database ${target}`); } finally { await admin.end(); }
  await run(pgBin('pg_restore'), [...conn(d), '--clean', '--if-exists', '--no-owner', '-d', target, file], { env: env(d), maxBuffer: 1 << 26 }).catch((e) => {
    // pg_restore exits non-zero for harmless notices when --clean drops objects that do not exist yet; real failures leave tables missing, caught below
    if (!/does not exist/.test(String(e.stderr))) throw e;
  });
  return counts(target, d);
}

export async function verifyLatest() {
  const file = latestBackup();
  if (!file) throw new Error('No backup found');
  const d = dbParts();
  const scratch = `${d.database}_verify`;
  const live = await counts(d.database, d);
  const restored = await restoreBackup(file, scratch);
  const admin = new pg.Client({ host: d.host, port: Number(d.port), user: d.user, password: d.password, database: 'postgres' });
  await admin.connect(); await admin.query(`drop database if exists ${scratch}`); await admin.end();
  const diffs = KEY_TABLES.filter((t) => live[t] !== restored[t]).map((t) => `${t}: live ${live[t]} vs backup ${restored[t]}`);
  return { file, live, restored, diffs };
}

if (process.argv[1] && process.argv[1].endsWith('backup.ts')) {
  const cmd = process.argv[2] ?? 'backup';
  (async () => {
    if (cmd === 'backup') { const r = await runBackup(); console.log(`Backup written: ${r.file} (${(r.bytes / 1024).toFixed(0)} KB, ${r.tocEntries} objects, sha256 ${r.sha256.slice(0, 12)}…)${r.pruned.length ? `; pruned ${r.pruned.length} old` : ''}`); }
    else if (cmd === 'verify') {
      const r = await verifyLatest();
      console.log(`Verified ${r.file}`); console.log('restored row counts:', JSON.stringify(r.restored));
      if (r.diffs.length) { console.log('DIFFERENCES vs live database (expected only if data changed since the backup):\n  ' + r.diffs.join('\n  ')); }
      else console.log('Backup matches the live database.');
    } else if (cmd === 'restore') {
      const file = process.argv[3]; const ti = process.argv.indexOf('--target');
      const live = process.argv.includes('--overwrite-live');
      if (!file) throw new Error('Usage: npm run restore -- <file> [--target <db>] [--overwrite-live --yes]');
      const target = ti > 0 ? process.argv[ti + 1] : live ? dbParts().database : `${dbParts().database}_restore`;
      if (live && !process.argv.includes('--yes')) throw new Error('Restoring over the live database needs --yes. Stop the server first.');
      console.log(`Restored into '${target}':`, JSON.stringify(await restoreBackup(file, target, { allowLive: live })));
    } else throw new Error(`Unknown command ${cmd}`);
  })().then(() => process.exit(0)).catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
}

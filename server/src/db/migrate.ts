/**
 * Versioned database migrations.
 *  - Files: src/db/migrations/NNN_name.sql, applied in order, each in ONE transaction (all or nothing).
 *  - A pg_dump backup is taken automatically BEFORE the first pending migration whenever the database already holds data
 *    (disable only in tests with SKIP_MIGRATION_BACKUP=1). If the backup fails, nothing is migrated.
 *  - Applied files are checksummed; editing an already-applied migration is refused.
 *  - An advisory lock makes concurrent starts (service + CLI) safe.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(here, 'migrations');

export interface MigrationFile { version: number; name: string; file: string; sql: string; checksum: string }

export function loadMigrations(dir = MIGRATIONS_DIR): MigrationFile[] {
  return fs.readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort().map((f) => {
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    return { version: Number(f.slice(0, 3)), name: f.slice(4, -4), file: f, sql, checksum: crypto.createHash('sha256').update(sql).digest('hex') };
  });
}

export interface MigrationResult { applied: string[]; backup?: string; alreadyUpToDate: boolean }

export async function runMigrations(opts: { dir?: string; log?: (m: string) => void } = {}): Promise<MigrationResult> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock(7200)');
    await client.query(`create table if not exists schema_migrations (version int primary key, name text not null, checksum text not null, applied_at timestamptz not null default now())`);
    const files = loadMigrations(opts.dir);
    const done = new Map((await client.query(`select version, checksum from schema_migrations`)).rows.map((r) => [r.version as number, r.checksum as string]));
    for (const f of files) {
      const c = done.get(f.version);
      if (c && c !== f.checksum) throw new Error(`Migration ${f.file} was changed after it was applied (checksum mismatch). Add a new migration instead of editing an old one.`);
    }
    const pending = files.filter((f) => !done.has(f.version));
    if (!pending.length) return { applied: [], alreadyUpToDate: true };

    // safety: back up existing data before changing anything
    let backup: string | undefined;
    const hasData = (await client.query(`select to_regclass('public.items') is not null as t`)).rows[0].t
      && Number((await client.query(`select count(*) n from items`)).rows[0].n) > 0;
    if (hasData && process.env.SKIP_MIGRATION_BACKUP !== '1') {
      const { runBackup } = await import('../ops/backup.js');
      log(`Backing up the database before applying ${pending.length} migration(s)...`);
      try { backup = (await runBackup()).file; log(`Backup written: ${backup}`); }
      catch (e: any) { throw new Error(`Pre-migration backup FAILED, so no migration was applied: ${e?.message ?? e}`); }
    }

    const applied: string[] = [];
    for (const m of pending) {
      try {
        await client.query('begin');
        await client.query(m.sql);
        await client.query(`insert into schema_migrations(version, name, checksum) values ($1,$2,$3)`, [m.version, m.name, m.checksum]);
        await client.query('commit');
        applied.push(m.file); log(`Applied migration ${m.file}`);
      } catch (e: any) {
        await client.query('rollback').catch(() => {});
        throw new Error(`Migration ${m.file} failed and was rolled back (database unchanged by it): ${e?.message ?? e}`);
      }
    }
    return { applied, backup, alreadyUpToDate: false };
  } finally {
    await client.query('select pg_advisory_unlock(7200)').catch(() => {});
    client.release();
  }
}

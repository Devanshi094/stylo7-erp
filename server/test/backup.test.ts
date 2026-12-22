import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshApp } from './helpers.js';
import { pool } from '../src/db/pool.js';
import { runBackup, restoreBackup, verifyLatest, latestBackup, dbParts, checkSha } from '../src/ops/backup.js';

let app: Awaited<ReturnType<typeof freshApp>>; let dir = '';
beforeAll(async () => { app = await freshApp(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stylo7-bk-')); process.env.BACKUP_DIR = dir; });
afterAll(async () => { await app.close(); await pool.end(); fs.rmSync(dir, { recursive: true, force: true }); delete process.env.BACKUP_DIR; });

describe('backup and restore', () => {
  it('writes a verified dump with a checksum', async () => {
    const r = await runBackup();
    expect(fs.existsSync(r.file)).toBe(true);
    expect(r.bytes).toBeGreaterThan(50_000);
    expect(r.tocEntries).toBeGreaterThan(50);
    expect(checkSha(r.file)).toBe(true);
    expect(latestBackup()).toBe(r.file);
  });
  it('a restore into a scratch database reproduces the data, and verifyLatest agrees with the live database', async () => {
    const v = await verifyLatest();
    expect(v.diffs).toEqual([]);
    expect(v.restored.vouchers).toBe(2089);
    expect(v.restored.items).toBe(327);
  });
  it('detects a changed backup file and refuses to restore it', async () => {
    const f = latestBackup()!;
    const copy = path.join(dir, 'tampered.dump');
    fs.copyFileSync(f, copy); fs.copyFileSync(`${f}.sha256`, `${copy}.sha256`);
    fs.appendFileSync(copy, 'x');
    await expect(restoreBackup(copy, 'stylo7_test_scratch')).rejects.toThrow(/Checksum mismatch/);
  });
  it('refuses to restore over the live database unless explicitly allowed, and rejects unsafe database names', async () => {
    const f = latestBackup()!;
    await expect(restoreBackup(f, dbParts().database)).rejects.toThrow(/Refusing to overwrite the live database/);
    await expect(restoreBackup(f, 'x; drop database stylo7')).rejects.toThrow(/only letters, digits and underscore/);
  });
  it('keeps only the newest BACKUP_KEEP dumps', async () => {
    process.env.BACKUP_KEEP = '2';
    try { await runBackup(); await runBackup(); const last = await runBackup(); expect(last.pruned.length).toBeGreaterThanOrEqual(1); } finally { delete process.env.BACKUP_KEEP; }
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.dump') && f.startsWith('stylo7_test-')).length).toBe(2);
  });
});

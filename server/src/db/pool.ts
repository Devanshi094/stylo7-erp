import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import * as schema from './schema.js';

// NUMERIC -> JS number (amounts here are well within double precision for 2dp INR values)
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(20, (v) => parseInt(v, 10));
// DATE -> 'YYYY-MM-DD' string (avoid timezone shifts)
pg.types.setTypeParser(1082, (v) => v);

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
export const db = drizzle(pool, { schema });

export type Q = { query: (text: string, params?: unknown[]) => Promise<pg.QueryResult<any>> };

/** One database transaction: all-or-nothing. A deadlock / serialization clash is retried (up to 3 times) before giving up. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      const r = await fn(c);
      await c.query('commit');
      return r;
    } catch (e: any) {
      await c.query('rollback').catch(() => {});
      if ((e?.code === '40P01' || e?.code === '40001') && attempt < 3) { await new Promise((r) => setTimeout(r, 50 * attempt + Math.random() * 50)); continue; }
      throw e;
    } finally {
      c.release();
    }
  }
}

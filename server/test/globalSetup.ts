import fs from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';

export default async function setup() {
  const env = dotenv.parse(fs.readFileSync(new URL('../../.env', import.meta.url)));
  const admin = new pg.Client({ connectionString: env.DATABASE_URL.replace(/\/[^/]+$/, '/postgres') });
  await admin.connect();
  const r = await admin.query(`select 1 from pg_database where datname='stylo7_test'`);
  if (!r.rowCount) await admin.query('create database stylo7_test');
  await admin.end();
}

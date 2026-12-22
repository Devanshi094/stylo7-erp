import { defineConfig } from 'vitest/config';
import dotenv from 'dotenv';
import fs from 'node:fs';

// Tests run against a separate database (stylo7_test) so dev data is never touched.
const env = dotenv.parse(fs.readFileSync(new URL('../.env', import.meta.url)));
env.DATABASE_URL = env.DATABASE_URL.replace(/\/[^/]+$/, '/stylo7_test');

export default defineConfig({
  test: {
    env: { ...env, NODE_ENV: 'test', TALLY_AUTOSYNC: '0', ALLOW_DEMO_USERS: '1', SKIP_MIGRATION_BACKUP: '1', RATE_LIMIT_LOGIN: '1000', RATE_LIMIT_GLOBAL: '100000' },
    globalSetup: ['test/globalSetup.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 180000,
  },
});

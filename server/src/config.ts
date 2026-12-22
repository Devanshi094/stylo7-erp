import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });

export const config = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  jwtSecret: process.env.JWT_SECRET ?? '',
  port: Number(process.env.PORT ?? 4000),
  // Listen on this machine only by default. Set HOST=0.0.0.0 to serve other PCs on the network (then open the firewall port deliberately).
  host: process.env.HOST ?? '127.0.0.1',
  tallyUrl: process.env.TALLY_URL ?? 'http://localhost:9000',
  tallyCompany: process.env.TALLY_COMPANY ?? 'DEMO APPAREL WORKS - SYNTHETIC',
  datasetDir: process.env.DATASET_DIR ?? 'D:/STYL07/Apparel-Manufacturing-Synthetic-Tally-Demo',
  tallyAutosync: process.env.TALLY_AUTOSYNC === '1',
  corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean),
  loginRateLimit: Number(process.env.RATE_LIMIT_LOGIN ?? 10),
  globalRateLimit: Number(process.env.RATE_LIMIT_GLOBAL ?? 600),
};
export function requireConfig() {
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)');
  if (!config.jwtSecret) throw new Error('JWT_SECRET is not set (see .env.example)');
  if (config.jwtSecret.length < 32 || /^(change-me|secret|password)/i.test(config.jwtSecret)) throw new Error('JWT_SECRET must be a random string of at least 32 characters (e.g. `node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"`)');
}

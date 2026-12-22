import { requireConfig, config } from './config.js';
import { initDb } from './db/init.js';
import { buildApp } from './app.js';
import { startOutboxWorker } from './tally/outbox.js';

requireConfig();
await initDb();
const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
if (config.tallyAutosync) startOutboxWorker(app.log);

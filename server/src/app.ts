import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import jwt from '@fastify/jwt';
import fstatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZodError } from 'zod';
import { config } from './config.js';
import { HttpError } from './services/common.js';
import { coreRoutes } from './routes/core.js';
import { productionRoutes } from './routes/production.js';
import { gstRoutes } from './routes/gst.js';
import { reportRoutes } from './routes/reports.js';
import { adminRoutes } from './routes/admin.js';
import { tallyRoutes } from './routes/tally.js';

export async function buildApp() {
  const app = Fastify({ logger: process.env.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.authorization'] }, bodyLimit: 2 * 1024 * 1024 });
  // The UI is served from this same origin (and proxied there in dev), so CORS stays OFF unless origins are listed explicitly.
  if (config.corsOrigins.length) await app.register(cors, { origin: config.corsOrigins, credentials: false });
  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], objectSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"], upgradeInsecureRequests: null } },
    // HSTS only makes sense when the site really is served over HTTPS (reverse proxy); opt in with HSTS=1
    strictTransportSecurity: process.env.HSTS === '1' ? { maxAge: 15552000 } : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(rateLimit, { global: true, max: config.globalRateLimit, timeWindow: '1 minute' });
  await app.register(jwt, { secret: config.jwtSecret, verify: { algorithms: ['HS256'] }, sign: { algorithm: 'HS256' } });
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'Validation failed', issues: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message, detail: err.detail });
    if (err?.code === '23505') return reply.code(409).send({ error: 'Duplicate record' });
    if (err?.code === '23503') return reply.code(400).send({ error: 'Referenced record does not exist' });
    if (err?.code === '23514') return reply.code(400).send({ error: 'A value is outside the allowed range', detail: err.constraint });
    if (err?.code === '23502') return reply.code(400).send({ error: 'A required value is missing', detail: err.column });
    if (err?.code === 'P0001') return reply.code(409).send({ error: String(err.message).replace(/^.*?:\s*/, '') });   // rule enforced by the database (e.g. history is read-only)
    if (err?.code === '55P03' || err?.code === '40P01' || err?.code === '40001') return reply.code(503).send({ error: 'The system was busy with another change. Nothing was saved; please try again.', requestId: _req.id });
    if (err?.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    app.log.error({ err, requestId: _req.id }, 'unhandled error');
    if (process.env.NODE_ENV === 'test' && process.env.DEBUG_ERRORS) console.error('API ERROR', err?.message);
    return reply.code(500).send({ error: 'Something went wrong and nothing was saved. Please try again; if it keeps happening quote this reference to support.', requestId: _req.id });
  });
  app.get('/api/health', async () => ({ ok: true }));
  await app.register(coreRoutes);
  await app.register(productionRoutes);
  await app.register(gstRoutes);
  await app.register(reportRoutes);
  await app.register(adminRoutes);
  await app.register(tallyRoutes);

  // serve the built UI if present
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(dist)) {
    await app.register(fstatic, { root: dist });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html')));
  }
  return app;
}

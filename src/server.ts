/// <reference path="./types.d.ts" />
import express from 'express';
import { createRequire } from 'node:module';
import cors from 'cors';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { rateLimit } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { Redis } from 'ioredis';
import pino from 'pino';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';
import { requireCsrf } from './security.js';
import { authRouter } from './routes/auth.js';
import { jobsRouter } from './routes/jobs.js';
import { profileRouter } from './routes/profile.js';
import { adminRouter } from './routes/admin.js';

const logger = pino({ redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'] });
type HelmetOptions = {
  contentSecurityPolicy: { directives: Record<string, string[]> };
  crossOriginResourcePolicy: { policy: 'same-origin' };
};
const helmet = createRequire(import.meta.url)('helmet') as (options: HelmetOptions) => express.RequestHandler;
const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
const PgSession = connectPgSimple(session);
const app = express();
const dirname = path.dirname(fileURLToPath(import.meta.url));
const publicRoot = path.resolve(dirname, '../public');

app.disable('x-powered-by');
if (config.TRUST_PROXY_HOPS > 0) app.set('trust proxy', config.TRUST_PROXY_HOPS);
app.use((req, res, next) => {
  const startedAt = Date.now();
  res.on('finish', () => logger.info({ method: req.method, path: req.path, status: res.statusCode, durationMs: Date.now() - startedAt }, 'request'));
  next();
});
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], baseUri: ["'self'"], connectSrc: ["'self'"], fontSrc: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"], imgSrc: ["'self'", 'data:'], objectSrc: ["'none'"], scriptSrc: ["'self'"], styleSrc: ["'self'"] } },
  crossOriginResourcePolicy: { policy: 'same-origin' },
}));
app.use(cors({ origin: (origin, callback) => callback(null, !origin || origin === config.ALLOWED_ORIGIN), credentials: true, methods: ['GET', 'POST', 'PATCH', 'OPTIONS'], allowedHeaders: ['Content-Type', 'X-CSRF-Token'] }));
app.use(express.json({ limit: '256kb', type: 'application/json' }));
app.use(session({
  name: 'masar.sid',
  secret: config.SESSION_SECRET,
  store: new PgSession({ pool, tableName: 'user_sessions', createTableIfMissing: false, pruneSessionInterval: 15 * 60 }),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, secure: config.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60 * 1000 },
}));
app.use('/api', requireCsrf);

const redisStore = (prefix: string) => new RedisStore({ prefix, sendCommand: (...args: string[]) => redis.call(args[0]!, ...args.slice(1)) as Promise<RedisReply> });
const apiLimit = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false, store: redisStore('masar:api:'), message: { error: 'rate_limit_exceeded' } });
const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false, store: redisStore('masar:login:'), message: { error: 'login_rate_limit_exceeded' } });

app.get('/api/health', async (_req, res) => {
  try {
    await Promise.all([pool.query('SELECT 1'), redis.ping()]);
    res.json({ status: 'ok' });
  } catch {
    res.status(503).json({ status: 'unavailable' });
  }
});
app.use('/api', apiLimit);
app.use('/api/auth/login', loginLimit);
app.use('/api/auth', authRouter);
app.use('/api/jobs', jobsRouter);
app.use('/api/profile', profileRouter);
app.use('/api/admin', adminRouter);

app.use(express.static(publicRoot, { index: 'index.html', dotfiles: 'deny', fallthrough: true, maxAge: config.NODE_ENV === 'production' ? '1h' : 0 }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
app.use((error: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const err = error instanceof Error ? error : new Error('Unknown error');
  logger.error({ errorName: err.name, errorMessage: err.message, path: req.path, method: req.method }, 'request failed');
  if (res.headersSent) return;
  if (err.name === 'MulterError') return res.status(400).json({ error: 'upload_rejected' });
  res.status(500).json({ error: 'internal_server_error' });
});

const server = app.listen(config.PORT, () => logger.info({ port: config.PORT }, 'Masar API listening'));
const shutdown = async (signal: string) => {
  logger.info({ signal }, 'shutting down');
  server.close(async () => {
    await Promise.allSettled([pool.end(), redis.quit()]);
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));


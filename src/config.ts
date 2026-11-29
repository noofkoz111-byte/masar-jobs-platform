import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().url(),
  SESSION_SECRET: z.string().min(32),
  ALLOWED_ORIGIN: z.string().url().default('http://localhost:3000'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  ADMIN_EMAIL: z.preprocess((value) => value === '' ? undefined : value, z.string().email().optional()),
  ADMIN_PASSWORD: z.preprocess((value) => value === '' ? undefined : value, z.string().min(14).optional()),
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).max(10 * 1024 * 1024).default(5 * 1024 * 1024),
  CLAMAV_HOST: z.string().default('localhost'),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  JSEARCH_RAPIDAPI_KEY: z.preprocess((value) => value === '' ? undefined : value, z.string().min(1).optional()),
});

export const config = envSchema.parse(process.env);
if (config.NODE_ENV === 'production' && config.SESSION_SECRET.includes('replace-with')) {
  throw new Error('SESSION_SECRET must be replaced before production startup.');
}
if (config.NODE_ENV === 'production' && new URL(config.REDIS_URL).protocol !== 'rediss:') {
  throw new Error('REDIS_URL must use rediss:// in production.');
}

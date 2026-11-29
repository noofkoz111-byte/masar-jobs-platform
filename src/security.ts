import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { pool } from './db.js';
import { config } from './config.js';
import type { UserRole } from './types.js';

function deriveKey(password: string, salt: Buffer, keyLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keyLength, { N: 32_768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await deriveKey(password, salt, 64);
  return `scrypt$32768$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, n, r, p, saltText, hashText] = stored.split('$');
  if (algorithm !== 'scrypt' || n !== '32768' || r !== '8' || p !== '1' || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, 'base64url');
  const actual = await deriveKey(password, Buffer.from(saltText, 'base64url'), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.user) {
    res.status(401).json({ error: 'authentication_required' });
    return;
  }
  req.user = req.session.user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    next();
  };
}

export function requireCsrf(req: Request, res: Response, next: NextFunction): void {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    next();
    return;
  }
  const origin = req.get('origin');
  const token = req.get('x-csrf-token');
  if (origin !== config.ALLOWED_ORIGIN || !token || !req.session.csrfToken || token.length !== req.session.csrfToken.length || !timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrfToken))) {
    res.status(403).json({ error: 'csrf_validation_failed' });
    return;
  }
  next();
}

export async function audit(actorUserId: string | null, action: string, entityType?: string, entityId?: string, metadata: Record<string, unknown> = {}): Promise<void> {
  await pool.query(
    'INSERT INTO audit_events (actor_user_id, action, entity_type, entity_id, metadata) VALUES ($1, $2, $3, $4, $5)',
    [actorUserId, action, entityType ?? null, entityId ?? null, JSON.stringify(metadata)],
  );
}

export function id(): string {
  return randomUUID();
}

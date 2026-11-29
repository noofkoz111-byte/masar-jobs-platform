import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { audit, hashPassword, requireAuth, verifyPassword } from '../security.js';
import { id } from '../security.js';

export const authRouter = Router();

const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128).regex(/[A-Z]/, 'uppercase').regex(/[a-z]/, 'lowercase').regex(/[0-9]/, 'number'),
  role: z.enum(['candidate', 'employer']).default('candidate'),
  organizationName: z.string().trim().min(2).max(180).optional(),
});
const loginSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(128) });

authRouter.get('/csrf', (req, res) => {
  req.session.csrfToken ??= randomBytes(32).toString('base64url');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ csrfToken: req.session.csrfToken });
});

authRouter.post('/register', async (req, res, next) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input', details: parsed.error.flatten().fieldErrors });
  const data = parsed.data;
  if (data.role === 'employer' && !data.organizationName) return res.status(400).json({ error: 'organization_name_required' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = id();
    const passwordHash = await hashPassword(data.password);
    const created = await client.query(
      'INSERT INTO users (id, full_name, email, password_hash, role) VALUES ($1, $2, lower($3), $4, $5) ON CONFLICT DO NOTHING RETURNING id, role',
      [userId, data.fullName, data.email, passwordHash, data.role],
    );
    if (!created.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'email_unavailable' });
    }
    if (data.role === 'candidate') {
      await client.query('INSERT INTO candidate_profiles (user_id) VALUES ($1)', [userId]);
    } else {
      await client.query('INSERT INTO organizations (id, owner_user_id, name) VALUES ($1, $2, $3)', [id(), userId, data.organizationName]);
    }
    await client.query('COMMIT');
    await audit(userId, 'account.registered', 'user', userId, { role: data.role }).catch(() => undefined);
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = { id: userId, role: data.role };
      req.session.csrfToken = randomBytes(32).toString('base64url');
      req.session.save((saveError) => saveError ? next(saveError) : res.status(201).json({ user: { id: userId, fullName: data.fullName, role: data.role } }));
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally {
    client.release();
  }
});

authRouter.post('/login', async (req, res, next) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input' });
  try {
    const result = await pool.query('SELECT id, full_name, email, password_hash, role FROM users WHERE lower(email) = lower($1) AND disabled_at IS NULL', [parsed.data.email]);
    const user = result.rows[0] as { id: string; full_name: string; email: string; password_hash: string; role: 'candidate' | 'employer' | 'admin' } | undefined;
    if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) {
      await audit(null, 'auth.login_failed');
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.user = { id: user.id, role: user.role };
      req.session.csrfToken = randomBytes(32).toString('base64url');
      req.session.save(async (saveError) => {
        if (saveError) return next(saveError);
        await audit(user.id, 'auth.login_succeeded').catch(() => undefined);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ user: { id: user.id, fullName: user.full_name, role: user.role }, csrfToken: req.session.csrfToken });
      });
    });
  } catch (error) { next(error); }
});

authRouter.post('/logout', requireAuth, (req, res, next) => {
  const userId = req.user!.id;
  req.session.destroy(async (error) => {
    if (error) return next(error);
    res.clearCookie('masar.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/' });
    await audit(userId, 'auth.logout').catch(() => undefined);
    res.status(204).end();
  });
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query('SELECT id, full_name, email, role, created_at FROM users WHERE id = $1 AND disabled_at IS NULL', [req.user!.id]);
    if (!result.rowCount) return res.status(401).json({ error: 'authentication_required' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ user: result.rows[0] });
  } catch (error) { next(error); }
});

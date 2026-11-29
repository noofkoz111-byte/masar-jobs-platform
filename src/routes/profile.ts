import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { fileTypeFromBuffer } from 'file-type';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { scanBuffer } from '../clamav.js';
import { audit, requireAuth, requireRole } from '../security.js';

export const profileRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.UPLOAD_MAX_BYTES, files: 1, fields: 0 } });
const privateRoot = path.resolve(process.env.PRIVATE_FILES_DIR ?? 'var/private-files');

profileRouter.get('/me/profile', requireAuth, requireRole('candidate'), async (req, res, next) => {
  try {
    const result = await pool.query('SELECT u.full_name,u.email,p.city,p.education,p.experience_years,p.resume_scan_status FROM users u JOIN candidate_profiles p ON p.user_id=u.id WHERE u.id=$1', [req.user!.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'profile_not_found' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ profile: result.rows[0] });
  } catch (error) { next(error); }
});

profileRouter.patch('/me/profile', requireAuth, requireRole('candidate'), async (req, res, next) => {
  const parsed = z.object({ city: z.string().trim().max(80).optional(), education: z.enum(['secondary', 'diploma', 'bachelor', 'master']).nullable().optional(), experienceYears: z.number().int().min(0).max(60).nullable().optional() }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input', details: parsed.error.flatten().fieldErrors });
  try {
    const d = parsed.data;
    await pool.query('UPDATE candidate_profiles SET city=CASE WHEN $2 THEN $3 ELSE city END, education=CASE WHEN $4 THEN $5 ELSE education END, experience_years=CASE WHEN $6 THEN $7 ELSE experience_years END, updated_at=now() WHERE user_id=$1', [req.user!.id, Object.hasOwn(d, 'city'), d.city ?? null, Object.hasOwn(d, 'education'), d.education ?? null, Object.hasOwn(d, 'experienceYears'), d.experienceYears ?? null]);
    await audit(req.user!.id, 'candidate.profile_updated', 'user', req.user!.id);
    res.status(204).end();
  } catch (error) { next(error); }
});

profileRouter.post('/me/resume', requireAuth, requireRole('candidate'), upload.single('resume'), async (req, res, next) => {
  if (!req.file) return res.status(400).json({ error: 'resume_required' });
  try {
    const kind = await fileTypeFromBuffer(req.file.buffer);
    if (kind?.mime !== 'application/pdf') return res.status(415).json({ error: 'pdf_only' });
    await scanBuffer(req.file.buffer); // Fail closed if the scanner is unavailable.
    await mkdir(privateRoot, { recursive: true, mode: 0o700 });
    const objectKey = `${randomUUID()}.pdf`;
    const target = path.join(privateRoot, objectKey);
    await writeFile(target, req.file.buffer, { flag: 'wx', mode: 0o600 });
    const old = await pool.query('SELECT resume_object_key FROM candidate_profiles WHERE user_id=$1', [req.user!.id]);
    await pool.query("UPDATE candidate_profiles SET resume_object_key=$2,resume_scan_status='clean',updated_at=now() WHERE user_id=$1", [req.user!.id, objectKey]);
    const oldKey = old.rows[0]?.resume_object_key as string | undefined;
    if (oldKey && /^[0-9a-f-]{36}\.pdf$/i.test(oldKey)) await unlink(path.join(privateRoot, oldKey)).catch(() => undefined);
    await audit(req.user!.id, 'candidate.resume_uploaded', 'user', req.user!.id);
    res.status(201).json({ status: 'clean' });
  } catch (error) {
    if (error instanceof Error && error.message === 'Malware detected.') return res.status(422).json({ error: 'file_rejected' });
    if (error instanceof Error && /scanner|timed out|response/.test(error.message)) return res.status(503).json({ error: 'file_scanner_unavailable' });
    next(error);
  }
});

profileRouter.get('/applications/:applicationId/resume', requireAuth, async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.applicationId).success) return res.status(404).json({ error: 'resume_not_found' });
  try {
    const result = await pool.query(
      `SELECT p.resume_object_key,p.resume_scan_status,u.id AS candidate_id
       FROM applications a JOIN candidate_profiles p ON p.user_id=a.candidate_user_id
       JOIN users u ON u.id=a.candidate_user_id JOIN jobs j ON j.id=a.job_id
       JOIN organizations o ON o.id=j.organization_id
       WHERE a.id=$1 AND (u.id=$2 OR o.owner_user_id=$2 OR $3='admin')`,
      [req.params.applicationId, req.user!.id, req.user!.role],
    );
    const row = result.rows[0] as { resume_object_key: string | null; resume_scan_status: string | null } | undefined;
    if (!row || !row.resume_object_key || row.resume_scan_status !== 'clean') return res.status(404).json({ error: 'resume_not_found' });
    if (!/^[0-9a-f-]{36}\.pdf$/i.test(row.resume_object_key)) return res.status(404).json({ error: 'resume_not_found' });
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('application/pdf').attachment('resume.pdf').sendFile(path.join(privateRoot, row.resume_object_key));
  } catch (error) { next(error); }
});

import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { audit, requireAuth, requireRole } from '../security.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('admin'));

adminRouter.get('/organizations', async (_req, res, next) => {
  try {
    const result = await pool.query('SELECT o.id,o.name,o.status,o.created_at,u.full_name AS owner_name,u.email AS owner_email FROM organizations o JOIN users u ON u.id=o.owner_user_id ORDER BY o.created_at DESC LIMIT 200');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: result.rows });
  } catch (error) { next(error); }
});

adminRouter.patch('/organizations/:organizationId', async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.organizationId).success) return res.status(404).json({ error: 'organization_not_found' });
  const parsed = z.object({ status: z.enum(['approved', 'rejected', 'suspended']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input' });
  try {
    const result = await pool.query('UPDATE organizations SET status=$2,reviewed_at=now(),reviewed_by=$3 WHERE id=$1 RETURNING id,name,status', [req.params.organizationId, parsed.data.status, req.user!.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'organization_not_found' });
    await audit(req.user!.id, 'organization.reviewed', 'organization', req.params.organizationId, { status: parsed.data.status }).catch(() => undefined);
    res.json({ organization: result.rows[0] });
  } catch (error) { next(error); }
});

adminRouter.patch('/jobs/:jobId', async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.jobId).success) return res.status(404).json({ error: 'job_not_found' });
  const parsed = z.object({ status: z.enum(['published', 'closed', 'rejected']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input' });
  try {
    const result = await pool.query('UPDATE jobs SET status=$2, published_at=CASE WHEN $2=\'published\' THEN COALESCE(published_at,now()) ELSE published_at END,updated_at=now() WHERE id=$1 RETURNING id,status', [req.params.jobId, parsed.data.status]);
    if (!result.rowCount) return res.status(404).json({ error: 'job_not_found' });
    await audit(req.user!.id, 'job.moderated', 'job', req.params.jobId, { status: parsed.data.status }).catch(() => undefined);
    res.json({ job: result.rows[0] });
  } catch (error) { next(error); }
});

Warning: fsu was declared with const; use let for reassignable variables.
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { config } from '../config.js';
import { audit, requireAuth, requireRole } from '../security.js';
import { id } from '../security.js';

export const jobsRouter = Router();

const roleToLabel: Record<string, string> = { technology: 'تقنية', management: 'إدارة', finance: 'مالية', marketing: 'تسويق', health: 'صحة', engineering: 'هندسة', other: 'أخرى' };
const rankToLabel: Record<string, string> = { entry: 'مبتدئ', mid: 'متوسط', senior: 'خبير', manager: 'إداري' };
const expToLabel: Record<string, string> = { none: 'بدون خبرة', '1-3': '1–3 سنوات', '4-7': '4–7 سنوات', '8+': '8+ سنوات' };
const educationToLabel: Record<string, string> = { secondary: 'ثانوي', diploma: 'دبلوم', bachelor: 'بكالوريوس', master: 'ماجستير' };
const genderToLabel: Record<string, string> = { all: 'للجميع', men: 'رجال', women: 'نساء' };

jobsRouter.get('/', async (req, res, next) => {
  try {
    const querySchema = z.object({ city: z.string().trim().max(80).optional(), education: z.enum(['secondary', 'diploma', 'bachelor', 'master']).optional(), role: z.enum(['technology', 'management', 'finance', 'marketing', 'health', 'engineering', 'other']).optional(), employmentType: z.enum(['permanent', 'seasonal']).optional(), q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(1000).default(1), limit: z.coerce.number().int().min(1).max(50).default(20) });
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'invalid_query' });
    const { city, education, role, employmentType, q, page, limit } = parsed.data;
    const values: unknown[] = [];
    const clauses = ["j.status = 'published'", "o.status = 'approved'"];
    const add = (clause: string, value: unknown) => { values.push(value); clauses.push(clause.replace('?', `$${values.length}`)); };
    if (city) add('j.city = ?', city);
    if (education) add('j.education = ?', education);
    if (role) add('j.role = ?', role);
    if (employmentType) add('j.employment_type = ?', employmentType);
    if (q) add('(j.title ILIKE ? OR j.description ILIKE ? OR o.name ILIKE ?)', `%${q}%`); // expanded below for the three bound values
    if (q) {
      const qIndex = values.length;
      values.push(`%${q}%`, `%${q}%`);
      clauses[clauses.length - 1] = `(j.title ILIKE $${qIndex} OR j.description ILIKE $${qIndex + 1} OR o.name ILIKE $${qIndex + 2})`;
    }
    const offset = (page - 1) * limit;
    values.push(limit, offset);
    const sql = `SELECT j.id, j.title, o.name AS company, j.city, j.role, j.rank, j.experience_level, j.employment_type, j.gender_requirement, j.education, j.salary_monthly, j.vacancies, j.published_at, j.description FROM jobs j JOIN organizations o ON o.id=j.organization_id WHERE ${clauses.join(' AND ')} ORDER BY j.published_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`;
    const result = await pool.query(sql, values);
    const items = result.rows.map((j) => ({
      id: j.id, title: j.title, company: j.company, city: j.city,
      role: roleToLabel[j.role] ?? 'أخرى', rank: rankToLabel[j.rank] ?? j.rank,
      exp: expToLabel[j.experience_level] ?? j.experience_level,
      nature: j.employment_type === 'seasonal' ? 'موسمية' : 'دائمة',
      gender: genderToLabel[j.gender_requirement] ?? 'للجميع',
      degree: educationToLabel[j.education] ?? j.education,
      salary: j.salary_monthly, vacancies: j.vacancies,
      age: Math.max(0, Math.floor((Date.now() - new Date(j.published_at).getTime()) / 86_400_000)),
      tag: 'فرصة موثوقة', description: j.description,
    }));
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=60');
    res.json({ items, page, limit, hasMore: items.length === limit });
  } catch (error) { next(error); }
});

// Public JSearch proxy: keep the RapidAPI key on the server, never in browser code.
jobsRouter.get('/external-search', async (req, res) => {
  const parsed = z.object({
    q: z.string().trim().max(100).optional(),
    location: z.string().trim().max(80).optional(),
  }).safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_query' });
  if (!config.JSEARCH_RAPIDAPI_KEY) return res.status(503).json({ error: 'external_jobs_unavailable' });

  const searchTerms = [parsed.data.q || 'jobs', parsed.data.location, 'Saudi Arabia'].filter(Boolean).join(' ');
  const url = new URL('https://jsearch.p.rapidapi.com/search');
  url.searchParams.set('query', searchTerms || 'jobs in Saudi Arabia');
  url.searchParams.set('country', 'sa');
  url.searchParams.set('num_pages', '1');

  try {
    const response = await fetch(url, {
      headers: {
        'X-RapidAPI-Key': config.JSEARCH_RAPIDAPI_KEY,
        'X-RapidAPI-Host': 'jsearch.p.rapidapi.com',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return res.status(response.status === 429 ? 429 : 502).json({ error: response.status === 429 ? 'external_jobs_rate_limited' : 'external_jobs_failed' });
    }
    const payload: unknown = await response.json();
    const rows = z.object({ data: z.array(z.record(z.string(), z.unknown())).optional() }).safeParse(payload);
    if (!rows.success) return res.status(502).json({ error: 'external_jobs_failed' });

    const cityNames: Record<string, string> = { riyadh: 'الرياض', jeddah: 'جدة', dammam: 'الدمام', mecca: 'مكة المكرمة', medina: 'المدينة المنورة', abha: 'أبها' };
    const items = (rows.data.data ?? []).slice(0, 20).map((job) => ({
      id: String(job.job_id ?? ''),
      external: true,
      title: String(job.job_title ?? 'وظيفة'),
      company: String(job.employer_name ?? 'جهة توظيف'),
      city: cityNames[String(job.job_city ?? '').toLowerCase()] ?? String(job.job_city ?? 'السعودية'),
      role: 'أخرى', rank: 'متوسط', exp: 'غير محدد', nature: String(job.job_employment_type ?? 'دوام كامل'),
      gender: 'للجميع', degree: 'غير محدد', salary: null, vacancies: 1,
      age: job.job_posted_at_datetime_utc ? Math.max(0, Math.floor((Date.now() - Date.parse(String(job.job_posted_at_datetime_utc))) / 86_400_000)) : 0,
      tag: 'من مصدر خارجي',
      applyUrl: typeof job.job_apply_link === 'string' ? job.job_apply_link : '',
      logo: '◈',
    }));
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return res.json({ items });
  } catch {
    return res.status(502).json({ error: 'external_jobs_failed' });
  }
});

jobsRouter.get('/:jobId', async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.jobId).success) return res.status(404).json({ error: 'job_not_found' });
  try {
    const result = await pool.query("SELECT j.id,j.title,j.description,j.city,j.role,j.rank,j.experience_level,j.employment_type,j.gender_requirement,j.education,j.salary_monthly,j.vacancies,j.published_at,o.name AS company FROM jobs j JOIN organizations o ON o.id=j.organization_id WHERE j.id=$1 AND j.status='published' AND o.status='approved'", [req.params.jobId]);
    if (!result.rowCount) return res.status(404).json({ error: 'job_not_found' });
    res.json({ job: result.rows[0] });
  } catch (error) { next(error); }
});

const createJobSchema = z.object({
  title: z.string().trim().min(3).max(160), description: z.string().trim().min(40).max(12_000), city: z.string().trim().min(2).max(80),
  role: z.enum(['technology', 'management', 'finance', 'marketing', 'health', 'engineering', 'other']), rank: z.enum(['entry', 'mid', 'senior', 'manager']),
  experienceLevel: z.enum(['none', '1-3', '4-7', '8+']), education: z.enum(['secondary', 'diploma', 'bachelor', 'master']),
  employmentType: z.enum(['permanent', 'seasonal']), genderRequirement: z.enum(['all', 'men', 'women']).default('all'),
  salaryMonthly: z.number().int().min(0).max(1_000_000).optional(), vacancies: z.number().int().min(1).max(10_000).default(1),
});

jobsRouter.post('/', requireAuth, requireRole('employer'), async (req, res, next) => {
  const parsed = createJobSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input', details: parsed.error.flatten().fieldErrors });
  try {
    const org = await pool.query("SELECT id FROM organizations WHERE owner_user_id=$1 AND status='approved'", [req.user!.id]);
    if (!org.rowCount) return res.status(403).json({ error: 'organization_not_approved' });
    const jobId = id();
    const d = parsed.data;
    await pool.query("INSERT INTO jobs (id,organization_id,title,description,city,role,rank,experience_level,education,employment_type,gender_requirement,salary_monthly,vacancies,status,published_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',now())", [jobId, org.rows[0].id, d.title, d.description, d.city, d.role, d.rank, d.experienceLevel, d.education, d.employmentType, d.genderRequirement, d.salaryMonthly ?? null, d.vacancies]);
    await audit(req.user!.id, 'job.published', 'job', jobId).catch(() => undefined);
    res.status(201).json({ id: jobId, status: 'published' });
  } catch (error) { next(error); }
});

jobsRouter.post('/:jobId/applications', requireAuth, requireRole('candidate'), async (req, res, next) => {
  if (!z.string().uuid().safeParse(req.params.jobId).success) return res.status(404).json({ error: 'job_not_found' });
  const parsed = z.object({ coverNote: z.string().trim().max(2000).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const job = await client.query("SELECT id FROM jobs WHERE id=$1 AND status='published'", [req.params.jobId]);
    if (!job.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'job_not_found' }); }
    const applicationId = id();
    const applied = await client.query('INSERT INTO applications (id,job_id,candidate_user_id,cover_note) VALUES ($1,$2,$3,$4) ON CONFLICT (job_id,candidate_user_id) DO NOTHING RETURNING id', [applicationId, req.params.jobId, req.user!.id, parsed.data.coverNote ?? null]);
    if (!applied.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'already_applied' }); }
    await client.query('COMMIT');
    await audit(req.user!.id, 'application.submitted', 'application', applicationId, { jobId: req.params.jobId }).catch(() => undefined);
    res.status(201).json({ id: applicationId, status: 'submitted' });
  } catch (error) { await client.query('ROLLBACK').catch(() => undefined); next(error); }
  finally { client.release(); }
});

jobsRouter.get('/me/applications', requireAuth, requireRole('candidate'), async (req, res, next) => {
  try {
    const result = await pool.query('SELECT a.id,a.status,a.created_at,j.id AS job_id,j.title,j.city,o.name AS company FROM applications a JOIN jobs j ON j.id=a.job_id JOIN organizations o ON o.id=j.organization_id WHERE a.candidate_user_id=$1 ORDER BY a.created_at DESC LIMIT 100', [req.user!.id]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: result.rows });
  } catch (error) { next(error); }
});

jobsRouter.get('/employer/applications', requireAuth, requireRole('employer'), async (req, res, next) => {
  try {
    const result = await pool.query('SELECT a.id,a.status,a.created_at,j.id AS job_id,j.title,u.id AS candidate_id,u.full_name,p.city,p.education,p.experience_years FROM applications a JOIN jobs j ON j.id=a.job_id JOIN organizations o ON o.id=j.organization_id JOIN users u ON u.id=a.candidate_user_id JOIN candidate_profiles p ON p.user_id=u.id WHERE o.owner_user_id=$1 ORDER BY a.created_at DESC LIMIT 200', [req.user!.id]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ items: result.rows });
  } catch (error) { next(error); }
});

jobsRouter.patch('/employer/applications/:applicationId', requireAuth, requireRole('employer'), async (req, res, next) => {
  const applicationId = z.string().uuid().safeParse(req.params.applicationId);
  if (!applicationId.success) return res.status(404).json({ error: 'application_not_found' });
  const parsed = z.object({ status: z.enum(['under_review', 'shortlisted', 'rejected']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'invalid_input' });
  try {
    const result = await pool.query(
      `UPDATE applications a SET status=$3,updated_at=now()
       FROM jobs j JOIN organizations o ON o.id=j.organization_id
       WHERE a.id=$1 AND a.job_id=j.id AND o.owner_user_id=$2
       RETURNING a.id,a.status`,
      [applicationId.data, req.user!.id, parsed.data.status],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'application_not_found' });
    await audit(req.user!.id, 'application.status_changed', 'application', applicationId.data, { status: parsed.data.status });
    res.json({ application: result.rows[0] });
  } catch (error) { next(error); }
});

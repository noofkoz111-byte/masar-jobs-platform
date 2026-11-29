Warning: fsu was declared with const; use let for reassignable variables.
import type { IncomingMessage, ServerResponse } from 'node:http';

type VercelRequest = IncomingMessage & { method?: string; url?: string };

function send(res: ServerResponse, status: number, body: Record<string, unknown>) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'method_not_allowed' });
  }

  const key = process.env.JSEARCH_RAPIDAPI_KEY;
  if (!key) return send(res, 503, { error: 'external_jobs_unavailable' });

  const url = new URL(req.url ?? '/', `https://${req.headers.host ?? 'localhost'}`);
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const location = (url.searchParams.get('location') ?? 'السعودية').trim().slice(0, 80);
  const apiUrl = new URL('https://jsearch.p.rapidapi.com/search');
  apiUrl.searchParams.set('query', [q || 'jobs', location, 'Saudi Arabia'].filter(Boolean).join(' '));
  apiUrl.searchParams.set('country', 'sa');
  apiUrl.searchParams.set('num_pages', '1');

  try {
    const response = await fetch(apiUrl, {
      headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return send(res, response.status === 429 ? 429 : 502, {
        error: response.status === 429 ? 'external_jobs_rate_limited' : 'external_jobs_failed',
      });
    }

    const payload = await response.json() as { data?: Record<string, unknown>[] };
    const cityNames: Record<string, string> = { riyadh: 'الرياض', jeddah: 'جدة', dammam: 'الدمام', mecca: 'مكة المكرمة', medina: 'المدينة المنورة', abha: 'أبها' };
    const items = (Array.isArray(payload.data) ? payload.data : []).slice(0, 20).map((job) => ({
      id: String(job.job_id ?? ''),
      external: true,
      title: String(job.job_title ?? 'وظيفة'),
      company: String(job.employer_name ?? 'جهة توظيف'),
      city: cityNames[String(job.job_city ?? '').toLowerCase()] ?? String(job.job_city ?? 'السعودية'),
      role: 'أخرى',
      rank: 'متوسط',
      exp: 'غير محدد',
      nature: String(job.job_employment_type ?? 'دوام كامل'),
      gender: 'للجميع',
      degree: 'غير محدد',
      salary: null,
      vacancies: 1,
      age: job.job_posted_at_datetime_utc ? Math.max(0, Math.floor((Date.now() - Date.parse(String(job.job_posted_at_datetime_utc))) / 86_400_000)) : 0,
      tag: 'من مصدر خارجي',
      applyUrl: typeof job.job_apply_link === 'string' ? job.job_apply_link : '',
      logo: '◈',
    }));
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return send(res, 200, { items });
  } catch {
    return send(res, 502, { error: 'external_jobs_failed' });
  }
}

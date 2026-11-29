import { randomUUID } from 'node:crypto';
import { pool } from '../db.js';
import { hashPassword } from '../security.js';

const demoJobs = [
  { title: 'أخصائي تسويق رقمي', city: 'الرياض', role: 'marketing', rank: 'mid', experience: '1-3', education: 'bachelor', type: 'permanent', gender: 'all', salary: 11000, vacancies: 2, company: 'شركة نواة للتقنية' },
  { title: 'مهندس برمجيات', city: 'جدة', role: 'technology', rank: 'mid', experience: '4-7', education: 'bachelor', type: 'permanent', gender: 'all', salary: 18000, vacancies: 1, company: 'حلول سحابة' },
  { title: 'محاسب مالي', city: 'الدمام', role: 'finance', rank: 'entry', experience: 'none', education: 'bachelor', type: 'permanent', gender: 'all', salary: 8500, vacancies: 3, company: 'مجموعة أفق' },
  { title: 'مدير مشاريع', city: 'الرياض', role: 'engineering', rank: 'manager', experience: '8+', education: 'master', type: 'permanent', gender: 'all', salary: 24000, vacancies: 1, company: 'عمران للمقاولات' },
  { title: 'ممرض / ممرضة', city: 'مكة المكرمة', role: 'health', rank: 'entry', experience: '1-3', education: 'diploma', type: 'permanent', gender: 'all', salary: 9000, vacancies: 5, company: 'مستشفى الحياة' },
  { title: 'منسق فعاليات موسمية', city: 'المدينة المنورة', role: 'management', rank: 'entry', experience: 'none', education: 'secondary', type: 'seasonal', gender: 'all', salary: 6500, vacancies: 12, company: 'مواسم السعودية' },
];

const client = await pool.connect();
try {
  await client.query('BEGIN');
  for (const [index, item] of demoJobs.entries()) {
    const email = `demo-employer-${index}@example.invalid`;
    const passwordHash = await hashPassword(randomUUID() + randomUUID());
    const userId = randomUUID();
    await client.query("INSERT INTO users (id,full_name,email,password_hash,role,disabled_at) VALUES ($1,$2,$3,$4,'employer',now()) ON CONFLICT DO NOTHING", [userId, item.company, email, passwordHash]);
    const actual = await client.query('SELECT id FROM users WHERE email=$1', [email]);
    const ownerId = actual.rows[0].id as string;
    const orgId = randomUUID();
    await client.query("INSERT INTO organizations (id,owner_user_id,name,status) VALUES ($1,$2,$3,'approved') ON CONFLICT (owner_user_id) DO NOTHING", [orgId, ownerId, item.company]);
    const org = await client.query('SELECT id FROM organizations WHERE owner_user_id=$1', [ownerId]);
    await client.query("INSERT INTO jobs (id,organization_id,title,description,city,role,rank,experience_level,education,employment_type,gender_requirement,salary_monthly,vacancies,status,published_at) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'published',now() WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE organization_id=$2 AND title=$3)", [randomUUID(), org.rows[0].id, item.title, `${item.title} لدى ${item.company}. نبحث عن كفاءات مميزة للانضمام إلى فريقنا.`, item.city, item.role, item.rank, item.experience, item.education, item.type, item.gender, item.salary, item.vacancies]);
  }
  await client.query('COMMIT');
  console.info('Demo jobs seeded. Demo employer users are disabled and cannot sign in.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}

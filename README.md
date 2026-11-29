Warning: fsu was declared with const; use let for reassignable variables.
# منصة مسار للتوظيف

واجهة عربية مرتبطة بخادم TypeScript / Express 5 وقاعدة PostgreSQL. المشروع مبني على تدفق استكشاف الوظائف والتقديم وإدارة المنشآت الوارد في المخطط الأمني.

## التشغيل المحلي

1. ثبّتي Node.js 26 LTS و Docker Compose.
2. انسخي `.env.example` إلى `.env` وغيّري `SESSION_SECRET` وكلمات مرور الخدمات.
3. شغّلي `docker compose up -d` من مجلد المشروع.
4. شغّلي `npm install` ثم `npm run db:init` ثم `npm run dev`.
5. افتحي `http://localhost:3000`.
6. يمكن إضافة فرص توضيحية عبر `npm run db:seed`.

لإنشاء مدير أول، ضعي `ADMIN_EMAIL` و`ADMIN_PASSWORD` قويًا مؤقتًا في البيئة ثم شغّلي `npm run admin:create`. لا توجد عملية تسجيل مدير عامة.

## معاينة Vercel

يُنشَر مجلد `public/` على Vercel كواجهة معاينة ببيانات وظائف تجريبية. البحث والتصفية يعملان، بينما تسجيل الدخول والتقديم يحتاجان ربط خادم Node.js بقاعدة PostgreSQL وRedis وإضافة متغيرات البيئة من `.env.example` إلى بيئة التشغيل.

## واجهات API

- `GET /api/jobs` و`GET /api/jobs/:jobId`: الوظائف المنشورة فقط، مع بحث وفلاتر وتصفح صفحات.
- `GET /api/jobs/external-search?q=...&location=...`: بحث عن وظائف حقيقية عبر JSearch؛ عيّني `JSEARCH_RAPIDAPI_KEY` في بيئة الخادم. المفتاح لا يوضع في الواجهة أو المستودع.
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`.
- `GET/PATCH /api/profile/me/profile` و`POST /api/profile/me/resume`.
- `POST /api/jobs` للمنشآت المعتمدة، و`POST /api/jobs/:jobId/applications` للباحثين.
- `GET /api/jobs/me/applications` للباحث، و`GET /api/jobs/employer/applications` للمنشأة المالكة للشاغر.
- `GET /api/admin/organizations` و`PATCH /api/admin/organizations/:organizationId` و`PATCH /api/admin/jobs/:jobId` للمشرف.
- `GET /api/health` لفحص اتصال الخادم بقاعدة البيانات وRedis.

الطلبات التي تغيّر الحالة تحتاج جلسة صالحة و`Origin` مطابقًا و`X-CSRF-Token` صالحًا. تستخدم الواجهة تدفق التسجيل/الدخول وتقديم الطلب ونشر الوظائف.

## ضوابط الأمان في النموذج

- كلمات المرور مشتقة باستخدام `scrypt` مع ملح عشوائي، ولا تعاد في API.
- جلسات خادمية في PostgreSQL، ومعرّف جلسة جديد بعد الدخول، وملف ارتباط `HttpOnly`, `SameSite=Lax`, و`Secure` في الإنتاج.
- صلاحيات بحسب الدور وفحوص ملكية المنشأة على طلبات المرشحين، لمنع الوصول بين المنشآت.
- CSRF، أصل CORS محدد، Helmet/CSP، تحديد معدل موزع عبر Redis، والتحقق من المدخلات بـ Zod.
- استعلامات SQL مقيّدة بالمعاملات، وتسجيل تدقيق للعمليات دون كلمات مرور أو محتوى ملفات.
- السير الذاتية PDF فقط، تُفحص عبر ClamAV قبل حفظها في تخزين خاص خارج مجلد الويب؛ الوصول عبر تطبيق مصادق ومقيّد بالطلب الوظيفي.
- اتصالات PostgreSQL تتطلب TLS في وضع الإنتاج. الأسرار لا تحفظ في Git.

## قبل الإنتاج

هذا نموذج أولي قابل للتشغيل، وليس اعتمادًا أمنيًا نهائيًا. اربطي حسابات الإدارة بمزوّد هوية يفرض MFA، واستخدمي تخزين ملفات خاصًا مُدارًا مع فحص مضاد للبرمجيات الضارة، وTLS صحيحًا من الطرف إلى الطرف، ونسخًا احتياطية مجرّبة، وأسرارًا من مدير أسرار. راجعي متطلبات الخصوصية والاحتفاظ بالبيانات في السعودية قبل تخزين بيانات الباحثين الفعلية.

وظائف الديمو بيانات مصطنعة. لا تستخدموها على أنها شواغر حقيقية.

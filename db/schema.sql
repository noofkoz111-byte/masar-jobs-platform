BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY,
  full_name varchar(120) NOT NULL,
  email varchar(254) NOT NULL,
  password_hash text NOT NULL,
  role varchar(16) NOT NULL CHECK (role IN ('candidate', 'employer', 'admin')),
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  name varchar(180) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS organizations_status_created_idx ON organizations(status, created_at DESC);

CREATE TABLE IF NOT EXISTS candidate_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  city varchar(80),
  education varchar(32) CHECK (education IS NULL OR education IN ('secondary', 'diploma', 'bachelor', 'master')),
  experience_years smallint CHECK (experience_years IS NULL OR experience_years BETWEEN 0 AND 60),
  resume_object_key text,
  resume_scan_status varchar(16) CHECK (resume_scan_status IS NULL OR resume_scan_status IN ('pending', 'clean', 'rejected')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  title varchar(160) NOT NULL,
  description text NOT NULL,
  city varchar(80) NOT NULL,
  role varchar(48) NOT NULL CHECK (role IN ('technology', 'management', 'finance', 'marketing', 'health', 'engineering', 'other')),
  rank varchar(24) NOT NULL CHECK (rank IN ('entry', 'mid', 'senior', 'manager')),
  experience_level varchar(24) NOT NULL CHECK (experience_level IN ('none', '1-3', '4-7', '8+')),
  education varchar(32) NOT NULL CHECK (education IN ('secondary', 'diploma', 'bachelor', 'master')),
  employment_type varchar(16) NOT NULL CHECK (employment_type IN ('permanent', 'seasonal')),
  gender_requirement varchar(16) NOT NULL DEFAULT 'all' CHECK (gender_requirement IN ('all', 'men', 'women')),
  salary_monthly integer CHECK (salary_monthly IS NULL OR salary_monthly BETWEEN 0 AND 1000000),
  vacancies integer NOT NULL DEFAULT 1 CHECK (vacancies BETWEEN 1 AND 10000),
  status varchar(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed', 'rejected')),
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_public_search_idx ON jobs(status, published_at DESC) WHERE status = 'published';
CREATE INDEX IF NOT EXISTS jobs_org_status_idx ON jobs(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_city_idx ON jobs(city) WHERE status = 'published';

CREATE TABLE IF NOT EXISTS applications (
  id uuid PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  candidate_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status varchar(20) NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'under_review', 'shortlisted', 'rejected', 'withdrawn')),
  cover_note varchar(2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(job_id, candidate_user_id)
);
CREATE INDEX IF NOT EXISTS applications_candidate_idx ON applications(candidate_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS applications_job_idx ON applications(job_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action varchar(80) NOT NULL,
  entity_type varchar(40),
  entity_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events(created_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_actor_idx ON audit_events(actor_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS user_sessions (
  sid varchar NOT NULL PRIMARY KEY,
  sess json NOT NULL,
  expire timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS user_sessions_expire_idx ON user_sessions(expire);

COMMIT;

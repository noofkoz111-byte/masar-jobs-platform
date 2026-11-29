import { pool } from '../db.js';
import { config } from '../config.js';
import { hashPassword, id } from '../security.js';

try {
  if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD before running this command.');
  const passwordHash = await hashPassword(config.ADMIN_PASSWORD);
  const result = await pool.query(
    "INSERT INTO users (id,full_name,email,password_hash,role) VALUES ($1,'مسؤول المنصة',lower($2),$3,'admin') ON CONFLICT DO NOTHING RETURNING id",
    [id(), config.ADMIN_EMAIL, passwordHash],
  );
  if (!result.rowCount) throw new Error('That email already exists; no role was changed.');
  console.info('Admin account created. Configure MFA through the identity provider before production use.');
} finally {
  await pool.end();
}

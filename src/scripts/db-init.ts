import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../db.js';

try {
  const dirname = path.dirname(fileURLToPath(import.meta.url));
  const sql = await readFile(path.resolve(dirname, '../../db/schema.sql'), 'utf8');
  await pool.query(sql);
  console.info('Database schema is ready.');
} finally {
  await pool.end();
}

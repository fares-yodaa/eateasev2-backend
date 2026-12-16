// Creates all tables and loads the seed data: npm run db:init
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from '../src/db.js';

const sql = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../db/schema.sql'), 'utf8');
try {
  await pool.query(sql);
  const { rows } = await pool.query('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM products) AS products, (SELECT COUNT(*) FROM recipes) AS recipes');
  console.log('Database ready:', rows[0]);
} catch (err) {
  console.error('Database init failed:', err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}

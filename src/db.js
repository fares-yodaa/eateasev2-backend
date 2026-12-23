import pg from 'pg';
import { config } from './config.js';

// NUMERIC columns come back as strings by default; parse them as JS numbers (prices are small).
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));

const isLocal = /@localhost|@127\.0\.0\.1/.test(config.databaseUrl);
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: process.env.VERCEL === '1' ? 1 : 10,
  ssl: isLocal ? undefined : { rejectUnauthorized: false },
});

export const query = (text, params) => pool.query(text, params);

// Runs fn(client) inside BEGIN/COMMIT and rolls back on any error.
export async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function logActivity(actorId, action, details, client = pool) {
  await client.query('INSERT INTO activity_log (actor_id, action, details) VALUES ($1, $2, $3)', [actorId ?? null, action, details]);
}

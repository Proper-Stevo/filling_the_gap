import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';

// Brings any database up to date.
//   * Empty database: create everything from database/schema.sql.
//   * Then run each file in database/migrations/ that hasn't run yet,
//     in name order (002_..., 003_...). Each runs once, all-or-nothing.
const DATABASE_DIR = path.resolve(__dirname, '../../database');

export async function migrate(pool: Pool, log: (msg: string) => void = () => {}) {
  const client = await pool.connect();
  try {
    // Only one copy of the app may upgrade the database at a time.
    await client.query('SELECT pg_advisory_lock(727274)');

    const exists = await client.query(`SELECT to_regclass('public.memorials') AS t`);
    if (!exists.rows[0].t) {
      await client.query(fs.readFileSync(path.join(DATABASE_DIR, 'schema.sql'), 'utf8'));
      log('Created the tables from schema.sql');
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name        text PRIMARY KEY,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));

    const dir = path.join(DATABASE_DIR, 'migrations');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
    let ran = 0;
    for (const file of files) {
      if (done.has(file)) continue;
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
        log(`Applied ${file}`);
        ran++;
      } catch (err: any) {
        await client.query('ROLLBACK');
        throw new Error(`${file} failed: ${err.message}`);
      }
    }
    if (ran === 0) log('The database is up to date.');
  } finally {
    await client.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    client.release();
  }
}
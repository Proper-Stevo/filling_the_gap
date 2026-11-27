// Creates all the tables in an empty database.
// Run with:  npm run db:setup
import fs from 'fs';
import path from 'path';
import { pool } from '../src/db';

async function main() {
  const exists = await pool.query(`SELECT to_regclass('public.memorials') AS t`);
  if (exists.rows[0].t) {
    console.log('The database is already set up. Nothing to do.');
    return;
  }
  const schemaPath = path.resolve(__dirname, '../../database/schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('Database is set up.');
}

main()
  .catch((err) => {
    console.error('Setup failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
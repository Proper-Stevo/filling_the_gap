// Sets up a new database, or upgrades an existing one. Safe to run any time.
// Run with:  npm run db:setup
import { pool } from '../src/db';
import { migrate } from '../src/migrations';

migrate(pool, (msg) => console.log(msg))
  .then(() => console.log('Database is ready.'))
  .catch((err) => {
    console.error('Setup failed:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
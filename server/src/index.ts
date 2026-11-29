import { createApp } from './app';
import { scheduleCleanUp } from './cleanup';
import { config } from './config';
import { pool } from './db';
import { migrate } from './migrations';

async function start() {
  // Bring the database up to date first, so new features always have their tables.
  await migrate(pool, (msg) => console.log(msg));

  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`Filling in the Dash API running at http://localhost:${config.port}`);
  });
  scheduleCleanUp();

  // Close cleanly when stopped (Ctrl+C, or a host restarting the app).
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      server.close(() => pool.end().then(() => process.exit(0)));
    });
  }
}

start().catch((err) => {
  console.error('Could not start:', err.message);
  process.exit(1);
});
import { createApp } from './app';
import { config } from './config';
import { pool } from './db';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`Filling in the Dash API running at http://localhost:${config.port}`);
});

// Close cleanly when stopped (Ctrl+C, or a host restarting the app).
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}
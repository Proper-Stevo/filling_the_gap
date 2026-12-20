import { pool } from './db';
import { deleteObject } from './storage';

// Runs a few times a day while the server is up:
//   * permanently deletes things that sat in "recently removed" for 30 days
//     (and their photo/video files in storage)
//   * clears out old, read notifications
export async function cleanUp() {
  for (const table of ['life_chapters', 'timeline_events', 'memorial_facts', 'relationships']) {
    await pool.query(`DELETE FROM ${table} WHERE deleted_at < now() - interval '30 days'`);
  }

  const { rows: oldMedia } = await pool.query(
    `SELECT id, storage_key, thumbnail_key FROM media WHERE deleted_at < now() - interval '30 days' LIMIT 500`,
  );
  for (const m of oldMedia) {
    try {
      await deleteObject(m.storage_key);
      if (m.thumbnail_key) await deleteObject(m.thumbnail_key);
      await pool.query(`DELETE FROM media WHERE id = $1`, [m.id]);
    } catch (err) {
      console.error('Clean-up could not delete a stored file; will try again later', m.storage_key, err);
    }
  }

  await pool.query(`DELETE FROM notifications WHERE read_at < now() - interval '180 days'`);
  await pool.query(`DELETE FROM login_attempts WHERE created_at < now() - interval '1 day'`);
}

export function scheduleCleanUp() {
  const run = () => cleanUp().catch((err) => console.error('Clean-up failed', err));
  setTimeout(run, 10_000).unref();
  setInterval(run, 6 * 60 * 60 * 1000).unref(); // every 6 hours
}
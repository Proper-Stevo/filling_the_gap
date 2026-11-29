import { PoolClient } from 'pg';
import { pool } from './db';

type Db = Pick<PoolClient, 'query'>;

export interface Note {
  kind: string;      // short code, e.g. "item.removed"
  message: string;   // what the person reads
  link?: string;     // where clicking it goes
}

// Notify specific people (skipping whoever caused it).
export async function notifyUsers(db: Db, memorialId: string | null, userIds: string[], note: Note, except?: string) {
  const to = [...new Set(userIds)].filter((id) => id && id !== except);
  for (const userId of to) {
    await db.query(
      `INSERT INTO notifications (user_id, memorial_id, kind, message, link) VALUES ($1, $2, $3, $4, $5)`,
      [userId, memorialId, note.kind, note.message, note.link ?? null],
    );
  }
}

// Notify the owners of a memorial (and optionally its editors too).
export async function notifyFamily(
  db: Db,
  memorialId: string,
  note: Note,
  { except, includeEditors = false }: { except?: string; includeEditors?: boolean } = {},
) {
  const { rows } = await db.query(
    `SELECT user_id FROM memorial_members
      WHERE memorial_id = $1 AND (role = 'owner' OR $2::boolean)`,
    [memorialId, includeEditors],
  );
  await notifyUsers(db, memorialId, rows.map((r) => r.user_id), note, except);
}

// "Ana Barrios" for messages
export async function nameOf(db: Db | typeof pool, userId: string): Promise<string> {
  const { rows } = await db.query(`SELECT full_name FROM users WHERE id = $1`, [userId]);
  return rows[0]?.full_name ?? 'Someone';
}

export const manageLink = (memorialId: string, tab?: string) => `/family/m/${memorialId}${tab ? `?tab=${tab}` : ''}`;
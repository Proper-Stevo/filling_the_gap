import { Pool, PoolClient, QueryResultRow, types } from 'pg';
import { config } from './config';

// Keep calendar dates as plain "YYYY-MM-DD" text. Otherwise they get turned
// into JavaScript dates and can shift a day because of time zones.
types.setTypeParser(1082, (value) => value);
// Counts and file sizes come back as numbers instead of text.
types.setTypeParser(20, (value) => Number(value));
types.setTypeParser(1700, (value) => Number(value));

export const pool = new Pool({ connectionString: config.databaseUrl });

// Run one query and get the rows back.
export async function query<T extends QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

// Run one query and get the first row (or null).
export async function queryOne<T extends QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

// Run several queries as one all-or-nothing transaction.
export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Record who changed what. Works inside or outside a transaction.
export async function audit(
  db: { query: PoolClient['query'] } | typeof pool,
  entry: {
    memorialId?: string | null;
    userId?: string | null;
    action: string;
    targetType?: string;
    targetId?: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (memorial_id, user_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      entry.memorialId ?? null,
      entry.userId ?? null,
      entry.action,
      entry.targetType ?? null,
      entry.targetId ?? null,
      entry.details ?? {},
    ],
  );
}
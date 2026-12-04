import { PoolClient } from 'pg';
import { pool } from './db';
import { notifyUsers } from './notify';

type Db = Pick<PoolClient, 'query'> | typeof pool;

// The four kinds of support case, in plain words.
export const CASE_KINDS = {
  co_owner: 'Co-owner not responding or blocking',
  next_of_kin: 'Next of kin asking to manage',
  successor: 'Backup asking to take over',
  report: 'Report from a visitor',
} as const;
export type CaseKind = keyof typeof CASE_KINDS;

export const REPORT_REASONS = {
  false: 'Something on it is not true',
  hurtful: 'It is hurtful or disrespectful',
  privacy: 'It shares private information',
  spam: 'It is spam or not a real memorial',
  other: 'Something else',
} as const;

export const caseLink = (caseId: string) => `/admin/cases/${caseId}`;

// Write one line in the case's history.
export async function addCaseEvent(
  db: Db,
  caseId: string,
  userId: string | null,
  kind: 'opened' | 'note' | 'action' | 'file' | 'closed' | 'reopened',
  body: string,
) {
  await db.query(
    `INSERT INTO case_events (case_id, user_id, kind, body) VALUES ($1, $2, $3, $4)`,
    [caseId, userId, kind, body],
  );
}

// Let everyone on site support know (just the admin for now).
export async function notifyStaff(db: Db, memorialId: string, message: string, link: string, except?: string) {
  const { rows } = await db.query(`SELECT id FROM users WHERE site_role IS NOT NULL AND deleted_at IS NULL`);
  await notifyUsers(db, memorialId, rows.map((r: { id: string }) => r.id), { kind: 'case.opened', message, link }, except);
}
import crypto from 'crypto';
import { PoolClient } from 'pg';
import { config } from './config';
import { pool, queryOne } from './db';
import { sendEmail } from './mailer';
import { notifyUsers } from './notify';

type Db = Pick<PoolClient, 'query'> | typeof pool;

// ---------------------------------------------------------------------
//  Backup codes: 2 one-time codes like "k7m2-q9xd", for when the phone
//  with the authenticator app is lost. Only their hashes are stored.
// ---------------------------------------------------------------------
export const BACKUP_CODE_COUNT = 2;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i
const hashCode = (code: string) => crypto.createHash('sha256').update(code.toLowerCase().replace(/[^a-z0-9]/g, '')).digest('hex');
const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

export const looksLikeBackupCode = (typed: string) => /^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(typed.trim());

// Makes a fresh set (the old ones stop working) and returns them to show once.
export async function newBackupCodes(db: Db, userId: string): Promise<string[]> {
  const codes = Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const pick = () => Array.from(crypto.randomBytes(4), (b) => LETTERS[b % LETTERS.length]).join('');
    return `${pick()}-${pick()}`;
  });
  await db.query(`DELETE FROM backup_codes WHERE user_id = $1`, [userId]);
  for (const c of codes) {
    await db.query(`INSERT INTO backup_codes (user_id, code_hash) VALUES ($1, $2)`, [userId, hashCode(c)]);
  }
  return codes;
}

// Uses up one backup code. True if it was a good, unused one.
export async function useBackupCode(userId: string, typed: string): Promise<boolean> {
  const row = await queryOne(
    `UPDATE backup_codes SET used_at = now()
      WHERE id = (SELECT id FROM backup_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL LIMIT 1)
      RETURNING id`,
    [userId, hashCode(typed)],
  );
  return Boolean(row);
}

export async function backupCodesLeft(userId: string): Promise<number> {
  const r = await queryOne(`SELECT count(*)::int AS n FROM backup_codes WHERE user_id = $1 AND used_at IS NULL`, [userId]);
  return r!.n;
}

// Turns the code off: they set up a new one the next time they sign in.
// Also signs them out everywhere.
export async function turnOffCode(db: Db, userId: string) {
  await db.query(
    `UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
                      token_version = token_version + 1
      WHERE id = $1`,
    [userId],
  );
  await db.query(`DELETE FROM backup_codes WHERE user_id = $1`, [userId]);
}

// ---------------------------------------------------------------------
//  Email reset, for a lost phone AND lost backup codes.
//    1. They ask from the sign-in code screen (so the password was right).
//    2. We email a link to the account's email. It works for 1 hour.
//    3. Clicking it starts a 48-hour wait. Their co-owners are told, and
//       the owner gets a link to cancel it.
//    4. Signing in with a real code or backup code during the wait cancels it.
//    5. After 48 hours, the next sign-in turns the code off, and they set
//       up a new one.
// ---------------------------------------------------------------------
export const RESET_WAIT_HOURS = 48;

export async function startCodeReset(user: { id: string; email: string; full_name: string }) {
  const recent = await queryOne(
    `SELECT count(*)::int AS n FROM code_resets WHERE user_id = $1 AND requested_at > now() - interval '1 day'`,
    [user.id],
  );
  if (recent!.n >= 3) return; // quietly ignore a flood of requests
  const confirm = crypto.randomBytes(32).toString('base64url');
  const cancel = crypto.randomBytes(32).toString('base64url');
  await pool.query(
    `INSERT INTO code_resets (user_id, confirm_hash, cancel_hash) VALUES ($1, $2, $3)`,
    [user.id, hashToken(confirm), hashToken(cancel)],
  );
  await sendEmail(
    user.email,
    'Reset your sign-in code',
    `Hi ${user.full_name},\n\nSomeone asked to reset the 6-digit sign-in code on your Filling in the Dash account, ` +
      `because the phone and backup codes were lost.\n\nTo go ahead, open this link within the next hour:\n\n` +
      `${config.appUrl}/lost-code/confirm/${confirm}\n\n` +
      `For your safety, the reset happens ${RESET_WAIT_HOURS} hours after you open the link, and your co-owners are told.\n` +
      `If this wasn't you, ignore this email and change your password at ${config.appUrl}/forgot-password.\n\n` +
      `(Keep this email: if you change your mind later, you can stop the reset here: ${config.appUrl}/lost-code/cancel/${cancel})`,
  );
}

// The emailed link was clicked: start the 48-hour wait and tell the co-owners.
export async function confirmCodeReset(confirmToken: string): Promise<{ takesEffectAt: string } | null> {
  const row = await queryOne(
    `UPDATE code_resets SET confirmed_at = now(), takes_effect_at = now() + make_interval(hours => $2)
      WHERE confirm_hash = $1 AND confirmed_at IS NULL AND cancelled_at IS NULL
        AND requested_at > now() - interval '1 hour'
      RETURNING user_id, takes_effect_at`,
    [hashToken(confirmToken), RESET_WAIT_HOURS],
  );
  if (!row) return null;
  // Only one reset can be waiting at a time.
  await pool.query(
    `UPDATE code_resets SET cancelled_at = now()
      WHERE user_id = $1 AND confirm_hash <> $2 AND confirmed_at IS NOT NULL AND cancelled_at IS NULL AND done_at IS NULL`,
    [row.user_id, hashToken(confirmToken)],
  );
  const user = await queryOne(`SELECT full_name, email FROM users WHERE id = $1`, [row.user_id]);
  const when = new Date(row.takes_effect_at).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' });
  await sendEmail(
    user.email,
    'Your sign-in code will be reset',
    `Hi ${user.full_name},\n\nYour sign-in code will be turned off on ${when}. After that, sign in with your password ` +
      `and set up a new code on your phone. Your co-owners have been told.\n\n` +
      `If this wasn't you, stop it now: open the cancel link from the first email, or simply sign in with your code. ` +
      `Then change your password.`,
  );
  // Tell everyone who shares a memorial with them as an owner.
  const { rows: coOwners } = await pool.query(
    `SELECT DISTINCT u.id, u.email, u.full_name, m.id AS memorial_id, m.first_name, m.last_name
       FROM memorial_members mine
       JOIN memorial_members other ON other.memorial_id = mine.memorial_id AND other.role = 'owner' AND other.user_id <> mine.user_id
       JOIN users u ON u.id = other.user_id
       JOIN memorials m ON m.id = mine.memorial_id AND m.deleted_at IS NULL
      WHERE mine.user_id = $1 AND mine.role = 'owner'`,
    [row.user_id],
  );
  for (const co of coOwners) {
    const message = `${user.full_name} asked to reset their sign-in code because they lost their phone. It happens on ${when}. ` +
      `If you don't think that's really them, contact them or site support before then.`;
    await notifyUsers(pool, co.memorial_id, [co.id], { kind: 'code.reset_requested', message, link: `/family/m/${co.memorial_id}?tab=family` });
    await sendEmail(co.email, `${user.full_name} is resetting their sign-in code`, `Hi ${co.full_name},\n\n${message}`);
  }
  return { takesEffectAt: row.takes_effect_at };
}

// Stops a waiting reset (from the cancel link). True if there was one.
export async function cancelCodeReset(cancelToken: string): Promise<boolean> {
  const row = await queryOne(
    `UPDATE code_resets SET cancelled_at = now()
      WHERE cancel_hash = $1 AND cancelled_at IS NULL AND done_at IS NULL RETURNING id`,
    [hashToken(cancelToken)],
  );
  return Boolean(row);
}

// Signing in with the real code shows the owner still has their phone.
export async function cancelResetsFor(userId: string) {
  await pool.query(
    `UPDATE code_resets SET cancelled_at = now() WHERE user_id = $1 AND cancelled_at IS NULL AND done_at IS NULL`,
    [userId],
  );
}

// Called at sign-in. If a reset's 48 hours are up, turn the code off now.
// Returns the time a reset is still waiting for, if any.
export async function applyDueReset(userId: string): Promise<{ done: boolean; waitingUntil: string | null }> {
  const due = await queryOne(
    `SELECT id FROM code_resets
      WHERE user_id = $1 AND confirmed_at IS NOT NULL AND cancelled_at IS NULL AND done_at IS NULL AND takes_effect_at <= now()
      ORDER BY takes_effect_at LIMIT 1`,
    [userId],
  );
  if (due) {
    await turnOffCode(pool, userId);
    await pool.query(`UPDATE code_resets SET done_at = now() WHERE id = $1`, [due.id]);
    return { done: true, waitingUntil: null };
  }
  const waiting = await queryOne(
    `SELECT takes_effect_at FROM code_resets
      WHERE user_id = $1 AND confirmed_at IS NOT NULL AND cancelled_at IS NULL AND done_at IS NULL
      ORDER BY takes_effect_at LIMIT 1`,
    [userId],
  );
  return { done: false, waitingUntil: waiting?.takes_effect_at ?? null };
}
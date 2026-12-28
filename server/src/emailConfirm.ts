import crypto from 'crypto';
import { config } from './config';
import { pool, queryOne } from './db';
import { sendEmail } from './mailer';

// The "Confirm your email" link for new accounts. Only its hash is stored.
export const CONFIRM_HOURS = 24;
const hash = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

// Emails a fresh link (older links stop working). At most 3 an hour.
// Returns false when the limit was reached and nothing was sent.
export async function sendConfirmation(user: { id: string; email: string; full_name: string }): Promise<boolean> {
  const recent = await queryOne(
    `SELECT count(*)::int AS n FROM email_confirmations WHERE user_id = $1 AND created_at > now() - interval '1 hour'`,
    [user.id],
  );
  if (recent!.n >= 3) return false;
  const raw = crypto.randomBytes(32).toString('base64url');
  await pool.query(`UPDATE email_confirmations SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [user.id]);
  await pool.query(
    `INSERT INTO email_confirmations (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))`,
    [user.id, hash(raw), CONFIRM_HOURS],
  );
  await sendEmail(
    user.email,
    'Confirm your email',
    `Hi ${user.full_name},\n\nWelcome to Filling in the Dash. Please confirm this is your email by opening this link ` +
      `within the next ${CONFIRM_HOURS} hours:\n\n${config.appUrl}/confirm-email/${raw}\n\n` +
      `If you didn't create an account, you can ignore this email.`,
  );
  return true;
}

// The link was opened. Returns the confirmed email, or null if the link is bad.
export async function confirmEmail(raw: string): Promise<{ email: string } | null> {
  const row = await queryOne(
    `UPDATE email_confirmations SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
      RETURNING user_id`,
    [hash(raw)],
  );
  if (!row) return null;
  const u = await queryOne(
    `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now())
      WHERE id = $1 AND deleted_at IS NULL RETURNING email`,
    [row.user_id],
  );
  return u ? { email: u.email } : null;
}
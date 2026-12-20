import { Request } from 'express';
import { config } from './config';
import { pool, queryOne } from './db';
import { HttpError } from './errors';
import { sendEmail } from './mailer';
import { hashIp } from './util';

// Wrong-password limits.
//   * One email: 5 wrong passwords in 15 minutes pauses sign-in for that email.
//   * One connection: 20 wrong passwords in 15 minutes pauses it, whatever emails
//     it tries (stops someone guessing across many accounts).
// A correct password clears that email's count. Unknown emails are counted the
// same way, so the limit never reveals which emails have accounts.
export const EMAIL_LIMIT = 5;
export const IP_LIMIT = 20;
export const WINDOW_MINUTES = 15;

const window = `interval '${WINDOW_MINUTES} minutes'`;

// Throws if sign-in is paused. Call before checking the password.
export async function checkLoginAllowed(req: Request, email: string) {
  const ipHash = hashIp(req, config.jwtSecret);
  const byEmail = await queryOne(
    `SELECT count(*)::int AS n, min(created_at) AS oldest FROM (
       SELECT created_at FROM login_attempts
        WHERE email = $1 AND NOT succeeded AND created_at > now() - ${window}
        ORDER BY created_at DESC LIMIT ${EMAIL_LIMIT}) recent`,
    [email],
  );
  const byIp = await queryOne(
    `SELECT count(*)::int AS n FROM login_attempts
      WHERE ip_hash = $1 AND NOT succeeded AND created_at > now() - ${window}`,
    [ipHash],
  );
  if (byEmail!.n >= EMAIL_LIMIT) {
    const freeAt = new Date(byEmail!.oldest).getTime() + WINDOW_MINUTES * 60_000;
    const minutes = Math.max(1, Math.ceil((freeAt - Date.now()) / 60_000));
    throw new HttpError(429,
      `Too many wrong passwords. For your safety, sign-in is paused for ${minutes} minute${minutes === 1 ? '' : 's'}. ` +
      'If you forgot your password, you can reset it now.');
  }
  if (byIp!.n >= IP_LIMIT) {
    throw new HttpError(429, `Too many sign-in attempts from this connection. Please wait ${WINDOW_MINUTES} minutes and try again.`);
  }
  return ipHash;
}

// Write down how a try went.
export async function recordLogin(email: string, ipHash: string, succeeded: boolean, user?: { email: string; full_name: string }) {
  if (succeeded) {
    // A correct password starts the count over.
    await pool.query(`DELETE FROM login_attempts WHERE email = $1 AND NOT succeeded`, [email]);
    return;
  }
  await pool.query(`INSERT INTO login_attempts (email, ip_hash, succeeded) VALUES ($1, $2, false)`, [email, ipHash]);

  // On the try that pauses the account, let the real owner know.
  if (user) {
    const n = await queryOne(
      `SELECT count(*)::int AS n FROM login_attempts
        WHERE email = $1 AND NOT succeeded AND created_at > now() - ${window}`,
      [email],
    );
    if (n!.n === EMAIL_LIMIT) {
      await sendEmail(
        user.email,
        'Someone tried to sign in to your account',
        `Hi ${user.full_name},\n\nSomeone typed the wrong password for your Filling in the Dash account ${EMAIL_LIMIT} times, ` +
          `so we paused sign-in for ${WINDOW_MINUTES} minutes.\n\nIf it was you, wait a few minutes or reset your password at ` +
          `${config.appUrl}/forgot-password.\nIf it wasn't you, your account is still safe, but choosing a new password is a good idea.`,
      );
    }
  }
}
import { Router } from 'express';
import { z } from 'zod';
import { checkPassword, hashPassword, hashToken, makeOneTimeToken, requireAuth, signToken } from '../auth';
import { config } from '../config';
import { query, queryOne, transaction } from '../db';
import { badRequest, conflict, unauthorized } from '../errors';
import { sendEmail } from '../mailer';
import { camelAll } from '../util';

export const authRouter = Router();

const registerSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
  fullName: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).optional(),
});

// POST /api/auth/register  — create a family account
authRouter.post('/register', async (req, res) => {
  const body = registerSchema.parse(req.body);
  const existing = await queryOne(`SELECT 1 FROM users WHERE email = $1`, [body.email]);
  if (existing) throw conflict('An account with that email already exists');

  const user = await queryOne(
    `INSERT INTO users (email, password_hash, full_name, phone, last_login_at)
     VALUES ($1, $2, $3, $4, now())
     RETURNING id, email, full_name`,
    [body.email, await hashPassword(body.password), body.fullName, body.phone ?? null],
  );
  res.status(201).json({
    token: signToken(user.id),
    user: { id: user.id, email: user.email, fullName: user.full_name, siteRole: null },
  });
});

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

// POST /api/auth/login
authRouter.post('/login', async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = await queryOne(
    `SELECT id, email, full_name, password_hash, site_role, token_version
       FROM users WHERE email = $1 AND deleted_at IS NULL`,
    [body.email],
  );
  // Same message either way, so nobody can test which emails have accounts.
  if (!user?.password_hash || !(await checkPassword(body.password, user.password_hash))) {
    throw unauthorized('Email or password is incorrect');
  }
  await query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
  res.json({
    token: signToken(user.id, user.token_version),
    user: { id: user.id, email: user.email, fullName: user.full_name, siteRole: user.site_role },
  });
});

// GET /api/auth/me  — who am I, and which memorials do I help manage?
authRouter.get('/me', requireAuth, async (req, res) => {
  const memorials = await query(
    `SELECT m.id, m.slug, m.first_name, m.last_name, m.birth_date, m.death_date,
            m.status, m.visibility, mm.role
       FROM memorial_members mm
       JOIN memorials m ON m.id = mm.memorial_id
      WHERE mm.user_id = $1 AND m.deleted_at IS NULL
      ORDER BY m.created_at DESC`,
    [req.user!.id],
  );
  res.json({ user: req.user, memorials: camelAll(memorials) });
});

// ---------------------------------------------------------------------
//  Forgot password
// ---------------------------------------------------------------------
const RESET_MINUTES = 60;
const sameAnswer = {
  message: "If there's an account with that email, we've sent a link to reset the password. It works for 1 hour.",
};

// POST /api/auth/forgot-password  { email }
// Always gives the same answer, so nobody can use it to find out who has an account.
authRouter.post('/forgot-password', async (req, res) => {
  const { email } = z.object({ email: z.email() }).parse(req.body);
  const user = await queryOne(`SELECT id, full_name, email FROM users WHERE email = $1 AND deleted_at IS NULL`, [email]);
  if (!user) return res.json(sameAnswer);

  // At most 3 reset emails an hour for one account.
  const recent = await queryOne(
    `SELECT count(*)::int AS n FROM auth_tokens
      WHERE user_id = $1 AND purpose = 'reset_password' AND created_at > now() - interval '1 hour'`,
    [user.id],
  );
  if (recent!.n >= 3) return res.json(sameAnswer);

  const token = makeOneTimeToken();
  await transaction(async (db) => {
    // Only the newest link works.
    await db.query(
      `UPDATE auth_tokens SET used_at = now() WHERE user_id = $1 AND purpose = 'reset_password' AND used_at IS NULL`,
      [user.id],
    );
    await db.query(
      `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, 'reset_password', $2, now() + make_interval(mins => $3))`,
      [user.id, token.hash, RESET_MINUTES],
    );
  });

  const link = `${config.appUrl}/reset-password/${token.raw}`;
  await sendEmail(
    user.email,
    'Reset your password',
    `Hi ${user.full_name},\n\nSomeone asked to reset the password for your Filling in the Dash account. ` +
      `To choose a new password, open this link within the next hour:\n\n${link}\n\n` +
      `If it wasn't you, you can ignore this email. Your password stays the same.`,
  );
  res.json(sameAnswer);
});

// GET /api/auth/reset-password/:token  — is this link still good?
authRouter.get('/reset-password/:token', async (req, res) => {
  const row = await queryOne(
    `SELECT u.email FROM auth_tokens t JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = $1 AND t.purpose = 'reset_password' AND t.used_at IS NULL AND t.expires_at > now()
        AND u.deleted_at IS NULL`,
    [hashToken(String(req.params.token))],
  );
  if (!row) throw badRequest('This link has expired or was already used. Ask for a new one.');
  res.json({ email: row.email });
});

// POST /api/auth/reset-password  { token, password }
// Sets the new password, signs out every other device, and signs in here.
authRouter.post('/reset-password', async (req, res) => {
  const body = z.object({
    token: z.string().min(10).max(200),
    password: z.string().min(8, 'Use at least 8 characters').max(200),
  }).parse(req.body);
  const passwordHash = await hashPassword(body.password);

  const user = await transaction(async (db) => {
    const { rows: [t] } = await db.query(
      `UPDATE auth_tokens SET used_at = now()
        WHERE token_hash = $1 AND purpose = 'reset_password' AND used_at IS NULL AND expires_at > now()
        RETURNING user_id`,
      [hashToken(body.token)],
    );
    if (!t) throw badRequest('This link has expired or was already used. Ask for a new one.');
    const { rows: [u] } = await db.query(
      `UPDATE users SET password_hash = $2, token_version = token_version + 1, last_login_at = now()
        WHERE id = $1 AND deleted_at IS NULL
        RETURNING id, email, full_name, site_role, token_version`,
      [t.user_id, passwordHash],
    );
    if (!u) throw badRequest('This account no longer exists');
    return u;
  });

  await sendEmail(
    user.email,
    'Your password was changed',
    `Hi ${user.full_name},\n\nThe password for your Filling in the Dash account was just changed, and you were signed out everywhere else. ` +
      `If this wasn't you, reset it again right away at ${config.appUrl}/forgot-password.`,
  );
  res.json({
    token: signToken(user.id, user.token_version),
    user: { id: user.id, email: user.email, fullName: user.full_name, siteRole: user.site_role },
  });
});
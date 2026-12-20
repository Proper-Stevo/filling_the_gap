import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { checkPassword, hashPassword, hashToken, makeOneTimeToken, readCodeStep, requireAuth, signCodeStep, signToken } from '../auth';
import { config } from '../config';
import { pool, query, queryOne, transaction } from '../db';
import { badRequest, conflict, forbidden, unauthorized } from '../errors';
import { checkLoginAllowed, recordLogin } from '../loginLimits';
import { sendEmail } from '../mailer';
import {
  applyDueReset, backupCodesLeft, cancelCodeReset, cancelResetsFor, confirmCodeReset, looksLikeBackupCode,
  newBackupCodes, RESET_WAIT_HOURS, startCodeReset, useBackupCode,
} from '../ownerCode';
import { appLink, checkCode, newSecret } from '../totp';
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
  const ipHash = await checkLoginAllowed(req, body.email);
  const user = await queryOne(
    `SELECT id, email, full_name, password_hash, site_role, token_version, totp_enabled_at
       FROM users WHERE email = $1 AND deleted_at IS NULL`,
    [body.email],
  );
  // Same message either way, so nobody can test which emails have accounts.
  if (!user?.password_hash || !(await checkPassword(body.password, user.password_hash))) {
    await recordLogin(body.email, ipHash, false, user ?? undefined);
    throw unauthorized('Email or password is incorrect');
  }
  await recordLogin(body.email, ipHash, true);

  // Accounts with a sign-in code: the password was right, now ask for the code,
  // unless an email reset's 48 hours are up, which turns the code off now.
  if (user.totp_enabled_at) {
    const reset = await applyDueReset(user.id);
    if (!reset.done) {
      return res.json({
        codeRequired: true,
        codeToken: signCodeStep(user.id, user.token_version),
        ...(reset.waitingUntil ? { resetWaitingUntil: reset.waitingUntil } : {}),
      });
    }
    // The reset signed out older logins, so use the new version number.
    user.token_version = (await queryOne(`SELECT token_version FROM users WHERE id = $1`, [user.id])).token_version;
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

// ---------------------------------------------------------------------
//  6-digit sign-in code
//  * Site support: set up on the server with `npm run make-admin`, never here.
//  * Family owners: set up here, when they say they're in charge of a
//    memorial (or the first time they act as an owner).
// ---------------------------------------------------------------------

// POST /api/auth/login/code  { codeToken, code }  — second step of signing in
authRouter.post('/login/code', async (req, res) => {
  const body = z.object({ codeToken: z.string().min(10), code: z.string().trim().min(6).max(10) }).parse(req.body);
  const step = readCodeStep(body.codeToken);
  if (!step) throw unauthorized('That took too long. Please sign in again.');
  const user = await queryOne(
    `SELECT id, email, full_name, site_role, token_version, totp_secret, totp_enabled_at, totp_last_step
       FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [step.userId],
  );
  if (!user || !user.totp_enabled_at || user.token_version !== step.ver) throw unauthorized('Please sign in again.');

  // Wrong codes count toward the same limit as wrong passwords.
  const ipHash = await checkLoginAllowed(req, user.email);
  // A 6-digit code from the app, or one of the backup codes.
  const matched = /^\s*\d{6}\s*$/.test(body.code) ? checkCode(user.totp_secret, body.code, user.totp_last_step) : null;
  const usedBackup = matched === null && looksLikeBackupCode(body.code) && (await useBackupCode(user.id, body.code));
  if (matched === null && !usedBackup) {
    await recordLogin(user.email, ipHash, false, user);
    throw unauthorized('That code is not right. Check the newest code in your authenticator app.');
  }
  await recordLogin(user.email, ipHash, true);
  await cancelResetsFor(user.id); // they still have their phone or backup codes
  if (matched !== null) {
    await query(`UPDATE users SET totp_last_step = $2, last_login_at = now() WHERE id = $1`, [user.id, matched]);
  } else {
    await query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
  }
  res.json({
    token: signToken(user.id, user.token_version, true),
    user: { id: user.id, email: user.email, fullName: user.full_name, siteRole: user.site_role, mfaEnabled: true, mfa: true },
    ...(usedBackup ? { backupCodesLeft: await backupCodesLeft(user.id) } : {}),
  });
});

// POST /api/auth/code/setup  — a family owner starts turning on their code.
// Returns a QR code for their authenticator app. Nothing changes until /code/enable.
authRouter.post('/code/setup', requireAuth, async (req, res) => {
  const me = req.user!;
  if (me.siteRole) throw forbidden('Site support codes are set up on the server with make-admin');
  if (me.mfaEnabled) throw conflict('Your sign-in code is already on');
  const secret = newSecret();
  await query(`UPDATE users SET totp_secret = $2 WHERE id = $1`, [me.id, secret]);
  const link = appLink(secret, me.email);
  res.json({ secret, link, qr: await QRCode.toDataURL(link, { margin: 1, width: 240 }) });
});

// POST /api/auth/code/enable  { code }  — confirm the first code. The code is on
// from now on, other logins are signed out, and 2 backup codes are shown once.
authRouter.post('/code/enable', requireAuth, async (req, res) => {
  const me = req.user!;
  const { code } = z.object({ code: z.string().trim().min(6).max(10) }).parse(req.body);
  if (me.siteRole) throw forbidden('Site support codes are set up on the server with make-admin');
  const user = await queryOne(`SELECT totp_secret, totp_enabled_at FROM users WHERE id = $1`, [me.id]);
  if (user.totp_enabled_at) throw conflict('Your sign-in code is already on');
  if (!user.totp_secret) throw badRequest('Start the setup first');
  const matched = checkCode(user.totp_secret, code, null);
  if (matched === null) throw badRequest('That code is not right. Type the 6 digits your app shows right now.');

  const { ver, backupCodes } = await transaction(async (db) => {
    const { rows: [u] } = await db.query(
      `UPDATE users SET totp_enabled_at = now(), totp_last_step = $2, token_version = token_version + 1
        WHERE id = $1 RETURNING token_version`,
      [me.id, matched],
    );
    return { ver: u.token_version as number, backupCodes: await newBackupCodes(db, me.id) };
  });
  await sendEmail(
    me.email,
    'Sign-in code turned on',
    `Hi ${me.fullName},\n\nYour Filling in the Dash account now asks for a 6-digit code from your authenticator app when you sign in. ` +
      `Keep your backup codes somewhere safe in case you lose your phone.\n\nIf this wasn't you, reset your password at ${config.appUrl}/forgot-password.`,
  );
  res.json({
    token: signToken(me.id, ver, true),
    user: { ...me, mfaEnabled: true, mfa: true },
    backupCodes,
  });
});

// POST /api/auth/code/backup-codes  — a fresh set of 2 (the old ones stop working)
authRouter.post('/code/backup-codes', requireAuth, async (req, res) => {
  if (!req.user!.mfaEnabled) throw badRequest('Turn on your sign-in code first');
  res.json({ backupCodes: await newBackupCodes(pool, req.user!.id) });
});

// ---------------------------------------------------------------------
//  Lost the phone AND the backup codes: reset by email, with a 48-hour wait
//  (see ownerCode.ts for why).
// ---------------------------------------------------------------------

// POST /api/auth/lost-code  { codeToken }  — from the code screen, so the password was right
authRouter.post('/lost-code', async (req, res) => {
  const { codeToken } = z.object({ codeToken: z.string().min(10) }).parse(req.body);
  const step = readCodeStep(codeToken);
  if (!step) throw unauthorized('That took too long. Please sign in again.');
  const user = await queryOne(
    `SELECT id, email, full_name, site_role, token_version FROM users
      WHERE id = $1 AND deleted_at IS NULL AND totp_enabled_at IS NOT NULL`,
    [step.userId],
  );
  if (!user || user.token_version !== step.ver) throw unauthorized('Please sign in again.');
  if (user.site_role) throw forbidden('Site support codes are reset on the server with make-admin --reset-code');
  await startCodeReset(user);
  res.json({ message: `We emailed you a link. Open it within the next hour to start the reset. For your safety, the reset happens ${RESET_WAIT_HOURS} hours after that.` });
});

// POST /api/auth/lost-code/confirm  { token }  — the link from the email
authRouter.post('/lost-code/confirm', async (req, res) => {
  const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
  const r = await confirmCodeReset(token);
  if (!r) throw badRequest('This link has expired or was already used. Sign in and ask again from the code screen.');
  res.json({ takesEffectAt: r.takesEffectAt });
});

// POST /api/auth/lost-code/cancel  { token }  — "this wasn't me" / "I found my phone"
authRouter.post('/lost-code/cancel', async (req, res) => {
  const { token } = z.object({ token: z.string().min(10).max(200) }).parse(req.body);
  if (!(await cancelCodeReset(token))) throw badRequest('There is no reset waiting for this link. It may have been cancelled or finished already.');
  res.json({ ok: true });
});
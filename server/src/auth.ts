import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextFunction, Request, Response } from 'express';
import { config } from './config';
import { pool, queryOne } from './db';
import { forbidden, HttpError, notFound, unauthorized } from './errors';

export type Role = 'owner' | 'editor';
// Site staff who review support cases. 'support' is for a team later.
export type SiteRole = 'admin' | 'support';

// Adds the logged-in user to every request that passes requireAuth.
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        fullName: string;
        siteRole: SiteRole | null;
        emailConfirmed: boolean; // clicked the link in the welcome email
        mfaEnabled: boolean;     // has set up a sign-in code
        mfa: boolean;            // this login was confirmed with the code
      };
    }
  }
}

// ---------- passwords ----------
export const hashPassword = (plain: string) => bcrypt.hash(plain, 12);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// ---------- login tokens ----------
// ver is the account's token_version. Resetting the password raises it, which
// makes every older login token stop working.
// mfa is true when this login was confirmed with a 6-digit code.
export function signToken(userId: string, ver = 0, mfa = false): string {
  return jwt.sign({ sub: userId, ver, ...(mfa ? { mfa: true } : {}) }, config.jwtSecret, { expiresIn: '7d' });
}

// A 5-minute pass between "password was right" and "now type your code".
export function signCodeStep(userId: string, ver: number): string {
  return jwt.sign({ sub: userId, ver, purpose: 'code' }, config.jwtSecret, { expiresIn: '5m' });
}
export function readCodeStep(token: string): { userId: string; ver: number } | null {
  try {
    const p = jwt.verify(token, config.jwtSecret) as { sub: string; ver: number; purpose?: string };
    return p.purpose === 'code' ? { userId: p.sub, ver: p.ver } : null;
  } catch {
    return null;
  }
}

// ---------- one-time tokens (invites, password resets) ----------
// We email the raw token and store only its hash.
export function makeOneTimeToken() {
  const raw = crypto.randomBytes(32).toString('base64url');
  return { raw, hash: hashToken(raw) };
}
export const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

// ---------- middleware ----------
export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (req.user) return next(); // already checked earlier in this request
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(unauthorized());

  let userId: string;
  let ver: number;
  let mfa: boolean;
  try {
    const payload = jwt.verify(token, config.jwtSecret) as { sub: string; ver?: number; mfa?: boolean; purpose?: string };
    if (payload.purpose) throw new Error('not a login token');
    userId = payload.sub;
    ver = payload.ver ?? 0;
    mfa = payload.mfa === true;
  } catch {
    return next(unauthorized('Your session has expired. Please log in again.'));
  }

  const user = await queryOne(
    `SELECT id, email, full_name, site_role, last_login_at, token_version, totp_enabled_at, email_verified_at
       FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  if (!user) return next(unauthorized());
  // The password was reset after this login: sign out.
  if (user.token_version !== ver) return next(unauthorized('Your session has expired. Please log in again.'));
  // Remember when they were last active (at most once an hour), so support can
  // tell whether an owner has really gone missing.
  if (!user.last_login_at || Date.now() - new Date(user.last_login_at).getTime() > 60 * 60 * 1000) {
    pool.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]).catch(() => {});
  }
  req.user = {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    siteRole: user.site_role,
    emailConfirmed: Boolean(user.email_verified_at),
    mfaEnabled: Boolean(user.totp_enabled_at),
    mfa,
  };
  next();
}

// Only site staff (the admin, later a support team) get past this, and only
// when this login was confirmed with their 6-digit code.
export async function requireStaff(req: Request, res: Response, next: NextFunction) {
  await requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (!req.user?.siteRole) return next(forbidden('Only site support can open this'));
    if (!req.user.mfaEnabled) return next(forbidden('Your sign-in code is not set up. Run npm run make-admin on the server.'));
    if (!req.user.mfa) return next(forbidden('Sign out and sign in again with your 6-digit code'));
    next();
  });
}

// ---------- confirmed email ----------
const EMAIL_MESSAGE = 'Please confirm your email first. Open the link we emailed you, or ask for a new one at the top of the page.';

// New accounts confirm their email before creating a memorial.
export function requireEmailConfirmed(req: Request) {
  if (config.requireEmailConfirmed && !req.user?.emailConfirmed) throw new HttpError(403, EMAIL_MESSAGE, 'email_unconfirmed');
}

// ---------- memorial permissions ----------
const OWNER_CODE_MESSAGE = 'Owners protect their account with a 6-digit sign-in code. Turn yours on to continue.';

// When the site requires it (REQUIRE_OWNER_CODE=true), owners and anyone
// about to become one need their sign-in code turned on.
export function requireOwnerCode(req: Request) {
  if (config.requireOwnerCode && !req.user?.mfaEnabled) throw new HttpError(403, OWNER_CODE_MESSAGE, 'code_required');
}

// Returns the user's role on a memorial, or throws if they have none.
// When the code is required, an owner without it is stopped until they turn it on.
export async function requireRole(
  memorialId: string,
  userId: string,
  allowed: Role[] = ['owner', 'editor'],
): Promise<Role> {
  const row = await queryOne<{ role: Role; has_code: boolean }>(
    `SELECT mm.role, (u.totp_enabled_at IS NOT NULL) AS has_code
       FROM memorial_members mm
       JOIN memorials m ON m.id = mm.memorial_id
       JOIN users u ON u.id = mm.user_id
      WHERE mm.memorial_id = $1 AND mm.user_id = $2 AND m.deleted_at IS NULL`,
    [memorialId, userId],
  );
  if (!row) throw notFound('Memorial not found');
  if (row.role === 'owner' && config.requireOwnerCode && !row.has_code) {
    throw new HttpError(403, OWNER_CODE_MESSAGE, 'code_required');
  }
  if (!allowed.includes(row.role)) {
    throw forbidden(allowed.length === 1 && allowed[0] === 'owner'
      ? 'Only an owner can do that'
      : undefined);
  }
  return row.role;
}
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { NextFunction, Request, Response } from 'express';
import { config } from './config';
import { pool, queryOne } from './db';
import { forbidden, notFound, unauthorized } from './errors';

export type Role = 'owner' | 'editor';
// Site staff who review support cases. 'support' is for a team later.
export type SiteRole = 'admin' | 'support';

// Adds the logged-in user to every request that passes requireAuth.
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; fullName: string; siteRole: SiteRole | null };
    }
  }
}

// ---------- passwords ----------
export const hashPassword = (plain: string) => bcrypt.hash(plain, 12);
export const checkPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

// ---------- login tokens ----------
export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '7d' });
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
  try {
    const payload = jwt.verify(token, config.jwtSecret) as { sub: string };
    userId = payload.sub;
  } catch {
    return next(unauthorized('Your session has expired. Please log in again.'));
  }

  const user = await queryOne(
    `SELECT id, email, full_name, site_role, last_login_at FROM users WHERE id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  if (!user) return next(unauthorized());
  // Remember when they were last active (at most once an hour), so support can
  // tell whether an owner has really gone missing.
  if (!user.last_login_at || Date.now() - new Date(user.last_login_at).getTime() > 60 * 60 * 1000) {
    pool.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]).catch(() => {});
  }
  req.user = { id: user.id, email: user.email, fullName: user.full_name, siteRole: user.site_role };
  next();
}

// Only site staff (the admin, later a support team) get past this.
export async function requireStaff(req: Request, res: Response, next: NextFunction) {
  await requireAuth(req, res, (err?: unknown) => {
    if (err) return next(err);
    if (!req.user?.siteRole) return next(forbidden('Only site support can open this'));
    next();
  });
}

// ---------- memorial permissions ----------
// Returns the user's role on a memorial, or throws if they have none.
export async function requireRole(
  memorialId: string,
  userId: string,
  allowed: Role[] = ['owner', 'editor'],
): Promise<Role> {
  const row = await queryOne<{ role: Role }>(
    `SELECT mm.role
       FROM memorial_members mm
       JOIN memorials m ON m.id = mm.memorial_id
      WHERE mm.memorial_id = $1 AND mm.user_id = $2 AND m.deleted_at IS NULL`,
    [memorialId, userId],
  );
  if (!row) throw notFound('Memorial not found');
  if (!allowed.includes(row.role)) {
    throw forbidden(allowed.length === 1 && allowed[0] === 'owner'
      ? 'Only an owner can do that'
      : undefined);
  }
  return row.role;
}
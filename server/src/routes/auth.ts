import { Router } from 'express';
import { z } from 'zod';
import { checkPassword, hashPassword, requireAuth, signToken } from '../auth';
import { query, queryOne } from '../db';
import { conflict, unauthorized } from '../errors';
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
    `SELECT id, email, full_name, password_hash, site_role
       FROM users WHERE email = $1 AND deleted_at IS NULL`,
    [body.email],
  );
  // Same message either way, so nobody can test which emails have accounts.
  if (!user?.password_hash || !(await checkPassword(body.password, user.password_hash))) {
    throw unauthorized('Email or password is incorrect');
  }
  await query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
  res.json({
    token: signToken(user.id),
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
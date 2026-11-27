import crypto from 'crypto';
import { Request } from 'express';
import { z } from 'zod';
import { badRequest } from './errors';

// ---------- addresses for a memorial ----------

// "María José López", 1948 -> "maria-jose-lopez-1948"
export function makeSlug(parts: (string | null | undefined)[]): string {
  const base = parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return base || 'memorial';
}

// Short code for the QR. Leaves out 0/O and 1/I so it's easy to read aloud.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeShortCode(length = 7): string {
  const bytes = crypto.randomBytes(length);
  let code = '';
  for (let i = 0; i < length; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return code;
}

// ---------- database rows -> JSON ----------

// The database uses snake_case (first_name); the website uses camelCase (firstName).
export function camel<T = any>(row: Record<string, any> | null): T {
  if (!row) return row as T;
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key.replace(/_([a-z])/g, (_, c) => c.toUpperCase())] = value;
  }
  return out as T;
}
export const camelAll = <T = any>(rows: Record<string, any>[]) => rows.map((r) => camel<T>(r));

// ---------- request helpers ----------

const uuid = z.uuid();
// Read a UUID from the URL, e.g. /memorials/:id
export function idParam(req: Request, name = 'id'): string {
  const value = req.params[name];
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw badRequest(`Invalid ${name}`);
  return parsed.data;
}

export function hashIp(req: Request, secret: string): string {
  const ip = req.ip ?? 'unknown';
  return crypto.createHmac('sha256', secret).update(ip).digest('hex');
}

// ---------- shared field rules ----------

// Dates arrive as "YYYY-MM-DD"
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Not a real date');

export const optionalText = (max = 200) => z.string().trim().max(max).nullable().optional();
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../config';
import { pool, query, queryOne } from '../db';
import { HttpError, notFound } from '../errors';
import { manageLink, notifyFamily } from '../notify';
import { loadStory, toPublic } from '../story';
import { camelAll, hashIp } from '../util';

// Everything here is open to visitors. No login needed.
export const publicRouter = Router();

// Lowercase and strip accents: "María" -> "maria"
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// The same thing inside the database
const ACCENTED = 'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ';
const UNACCENTED = 'aaaaaaeeeeiiiiooooouuuuncyy';
const fold = (column: string) => `translate(lower(coalesce(${column}, '')), '${ACCENTED}', '${UNACCENTED}')`;

const findBySlug = (slug: string) =>
  queryOne(
    `SELECT p.id, p.allow_tributes, m.tributes_owners_only
       FROM public_memorials p JOIN memorials m ON m.id = p.id
      WHERE p.slug = $1`,
    [slug],
  );

// GET /api/public/memorials/:slug  — the life page
// Add ?via=qr when the visitor arrived by scanning the code.
publicRouter.get('/memorials/:slug', async (req, res) => {
  const found = await findBySlug(req.params.slug);
  if (!found) throw notFound('This memorial is not available');
  const story = await loadStory(found.id);

  // Count the visit (no personal data kept). Don't make the visitor wait on it.
  query(`INSERT INTO page_visits (memorial_id, via_qr) VALUES ($1, $2)`, [found.id, req.query.via === 'qr'])
    .catch((err) => console.error('Could not record visit', err));

  res.json(toPublic(story!));
});

// GET /api/public/memorials/:slug/qr.png  (or qr.svg) — the page's QR code,
// for visitors to show on screen, save or share. Same code the family downloads.
publicRouter.get('/memorials/:slug/qr.:format', async (req, res) => {
  const row = await queryOne(`SELECT short_code, slug FROM public_memorials WHERE slug = $1`, [req.params.slug]);
  if (!row) throw notFound('This memorial is not available');
  const target = `${config.appUrl}/q/${row.short_code}`;
  const options = { errorCorrectionLevel: 'H' as const, margin: 2 };
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (req.params.format === 'svg') {
    res.type('image/svg+xml').send(await QRCode.toString(target, { ...options, type: 'svg' }));
  } else {
    const size = Math.min(Math.max(Number(req.query.size) || 1024, 128), 2048);
    res.type('image/png')
      .setHeader('Content-Disposition', `inline; filename="${row.slug}-qr-code.png"`)
      .send(await QRCode.toBuffer(target, { ...options, width: size }));
  }
});

// GET /api/public/qr/:code  — turn a QR short code into the page address
publicRouter.get('/qr/:code', async (req, res) => {
  const row = await queryOne(`SELECT slug FROM public_memorials WHERE short_code = $1`, [req.params.code.toUpperCase()]);
  if (!row) throw notFound('This memorial is not available');
  res.json({ slug: row.slug, path: `/m/${row.slug}?via=qr` });
});

// GET /api/public/search?q=lopez  — find public memorials by name
// (Unlisted memorials never show up here. Only the QR code or link finds them.)
publicRouter.get('/search', async (req, res) => {
  const q = z.string().trim().min(2).max(80).parse(req.query.q);
  // Ignore accents both ways, so "maria lopez" finds "María López" and the reverse.
  const terms = plain(q).split(/\s+/).slice(0, 4);
  const conditions = terms.map(
    (_, i) => `(${fold('first_name')} LIKE $${i + 1} OR ${fold('last_name')} LIKE $${i + 1}
               OR ${fold('maiden_name')} LIKE $${i + 1} OR ${fold('nickname')} LIKE $${i + 1})`,
  );
  const rows = await query(
    `SELECT slug, first_name, middle_name, last_name, nickname, birth_date, death_date, epitaph, cemetery_name
       FROM public_memorials
      WHERE visibility = 'public' AND ${conditions.join(' AND ')}
      ORDER BY last_name, first_name
      LIMIT 20`,
    terms.map((t) => `%${t.replace(/[%_\\]/g, '\\$&')}%`),
  );
  res.json({ results: camelAll(rows) });
});

const tributeSchema = z.object({
  authorName: z.string().trim().min(1).max(100),
  authorEmail: z.email().max(254).optional().or(z.literal('')),
  relationship: z.string().trim().max(120).optional(),
  message: z.string().trim().min(1).max(5000),
  website: z.string().optional(), // hidden "honeypot" field: real people leave it empty, spam bots fill it in
});

// POST /api/public/memorials/:slug/tributes  — leave a memory in the guestbook
publicRouter.post('/memorials/:slug/tributes', async (req, res) => {
  const found = await findBySlug(req.params.slug);
  if (!found) throw notFound('This memorial is not available');
  if (!found.allow_tributes) throw new HttpError(403, 'The family has turned off the guestbook for this memorial');

  const body = tributeSchema.parse(req.body);
  const thankYou = { message: 'Thank you. Your memory will appear once the family approves it.' };
  if (body.website) return res.status(202).json(thankYou); // quietly ignore bots

  const ipHash = hashIp(req, config.jwtSecret);
  const recent = await queryOne(
    `SELECT count(*)::int AS n FROM tributes
      WHERE memorial_id = $1 AND ip_hash = $2 AND created_at > now() - interval '1 hour'`,
    [found.id, ipHash],
  );
  if (recent!.n >= 5) throw new HttpError(429, 'You have shared several memories already. Please try again later.');

  await query(
    `INSERT INTO tributes (memorial_id, author_name, author_email, relationship, message, ip_hash)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [found.id, body.authorName, body.authorEmail || null, body.relationship || null, body.message, ipHash],
  );
  // Let whoever approves memories know one is waiting.
  await notifyFamily(pool, found.id, {
    kind: 'tribute.waiting',
    message: `${body.authorName} shared a memory. It's waiting for approval.`,
    link: manageLink(found.id, 'memories'),
  }, { includeEditors: !found.tributes_owners_only });
  res.status(202).json(thankYou);
});

// GET /q/:code  — what the QR code on the headstone opens.
// Sends the visitor on to the life page.
export const qrRedirectRouter = Router();
qrRedirectRouter.get('/q/:code', async (req, res) => {
  const row = await queryOne(`SELECT slug FROM public_memorials WHERE short_code = $1`, [req.params.code.toUpperCase()]);
  if (!row) return res.redirect(302, `${config.appUrl}/not-found`);
  res.redirect(302, `${config.appUrl}/m/${row.slug}?via=qr`);
});
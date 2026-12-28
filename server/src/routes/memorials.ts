import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { requireAuth, requireEmailConfirmed, requireOwnerCode, requireRole } from '../auth';
import { config } from '../config';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, forbidden } from '../errors';
import { loadStory } from '../story';
import { saveVersion } from '../versions';
import { camel, camelAll, idParam, isoDate, makeShortCode, makeSlug, optionalText } from '../util';

export const memorialsRouter = Router();
memorialsRouter.use(requireAuth);

// Fields the family can fill in. Left side = what the website sends,
// right side = the database column.
const FIELD_COLUMNS = {
  firstName: 'first_name',
  middleName: 'middle_name',
  lastName: 'last_name',
  maidenName: 'maiden_name',
  nickname: 'nickname',
  suffix: 'suffix',
  birthDate: 'birth_date',
  deathDate: 'death_date',
  birthPlace: 'birth_place',
  deathPlace: 'death_place',
  epitaph: 'epitaph',
  summary: 'summary',
  theme: 'theme',
  cemeteryName: 'cemetery_name',
  cemeteryAddress: 'cemetery_address',
  plotLocation: 'plot_location',
  latitude: 'latitude',
  longitude: 'longitude',
  allowTributes: 'allow_tributes',
  tributesOwnersOnly: 'tributes_owners_only',
  coverMediaId: 'cover_media_id',
} as const;

const memorialFields = z.object({
  firstName: z.string().trim().min(1).max(80),
  middleName: optionalText(80),
  lastName: z.string().trim().min(1).max(80),
  maidenName: optionalText(80),
  nickname: optionalText(80),
  suffix: optionalText(20),
  birthDate: isoDate.nullable().optional(),
  deathDate: isoDate.nullable().optional(),
  birthPlace: optionalText(200),
  deathPlace: optionalText(200),
  epitaph: optionalText(300),
  summary: optionalText(10000),
  theme: z.enum(['classic', 'garden', 'sunset', 'ocean', 'night']).optional(),
  cemeteryName: optionalText(200),
  cemeteryAddress: optionalText(300),
  plotLocation: optionalText(200),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  allowTributes: z.boolean().optional(),
  tributesOwnersOnly: z.boolean().optional(), // only owners may approve memories
  coverMediaId: z.uuid().nullable().optional(),
});

function checkDates(d: { birthDate?: string | null; deathDate?: string | null }) {
  if (d.birthDate && d.deathDate && d.deathDate < d.birthDate) {
    throw badRequest('The date of passing cannot be before the date of birth');
  }
}

// Builds "col1 = $1, col2 = $2" from only the fields that were sent.
function columnsFrom(data: Record<string, unknown>) {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(FIELD_COLUMNS)) {
    if (field in data && data[field] !== undefined) {
      cols.push(column);
      values.push(data[field]);
    }
  }
  return { cols, values };
}

// POST /api/memorials  — start a new life page. The creator becomes the first owner.
memorialsRouter.post('/', async (req, res) => {
  const body = memorialFields
    .omit({ coverMediaId: true })
    .extend({ relationship: optionalText(80) }) // e.g. "son" — the creator's relationship
    .parse(req.body);
  checkDates(body);
  requireOwnerCode(req); // the person creating it becomes its owner
  requireEmailConfirmed(req); // no memorials from unconfirmed emails
  const userId = req.user!.id;
  const baseSlug = makeSlug([
    body.firstName,
    body.lastName,
    body.birthDate?.slice(0, 4),
  ]);

  const memorial = await transaction(async (db) => {
    // Find a free web address: maria-lopez-1948, maria-lopez-1948-2, …
    const taken = await db.query(
      `SELECT slug FROM memorials WHERE slug = $1 OR slug LIKE $1 || '-%'`,
      [baseSlug],
    );
    const used = new Set(taken.rows.map((r) => r.slug));
    let slug = baseSlug;
    for (let n = 2; used.has(slug); n++) slug = `${baseSlug}-${n}`;

    const { cols, values } = columnsFrom(body);
    let row;
    for (let attempt = 0; ; attempt++) {
      try {
        await db.query('SAVEPOINT pick_code');
        const params = [slug, makeShortCode(), userId, ...values];
        const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
        const result = await db.query(
          `INSERT INTO memorials (slug, short_code, created_by, ${cols.join(', ')})
           VALUES (${placeholders}) RETURNING *`,
          params,
        );
        row = result.rows[0];
        break;
      } catch (err: any) {
        // In the very rare case the random QR code is already used, try another.
        if (err.code === '23505' && err.constraint === 'memorials_short_code_key' && attempt < 5) {
          await db.query('ROLLBACK TO SAVEPOINT pick_code');
          continue;
        }
        throw err;
      }
    }

    await db.query(
      `INSERT INTO memorial_members (memorial_id, user_id, role, relationship)
       VALUES ($1, $2, 'owner', $3)`,
      [row.id, userId, body.relationship ?? null],
    );
    await audit(db, { memorialId: row.id, userId, action: 'memorial.create' });
    return row;
  });

  res.status(201).json({ memorial: camel(memorial) });
});

// GET /api/memorials/similar?firstName=&lastName=&birthDate=&deathDate=
// Before creating a memorial: is there already a published one for this person?
// (Drafts are never shown, so nothing private is revealed.)
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const ACCENTED = 'áàâäãåéèêëíìîïóòôöõúùûüñçýÿ';
const UNACCENTED = 'aaaaaaeeeeiiiiooooouuuuncyy';
const fold = (column: string) => `translate(lower(trim(${column})), '${ACCENTED}', '${UNACCENTED}')`;

memorialsRouter.get('/similar', async (req, res) => {
  const q = z.object({
    firstName: z.string().trim().min(1).max(80),
    lastName: z.string().trim().min(1).max(80),
    birthDate: isoDate.optional().or(z.literal('')),
    deathDate: isoDate.optional().or(z.literal('')),
  }).parse(req.query);
  const birthYear = q.birthDate ? Number(q.birthDate.slice(0, 4)) : null;
  const deathYear = q.deathDate ? Number(q.deathDate.slice(0, 4)) : null;

  const rows = await query(
    `SELECT m.id, m.first_name, m.last_name, m.birth_date, m.death_date, m.cemetery_name,
            EXISTS (SELECT 1 FROM join_requests j
                     WHERE j.memorial_id = m.id AND j.user_id = $5 AND j.status = 'pending') AS already_asked
       FROM public_memorials m
      WHERE ${fold('m.first_name')} = $1 AND ${fold('m.last_name')} = $2
        -- if they gave dates, at least one year must match
        AND ($3::int IS NULL AND $4::int IS NULL
             OR extract(year FROM m.birth_date) = $3
             OR extract(year FROM m.death_date) = $4)
        AND NOT EXISTS (SELECT 1 FROM memorial_members mm WHERE mm.memorial_id = m.id AND mm.user_id = $5)
      LIMIT 5`,
    [plain(q.firstName), plain(q.lastName), birthYear, deathYear, req.user!.id],
  );
  res.json({ matches: camelAll(rows) });
});

// GET /api/memorials/:id  — everything for the family's editing screen
memorialsRouter.get('/:id', async (req, res) => {
  const id = idParam(req);
  const role = await requireRole(id, req.user!.id);
  const story = await loadStory(id);
  const [members, pendingTributes, pendingApprovals, visits, joinRequests] = await Promise.all([
    query(
      `SELECT u.id AS user_id, u.full_name, u.email, mm.role, mm.relationship, mm.joined_at
         FROM memorial_members mm JOIN users u ON u.id = mm.user_id
        WHERE mm.memorial_id = $1
        ORDER BY mm.role, mm.joined_at`,
      [id],
    ),
    queryOne(
      `SELECT count(*)::int AS n FROM tributes WHERE memorial_id = $1 AND status = 'pending'`,
      [id],
    ),
    query(
      `SELECT * FROM owner_approvals WHERE memorial_id = $1 AND status = 'pending'`,
      [id],
    ),
    queryOne(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE via_qr)::int AS from_qr,
              count(*) FILTER (WHERE visited_at > now() - interval '30 days')::int AS last_30_days
         FROM page_visits WHERE memorial_id = $1`,
      [id],
    ),
    queryOne(
      `SELECT count(*)::int AS n FROM join_requests WHERE memorial_id = $1 AND status = 'pending'`,
      [id],
    ),
  ]);
  res.json({
    ...story,
    myRole: role,
    members: camelAll(members),
    pendingTributeCount: pendingTributes?.n ?? 0,
    pendingApprovals: camelAll(pendingApprovals),
    pendingJoinRequestCount: role === 'owner' ? joinRequests?.n ?? 0 : 0,
    visits: camel(visits),
    links: {
      page: `${config.appUrl}/m/${story!.memorial.slug}`,
      qr: `${config.appUrl}/q/${story!.memorial.shortCode}`,
    },
  });
});

// PATCH /api/memorials/:id  — edit the person's details (owners and editors)
memorialsRouter.patch('/:id', async (req, res) => {
  const id = idParam(req);
  const role = await requireRole(id, req.user!.id);
  const body = memorialFields.partial().parse(req.body);
  if (body.tributesOwnersOnly !== undefined && role !== 'owner') {
    throw forbidden('Only an owner can change who approves memories');
  }

  const current = await queryOne(`SELECT * FROM memorials WHERE id = $1`, [id]);
  checkDates({
    birthDate: body.birthDate !== undefined ? body.birthDate : current.birth_date,
    deathDate: body.deathDate !== undefined ? body.deathDate : current.death_date,
  });
  if (body.coverMediaId) {
    const ok = await queryOne(
      `SELECT 1 FROM media WHERE id = $1 AND memorial_id = $2 AND kind = 'photo'
          AND upload_complete AND deleted_at IS NULL`,
      [body.coverMediaId, id],
    );
    if (!ok) throw badRequest('The cover must be a photo on this memorial');
  }

  const { cols, values } = columnsFrom(body);
  if (cols.length === 0) throw badRequest('Nothing to update');
  const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ');
  const row = await transaction(async (db) => {
    // Keep the earlier version so it can be restored from the History tab.
    await saveVersion(db, {
      memorialId: id,
      targetType: 'memorial',
      before: current,
      changes: Object.fromEntries(cols.map((c, i) => [c, values[i]])),
      userId: req.user!.id,
    });
    const { rows } = await db.query(`UPDATE memorials SET ${sets} WHERE id = $1 RETURNING *`, [id, ...values]);
    await audit(db, {
      memorialId: id, userId: req.user!.id, action: 'memorial.update', details: { fields: Object.keys(body) },
    });
    return rows[0];
  });
  res.json({ memorial: camel(row) });
});

const publishSchema = z.object({
  status: z.enum(['draft', 'published']),
  visibility: z.enum(['public', 'unlisted', 'private']),
});

// PUT /api/memorials/:id/publishing  — who can see the page (owners only)
memorialsRouter.put('/:id/publishing', async (req, res) => {
  const id = idParam(req);
  await requireRole(id, req.user!.id, ['owner']);
  const body = publishSchema.parse(req.body);
  if (body.status === 'published' && body.visibility === 'private') {
    throw badRequest('A published page must be public or unlisted');
  }
  const row = await queryOne(
    `UPDATE memorials
        SET status = $2::memorial_status, visibility = $3::memorial_visibility,
            published_at = CASE WHEN $2::memorial_status = 'published'
                                THEN COALESCE(published_at, now()) ELSE published_at END
      WHERE id = $1 RETURNING *`,
    [id, body.status, body.visibility],
  );
  await audit(pool, { memorialId: id, userId: req.user!.id, action: 'memorial.publishing', details: body });
  res.json({ memorial: camel(row) });
});

// GET /api/memorials/:id/qr.png  (or qr.svg) — the code for the headstone plate
memorialsRouter.get('/:id/qr.:format', async (req, res) => {
  const id = idParam(req);
  await requireRole(id, req.user!.id);
  const m = await queryOne(`SELECT short_code, slug FROM memorials WHERE id = $1`, [id]);
  const target = `${config.appUrl}/q/${m.short_code}`;
  const options = { errorCorrectionLevel: 'H' as const, margin: 2 };

  if (req.params.format === 'svg') {
    res.type('image/svg+xml').send(await QRCode.toString(target, { ...options, type: 'svg' }));
  } else if (req.params.format === 'png') {
    const size = Math.min(Math.max(Number(req.query.size) || 1024, 128), 4096);
    res.type('image/png')
      .setHeader('Content-Disposition', `inline; filename="${m.slug}-qr.png"`)
      .send(await QRCode.toBuffer(target, { ...options, width: size }));
  } else {
    throw badRequest('Use qr.png or qr.svg');
  }
});

// GET /api/memorials/:id/activity  — the change history (owners only)
memorialsRouter.get('/:id/activity', async (req, res) => {
  const id = idParam(req);
  await requireRole(id, req.user!.id, ['owner']);
  const rows = await query(
    `SELECT a.id, a.action, a.target_type, a.target_id, a.details, a.created_at,
            u.full_name AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.memorial_id = $1
      ORDER BY a.created_at DESC
      LIMIT 200`,
    [id],
  );
  res.json({ activity: camelAll(rows) });
});
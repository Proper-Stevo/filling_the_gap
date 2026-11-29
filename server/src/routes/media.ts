import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { uploadsEnabled } from '../config';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, HttpError, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily } from '../notify';
import { mediaUrl, signedUploadUrl } from '../storage';
import { camel, idParam, isoDate, optionalText } from '../util';
import { saveVersion } from '../versions';

// How uploading works:
//   1. The website asks for an upload link:   POST /media/upload-url
//   2. The browser sends the file straight to the bucket with that link.
//   3. The website says it's finished:        POST /media/:mediaId/complete
// Only finished uploads show on the page.

export const mediaRouter = Router({ mergeParams: true });
mediaRouter.use(requireAuth);

const MB = 1024 * 1024;
const RULES = {
  photo: { maxBytes: 25 * MB, types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif' } },
  video: { maxBytes: 1024 * MB, types: { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' } },
  audio: { maxBytes: 100 * MB, types: { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav' } },
  document: { maxBytes: 25 * MB, types: { 'application/pdf': 'pdf' } },
} as const;

const details = {
  caption: optionalText(1000),
  takenOn: isoDate.nullable().optional(),
  takenPrecision: z.enum(['day', 'month', 'year', 'decade']).nullable().optional(),
  chapterId: z.uuid().nullable().optional(),
  eventId: z.uuid().nullable().optional(),
};
const DETAIL_COLUMNS = {
  caption: 'caption', takenOn: 'taken_on', takenPrecision: 'taken_precision',
  chapterId: 'chapter_id', eventId: 'event_id', sortOrder: 'sort_order',
} as const;

const uploadSchema = z.object({
  kind: z.enum(['photo', 'video', 'audio', 'document']),
  mimeType: z.string(),
  sizeBytes: z.number().int().positive(),
  ...details,
});

async function checkAttachments(memorialId: string, d: { chapterId?: string | null; eventId?: string | null }) {
  if (d.chapterId) {
    const ok = await queryOne(`SELECT 1 FROM life_chapters WHERE id = $1 AND memorial_id = $2`, [d.chapterId, memorialId]);
    if (!ok) throw badRequest('That chapter is not part of this memorial');
  }
  if (d.eventId) {
    const ok = await queryOne(`SELECT 1 FROM timeline_events WHERE id = $1 AND memorial_id = $2`, [d.eventId, memorialId]);
    if (!ok) throw badRequest('That timeline event is not part of this memorial');
  }
}

const out = (row: any) => {
  const { storage_key, thumbnail_key, ...rest } = row;
  return { ...camel(rest), url: mediaUrl(storage_key), thumbnailUrl: mediaUrl(thumbnail_key ?? storage_key) };
};

// GET /api/memorials/:id/media
mediaRouter.get('/media', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id);
  const rows = await query(
    `SELECT * FROM media WHERE memorial_id = $1 AND upload_complete AND deleted_at IS NULL
      ORDER BY sort_order, taken_on NULLS LAST, created_at`,
    [memorialId],
  );
  res.json({ media: rows.map(out) });
});

// POST /api/memorials/:id/media/upload-url  — step 1
mediaRouter.post('/media/upload-url', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id);
  if (!uploadsEnabled) throw new HttpError(503, 'Photo and video uploads are not set up yet');

  const body = uploadSchema.parse(req.body);
  const rule = RULES[body.kind];
  const ext = (rule.types as Record<string, string>)[body.mimeType];
  if (!ext) throw badRequest(`That file type is not supported for a ${body.kind}`);
  if (body.sizeBytes > rule.maxBytes) {
    throw badRequest(`That file is too large. The limit for a ${body.kind} is ${rule.maxBytes / MB} MB.`);
  }
  await checkAttachments(memorialId, body);

  const key = `memorials/${memorialId}/${crypto.randomUUID()}.${ext}`;
  const row = await queryOne(
    `INSERT INTO media (memorial_id, kind, storage_key, mime_type, size_bytes,
                        caption, taken_on, taken_precision, chapter_id, event_id, uploaded_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [memorialId, body.kind, key, body.mimeType, body.sizeBytes, body.caption ?? null,
     body.takenOn ?? null, body.takenPrecision ?? null, body.chapterId ?? null, body.eventId ?? null, req.user!.id],
  );
  res.status(201).json({
    media: out(row),
    upload: {
      url: await signedUploadUrl(key, body.mimeType),
      method: 'PUT',
      headers: { 'Content-Type': body.mimeType },
      expiresInSeconds: 900,
    },
  });
});

// POST /api/memorials/:id/media/:mediaId/complete  — step 3
mediaRouter.post('/media/:mediaId/complete', async (req, res) => {
  const memorialId = idParam(req);
  const mediaId = idParam(req, 'mediaId');
  await requireRole(memorialId, req.user!.id);
  const body = z.object({
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationSecs: z.number().positive().max(99999).optional(),
  }).parse(req.body ?? {});

  const row = await queryOne(
    `UPDATE media SET upload_complete = true,
            width = COALESCE($3, width), height = COALESCE($4, height),
            duration_secs = COALESCE($5, duration_secs)
      WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL
      RETURNING *`,
    [mediaId, memorialId, body.width ?? null, body.height ?? null, body.durationSecs ?? null],
  );
  if (!row) throw notFound('Upload not found');
  await audit(pool, { memorialId, userId: req.user!.id, action: 'media.upload', targetType: 'media', targetId: mediaId, details: { kind: row.kind } });
  res.json({ media: out(row) });
});

// PUT /api/memorials/:id/media/order  — save drag-and-drop order
mediaRouter.put('/media/order', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id);
  const { ids } = z.object({ ids: z.array(z.uuid()).max(2000) }).parse(req.body);
  await transaction(async (db) => {
    for (let i = 0; i < ids.length; i++) {
      await db.query(`UPDATE media SET sort_order = $3 WHERE id = $1 AND memorial_id = $2`, [ids[i], memorialId, i]);
    }
  });
  res.status(204).end();
});

// PATCH /api/memorials/:id/media/:mediaId  — edit caption, date, chapter
mediaRouter.patch('/media/:mediaId', async (req, res) => {
  const memorialId = idParam(req);
  const mediaId = idParam(req, 'mediaId');
  await requireRole(memorialId, req.user!.id);
  const body = z.object({ ...details, sortOrder: z.number().int().optional() }).parse(req.body);
  await checkAttachments(memorialId, body);

  const cols: string[] = [];
  const values: unknown[] = [];
  for (const [field, column] of Object.entries(DETAIL_COLUMNS)) {
    if ((body as any)[field] !== undefined) {
      cols.push(column);
      values.push((body as any)[field]);
    }
  }
  if (!cols.length) throw badRequest('Nothing to update');
  const row = await transaction(async (db) => {
    const { rows: [before] } = await db.query(
      `SELECT * FROM media WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL`, [mediaId, memorialId]);
    if (!before) return null;
    // Keep the earlier caption/date so it can be restored from the History tab.
    await saveVersion(db, {
      memorialId, targetType: 'media', before,
      changes: Object.fromEntries(cols.map((c, i) => [c, values[i]])),
      userId: req.user!.id,
    });
    const { rows } = await db.query(
      `UPDATE media SET ${cols.map((c, i) => `${c} = $${i + 3}`).join(', ')}
        WHERE id = $1 AND memorial_id = $2 RETURNING *`,
      [mediaId, memorialId, ...values],
    );
    return rows[0];
  });
  if (!row) throw notFound('Photo or video not found');
  res.json({ media: out(row) });
});

// DELETE /api/memorials/:id/media/:mediaId
mediaRouter.delete('/media/:mediaId', async (req, res) => {
  const memorialId = idParam(req);
  const mediaId = idParam(req, 'mediaId');
  await requireRole(memorialId, req.user!.id);

  // Goes to "recently removed" for 30 days, where an owner can restore it.
  // The file itself stays in storage until then; the daily clean-up deletes it.
  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE media SET deleted_at = now(), deleted_by = $3
        WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NULL RETURNING *`,
      [mediaId, memorialId, req.user!.id],
    );
    if (!rows[0]) throw notFound('Photo or video not found');
    await db.query(`UPDATE memorials SET cover_media_id = NULL WHERE id = $1 AND cover_media_id = $2`, [memorialId, mediaId]);
    await audit(db, { memorialId, userId: req.user!.id, action: 'media.delete', targetType: 'media', targetId: mediaId });
    const what = rows[0].caption ? `the ${rows[0].kind} “${rows[0].caption}”` : `a ${rows[0].kind}`;
    await notifyFamily(db, memorialId, {
      kind: 'item.removed',
      message: `${await nameOf(db, req.user!.id)} removed ${what}. You can restore it for 30 days.`,
      link: manageLink(memorialId, 'history'),
    }, { except: req.user!.id });
  });
  res.status(204).end();
});
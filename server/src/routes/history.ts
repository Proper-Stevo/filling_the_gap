import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { audit, query, transaction } from '../db';
import { badRequest, conflict, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily } from '../notify';
import { mediaUrl } from '../storage';
import { idParam } from '../util';
import { saveVersion, TARGETS, type TargetType } from '../versions';
import { describeItem } from './story';

// The History tab: earlier versions of everything, and things removed in the
// last 30 days. Owners and editors can look; only owners can restore.
//   GET  /api/memorials/:id/history
//   POST /api/memorials/:id/history/versions/:versionId/restore
//   POST /api/memorials/:id/history/removed/:kind/:itemId/restore

export const historyRouter = Router({ mergeParams: true });
historyRouter.use(requireAuth);

const REMOVABLE = ['chapters', 'timeline', 'facts', 'relationships', 'media'] as const;
type Removable = (typeof REMOVABLE)[number];
const KEEP_DAYS = 30;

// A short name for a thing, e.g. "Growing up in Santa Fe", for the history list.
function titleOf(type: TargetType, row: Record<string, any> | undefined) {
  if (!row) return null;
  switch (type) {
    case 'memorial': return 'Their details';
    case 'chapters': return row.title;
    case 'timeline': return row.title;
    case 'facts': return row.label;
    case 'relationships': return row.person_name;
    case 'media': return row.caption || (row.kind === 'photo' ? 'A photo' : `A ${row.kind}`);
  }
}

historyRouter.get('/history', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id);

  const versions = await query(
    `SELECT v.id, v.target_type, v.target_id, v.snapshot, v.changed_fields, v.created_at,
            u.full_name AS changed_by_name
       FROM content_versions v LEFT JOIN users u ON u.id = v.changed_by
      WHERE v.memorial_id = $1
      ORDER BY v.created_at DESC
      LIMIT 150`,
    [memorialId],
  );

  // Look up what each changed thing is called and looks like now.
  const current: Record<string, Record<string, any>> = {};
  for (const type of Object.keys(TARGETS) as TargetType[]) {
    const ids = [...new Set(versions.filter((v) => v.target_type === type).map((v) => v.target_id))];
    if (!ids.length) continue;
    const rows = await query(`SELECT * FROM ${TARGETS[type].table} WHERE id = ANY($1::uuid[])`, [ids]);
    for (const r of rows) current[`${type}:${r.id}`] = r;
  }

  const removed: any[] = [];
  for (const kind of REMOVABLE) {
    const rows = await query(
      `SELECT t.*, u.full_name AS deleted_by_name
         FROM ${TARGETS[kind].table} t LEFT JOIN users u ON u.id = t.deleted_by
        WHERE t.memorial_id = $1 AND t.deleted_at IS NOT NULL
          AND t.deleted_at > now() - interval '${KEEP_DAYS} days'`,
      [memorialId],
    );
    for (const r of rows) {
      removed.push({
        kind,
        id: r.id,
        title: titleOf(kind, r),
        detail: kind === 'chapters' ? r.body : kind === 'timeline' ? r.description : kind === 'facts' ? r.value
          : kind === 'relationships' ? r.relationship : null,
        thumbnailUrl: kind === 'media' && r.kind === 'photo' ? mediaUrl(r.thumbnail_key ?? r.storage_key) : null,
        deletedAt: r.deleted_at,
        deletedByName: r.deleted_by_name,
        purgeAt: new Date(new Date(r.deleted_at).getTime() + KEEP_DAYS * 86400_000).toISOString(),
      });
    }
  }
  removed.sort((a, b) => +new Date(b.deletedAt) - +new Date(a.deletedAt));

  res.json({
    versions: versions.map((v) => {
      const now = current[`${v.target_type}:${v.target_id}`];
      return {
        id: v.id,
        targetType: v.target_type,
        targetId: v.target_id,
        title: titleOf(v.target_type, now) ?? titleOf(v.target_type, v.snapshot) ?? 'Something that no longer exists',
        changedFields: v.changed_fields,
        before: v.snapshot,
        now: now ? Object.fromEntries(v.changed_fields.map((f: string) => [f, now[f] ?? null])) : null,
        targetRemoved: !now || Boolean(now.deleted_at),
        changedByName: v.changed_by_name,
        createdAt: v.created_at,
      };
    }),
    removed,
    keepDays: KEEP_DAYS,
  });
});

// Put an earlier version back. The version being replaced is saved too, so
// restoring can always be undone.
historyRouter.post('/history/versions/:versionId/restore', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id, ['owner']);
  const versionId = z.coerce.number().int().positive().parse(req.params.versionId);

  await transaction(async (db) => {
    const { rows: [v] } = await db.query(
      `SELECT * FROM content_versions WHERE id = $1 AND memorial_id = $2`, [versionId, memorialId]);
    if (!v) throw notFound('That version was not found');
    const type = v.target_type as TargetType;
    const { table, columns } = TARGETS[type];

    const { rows: [target] } = await db.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [v.target_id]);
    if (!target || target.deleted_at) {
      throw conflict('That item has been removed. Restore it from Recently removed first.');
    }
    const fields = (v.changed_fields as string[]).filter((f) => columns.includes(f));
    if (!fields.length) throw badRequest('Nothing to restore');

    await saveVersion(db, {
      memorialId, targetType: type, before: target,
      changes: Object.fromEntries(fields.map((f) => [f, v.snapshot[f]])),
      userId: req.user!.id,
    });
    await db.query(
      `UPDATE ${table} SET ${fields.map((f, i) => `${f} = $${i + 2}`).join(', ')} WHERE id = $1`,
      [v.target_id, ...fields.map((f) => v.snapshot[f])],
    );
    await audit(db, { memorialId, userId: req.user!.id, action: 'history.restore_version', targetType: type, targetId: v.target_id, details: { versionId } });
    await notifyFamily(db, memorialId, {
      kind: 'history.restored',
      message: `${await nameOf(db, req.user!.id)} restored an earlier version of ${type === 'memorial' ? 'the details' : describeItem(type, { ...target, ...v.snapshot })}.`,
      link: manageLink(memorialId, 'history'),
    }, { except: req.user!.id });
  });
  res.json({ ok: true });
});

// Bring back something removed in the last 30 days.
historyRouter.post('/history/removed/:kind/:itemId/restore', async (req, res) => {
  const memorialId = idParam(req);
  const itemId = idParam(req, 'itemId');
  await requireRole(memorialId, req.user!.id, ['owner']);
  const kind = z.enum(REMOVABLE).parse(req.params.kind) as Removable;

  await transaction(async (db) => {
    const { rows } = await db.query(
      `UPDATE ${TARGETS[kind].table} SET deleted_at = NULL, deleted_by = NULL
        WHERE id = $1 AND memorial_id = $2 AND deleted_at IS NOT NULL
          AND deleted_at > now() - interval '${KEEP_DAYS} days'
        RETURNING *`,
      [itemId, memorialId],
    );
    if (!rows[0]) throw notFound('That item was not found, or it was removed more than 30 days ago');
    await audit(db, { memorialId, userId: req.user!.id, action: `${kind}.restore`, targetType: kind, targetId: itemId });
    await notifyFamily(db, memorialId, {
      kind: 'history.restored',
      message: `${await nameOf(db, req.user!.id)} restored ${describeItem(kind, rows[0])}.`,
      link: manageLink(memorialId, kind === 'media' ? 'photos' : 'story'),
    }, { except: req.user!.id });
  });
  res.json({ ok: true });
});
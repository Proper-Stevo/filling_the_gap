import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { audit, pool, query, queryOne } from '../db';
import { forbidden, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily } from '../notify';
import { camel, camelAll, idParam } from '../util';

// If the owners turned on "only owners approve memories", editors can read
// the waiting memories but not approve, turn down or delete them.
async function requireModerator(memorialId: string, userId: string) {
  const role = await requireRole(memorialId, userId);
  if (role === 'editor') {
    const m = await queryOne(`SELECT tributes_owners_only FROM memorials WHERE id = $1`, [memorialId]);
    if (m?.tributes_owners_only) throw forbidden('Only the owners approve memories for this memorial');
  }
}

// The family's side of the guestbook: read memories and approve or reject them.
// Owners and editors can both do this, unless the owners chose "owners only".
export const tributesRouter = Router({ mergeParams: true });
tributesRouter.use(requireAuth);

// GET /api/memorials/:id/tributes?status=pending
tributesRouter.get('/tributes', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id);
  const status = z.enum(['pending', 'approved', 'rejected']).default('pending').parse(req.query.status);
  const rows = await query(
    `SELECT t.id, t.author_name, t.author_email, t.relationship, t.message, t.status,
            t.created_at, t.moderated_at, u.full_name AS moderated_by_name
       FROM tributes t LEFT JOIN users u ON u.id = t.moderated_by
      WHERE t.memorial_id = $1 AND t.status = $2
      ORDER BY t.created_at DESC
      LIMIT 200`,
    [memorialId, status],
  );
  res.json({ tributes: camelAll(rows) });
});

// POST /api/memorials/:id/tributes/:tributeId/approve   (or /reject)
tributesRouter.post('/tributes/:tributeId/:decision', async (req, res) => {
  const memorialId = idParam(req);
  const tributeId = idParam(req, 'tributeId');
  await requireModerator(memorialId, req.user!.id);
  const decision = z.enum(['approve', 'reject']).parse(req.params.decision);
  const status = decision === 'approve' ? 'approved' : 'rejected';

  const row = await queryOne(
    `UPDATE tributes SET status = $3, moderated_by = $4, moderated_at = now()
      WHERE id = $1 AND memorial_id = $2
      RETURNING id, author_name, relationship, message, status, created_at, moderated_at`,
    [tributeId, memorialId, status, req.user!.id],
  );
  if (!row) throw notFound('Memory not found');
  await audit(pool, { memorialId, userId: req.user!.id, action: `tribute.${decision}`, targetType: 'tribute', targetId: tributeId });
  if (decision === 'approve') {
    // Owners hear when a memory goes live on the page.
    await notifyFamily(pool, memorialId, {
      kind: 'tribute.approved',
      message: `${await nameOf(pool, req.user!.id)} approved a memory from ${row.author_name}. It's now on the page.`,
      link: manageLink(memorialId, 'memories'),
    }, { except: req.user!.id });
  }
  res.json({ tribute: camel(row) });
});

// DELETE /api/memorials/:id/tributes/:tributeId  — remove it for good
tributesRouter.delete('/tributes/:tributeId', async (req, res) => {
  const memorialId = idParam(req);
  const tributeId = idParam(req, 'tributeId');
  await requireModerator(memorialId, req.user!.id);
  const row = await queryOne(`DELETE FROM tributes WHERE id = $1 AND memorial_id = $2 RETURNING id`, [tributeId, memorialId]);
  if (!row) throw notFound('Memory not found');
  await audit(pool, { memorialId, userId: req.user!.id, action: 'tribute.delete', targetType: 'tribute', targetId: tributeId });
  res.status(204).end();
});
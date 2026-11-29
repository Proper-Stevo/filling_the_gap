import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { audit, query, queryOne, transaction } from '../db';
import { conflict, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily, notifyUsers } from '../notify';
import { camel, camelAll, idParam, optionalText } from '../util';

// Asking to join a memorial that already exists, instead of making a second
// one for the same person. The owners decide; approved people join as editors.
//   POST /api/memorials/:id/join-requests                 ask to join
//   GET  /api/memorials/:id/join-requests                 waiting requests (owners)
//   POST /api/memorials/:id/join-requests/:reqId/approve  (owners)
//   POST /api/memorials/:id/join-requests/:reqId/decline  (owners)
export const joinRouter = Router({ mergeParams: true });
joinRouter.use(requireAuth);

joinRouter.post('/join-requests', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  const body = z.object({
    relationship: optionalText(80),
    message: optionalText(2000),
  }).parse(req.body ?? {});

  // Only published memorials can be found and joined this way.
  const m = await queryOne(`SELECT id, first_name, last_name FROM public_memorials WHERE id = $1`, [memorialId]);
  if (!m) throw notFound('Memorial not found');
  const member = await queryOne(`SELECT 1 FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, userId]);
  if (member) throw conflict('You are already part of this memorial');

  const request = await transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO join_requests (memorial_id, user_id, relationship, message)
       VALUES ($1, $2, $3, $4) RETURNING id, status, created_at`,
      [memorialId, userId, body.relationship ?? null, body.message ?? null],
    ).catch((err) => {
      if (err.code === '23505') throw conflict('You already asked to join. The family will see your request.');
      throw err;
    });
    await notifyFamily(db, memorialId, {
      kind: 'join.requested',
      message: `${await nameOf(db, userId)}${body.relationship ? ` (${body.relationship})` : ''} asked to help with the memorial for ${m.first_name} ${m.last_name}.`,
      link: manageLink(memorialId, 'family'),
    });
    return rows[0];
  });
  res.status(201).json({
    request: camel(request),
    message: 'Your request was sent. You will be notified when the family responds.',
  });
});

joinRouter.get('/join-requests', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id, ['owner']);
  const rows = await query(
    `SELECT j.id, j.relationship, j.message, j.created_at, u.id AS user_id, u.full_name, u.email
       FROM join_requests j JOIN users u ON u.id = j.user_id
      WHERE j.memorial_id = $1 AND j.status = 'pending'
      ORDER BY j.created_at`,
    [memorialId],
  );
  res.json({ requests: camelAll(rows) });
});

joinRouter.post('/join-requests/:reqId/:decision', async (req, res) => {
  const memorialId = idParam(req);
  const reqId = idParam(req, 'reqId');
  const userId = req.user!.id;
  await requireRole(memorialId, userId, ['owner']);
  const decision = z.enum(['approve', 'decline']).parse(req.params.decision);

  await transaction(async (db) => {
    const { rows: [jr] } = await db.query(
      `SELECT j.*, m.first_name, m.last_name FROM join_requests j JOIN memorials m ON m.id = j.memorial_id
        WHERE j.id = $1 AND j.memorial_id = $2 AND j.status = 'pending' FOR UPDATE OF j`,
      [reqId, memorialId],
    );
    if (!jr) throw notFound('That request was not found or was already answered');

    await db.query(
      `UPDATE join_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`,
      [reqId, decision === 'approve' ? 'approved' : 'declined', userId],
    );
    if (decision === 'approve') {
      await db.query(
        `INSERT INTO memorial_members (memorial_id, user_id, role, relationship, invited_by)
         VALUES ($1, $2, 'editor', $3, $4) ON CONFLICT DO NOTHING`,
        [memorialId, jr.user_id, jr.relationship, userId],
      );
    }
    await audit(db, { memorialId, userId, action: `join.${decision}`, targetType: 'user', targetId: jr.user_id });

    const memorialName = `${jr.first_name} ${jr.last_name}`;
    await notifyUsers(db, memorialId, [jr.user_id], decision === 'approve'
      ? { kind: 'join.approved', message: `You can now help with the memorial for ${memorialName}.`, link: manageLink(memorialId) }
      : { kind: 'join.declined', message: `The family did not add you to the memorial for ${memorialName}.` });
    // Tell the other owner what was decided.
    await notifyFamily(db, memorialId, {
      kind: `join.${decision}`,
      message: `${await nameOf(db, userId)} ${decision === 'approve' ? 'added' : 'declined'} ${await nameOf(db, jr.user_id)}${decision === 'approve' ? ' as an editor' : "'s request to join"}.`,
      link: manageLink(memorialId, 'family'),
    }, { except: userId });
  });
  res.json({ ok: true });
});
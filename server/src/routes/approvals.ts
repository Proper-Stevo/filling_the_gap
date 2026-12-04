import { Router } from 'express';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth';
import { audit, query, transaction } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily, notifyUsers } from '../notify';
import { camel, camelAll, idParam } from '../util';

// Plain-language description of a request, for notifications.
export async function describe(db: Pick<PoolClient, 'query'>, action: string, payload: any) {
  switch (action) {
    case 'delete_memorial': return 'take down the memorial';
    case 'remove_owner': return `remove ${await nameOf(db, payload.userId)} as an owner`;
    case 'transfer_ownership': return `hand ${await nameOf(db, payload.fromUserId)}'s owner role to ${await nameOf(db, payload.toUserId)}`;
    case 'change_slug': return `change the page address to /m/${payload.newSlug}`;
    default: return 'make a change';
  }
}

// Big, permanent actions need BOTH owners to agree:
//   delete_memorial     — take the memorial down
//   remove_owner        — take away someone's owner rights
//   transfer_ownership  — hand one owner's seat to an editor
//   change_slug         — change the page's web address
//
// One owner sends a request, the other approves or rejects it.
// If a memorial has only one owner, that owner's request goes through right away.

export const approvalsRouter = Router({ mergeParams: true });
approvalsRouter.use(requireAuth);

const slugRule = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes').min(3).max(80);

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('delete_memorial'), reason: z.string().max(1000).optional() }),
  z.object({
    action: z.literal('remove_owner'),
    payload: z.object({ userId: z.uuid() }),
    reason: z.string().max(1000).optional(),
  }),
  z.object({
    action: z.literal('transfer_ownership'),
    payload: z.object({ fromUserId: z.uuid(), toUserId: z.uuid() }),
    reason: z.string().max(1000).optional(),
  }),
  z.object({
    action: z.literal('change_slug'),
    payload: z.object({ newSlug: slugRule }),
    reason: z.string().max(1000).optional(),
  }),
]);

async function roleOf(db: PoolClient, memorialId: string, userId: string) {
  const { rows } = await db.query(
    `SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`,
    [memorialId, userId],
  );
  return rows[0]?.role as 'owner' | 'editor' | undefined;
}

// Checks a request still makes sense (people can change while it waits).
export async function validate(db: PoolClient, memorialId: string, action: string, payload: any) {
  if (action === 'remove_owner') {
    if ((await roleOf(db, memorialId, payload.userId)) !== 'owner') {
      throw badRequest('That person is not an owner of this memorial');
    }
  }
  if (action === 'transfer_ownership') {
    if ((await roleOf(db, memorialId, payload.fromUserId)) !== 'owner') {
      throw badRequest('Ownership can only be handed over by a current owner');
    }
    if ((await roleOf(db, memorialId, payload.toUserId)) !== 'editor') {
      throw badRequest('The new owner must already be an editor on this memorial');
    }
  }
  if (action === 'change_slug') {
    const { rows } = await db.query(`SELECT 1 FROM memorials WHERE slug = $1 AND id <> $2`, [payload.newSlug, memorialId]);
    if (rows.length) throw conflict('That web address is already taken');
  }
}

// Carries out an approved action.
export async function execute(db: PoolClient, memorialId: string, action: string, payload: any) {
  switch (action) {
    case 'delete_memorial':
      // Soft delete: hidden right away, data kept for a grace period in case of mistakes.
      await db.query(
        `UPDATE memorials SET deleted_at = now(), status = 'archived', visibility = 'private' WHERE id = $1`,
        [memorialId],
      );
      break;
    case 'remove_owner':
      await db.query(`DELETE FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, payload.userId]);
      break;
    case 'transfer_ownership':
      // Step the old owner down to editor first, so there are never three owners.
      await db.query(
        `UPDATE memorial_members SET role = 'editor' WHERE memorial_id = $1 AND user_id = $2`,
        [memorialId, payload.fromUserId],
      );
      await db.query(
        `UPDATE memorial_members SET role = 'owner' WHERE memorial_id = $1 AND user_id = $2`,
        [memorialId, payload.toUserId],
      );
      break;
    case 'change_slug':
      await db.query(`UPDATE memorials SET slug = $2 WHERE id = $1`, [memorialId, payload.newSlug]);
      break;
  }
}

// Load a request and lock it so two people can't act on it at the same moment.
async function lockRequest(db: PoolClient, memorialId: string, approvalId: string) {
  const { rows } = await db.query(
    `SELECT * FROM owner_approvals WHERE id = $1 AND memorial_id = $2 FOR UPDATE`,
    [approvalId, memorialId],
  );
  const request = rows[0];
  if (!request) throw notFound('Request not found');
  if (request.status === 'pending' && new Date(request.expires_at) < new Date()) {
    await db.query(`UPDATE owner_approvals SET status = 'expired' WHERE id = $1`, [approvalId]);
    throw conflict('This request has expired. Send a new one if it is still needed.');
  }
  if (request.status !== 'pending') throw conflict(`This request is already ${request.status}`);
  return request;
}

// POST /api/memorials/:id/approvals  — ask the other owner to agree
approvalsRouter.post('/', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  await requireRole(memorialId, userId, ['owner']);
  const body = requestSchema.parse(req.body);
  const payload = 'payload' in body ? body.payload : {};

  const result = await transaction(async (db) => {
    // Lock the memorial's owner list while we decide.
    const { rows: owners } = await db.query(
      `SELECT user_id FROM memorial_members WHERE memorial_id = $1 AND role = 'owner' FOR UPDATE`,
      [memorialId],
    );
    await validate(db, memorialId, body.action, payload);

    if (body.action === 'remove_owner' && owners.length === 1) {
      throw conflict('A memorial must keep at least one owner. Add a co-owner first.');
    }

    // Close out any stale pending request of the same kind before opening a new one.
    await db.query(
      `UPDATE owner_approvals SET status = 'expired'
        WHERE memorial_id = $1 AND action = $2 AND status = 'pending' AND expires_at < now()`,
      [memorialId, body.action],
    );

    const soleOwner = owners.length === 1;
    const { rows } = await db.query(
      `INSERT INTO owner_approvals (memorial_id, action, payload, reason, requested_by, status, executed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        memorialId, body.action, payload, body.reason ?? null, userId,
        soleOwner ? 'executed' : 'pending',
        soleOwner ? new Date() : null,
      ],
    );
    if (soleOwner) await execute(db, memorialId, body.action, payload);

    await audit(db, {
      memorialId, userId,
      action: soleOwner ? `approval.executed.${body.action}` : `approval.requested.${body.action}`,
      targetType: 'approval', targetId: rows[0].id, details: payload,
    });
    if (!soleOwner) {
      await notifyFamily(db, memorialId, {
        kind: 'approval.requested',
        message: `${await nameOf(db, userId)} is asking you to agree to ${await describe(db, body.action, payload)}.`,
        link: manageLink(memorialId, 'family'),
      }, { except: userId });
    }
    return rows[0];
  }).catch((err) => {
    if (err.code === '23505' && err.constraint === 'owner_approvals_one_pending') {
      throw conflict('There is already a request like this waiting for the other owner');
    }
    throw err;
  });

  res.status(201).json({
    approval: camel(result),
    message: result.status === 'executed'
      ? 'Done. You are the only owner, so no second approval was needed.'
      : 'Request sent. The other owner needs to approve it.',
  });
});

// GET /api/memorials/:id/approvals  — recent requests (owners only)
approvalsRouter.get('/', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id, ['owner']);
  // Tidy up anything that ran out of time.
  await query(
    `UPDATE owner_approvals SET status = 'expired'
      WHERE memorial_id = $1 AND status = 'pending' AND expires_at < now()`,
    [memorialId],
  );
  const rows = await query(
    `SELECT a.*, ru.full_name AS requested_by_name, du.full_name AS decided_by_name
       FROM owner_approvals a
       JOIN users ru ON ru.id = a.requested_by
       LEFT JOIN users du ON du.id = a.decided_by
      WHERE a.memorial_id = $1
      ORDER BY a.requested_at DESC
      LIMIT 50`,
    [memorialId],
  );
  res.json({ approvals: camelAll(rows) });
});

// POST /api/memorials/:id/approvals/:approvalId/approve  — the OTHER owner agrees
approvalsRouter.post('/:approvalId/approve', async (req, res) => {
  const memorialId = idParam(req);
  const approvalId = idParam(req, 'approvalId');
  const userId = req.user!.id;
  await requireRole(memorialId, userId, ['owner']);

  const result = await transaction(async (db) => {
    const request = await lockRequest(db, memorialId, approvalId);
    if (request.requested_by === userId) {
      throw forbidden('You cannot approve your own request. The other owner has to approve it.');
    }
    await validate(db, memorialId, request.action, request.payload);

    await db.query(
      `UPDATE owner_approvals SET status = 'approved', decided_by = $2, decided_at = now() WHERE id = $1`,
      [approvalId, userId],
    );
    await execute(db, memorialId, request.action, request.payload);
    const { rows } = await db.query(
      `UPDATE owner_approvals SET status = 'executed', executed_at = now() WHERE id = $1 RETURNING *`,
      [approvalId],
    );
    await audit(db, {
      memorialId, userId, action: `approval.executed.${request.action}`,
      targetType: 'approval', targetId: approvalId, details: request.payload,
    });
    await notifyUsers(db, memorialId, [request.requested_by], {
      kind: 'approval.approved',
      message: `${await nameOf(db, userId)} agreed to ${await describe(db, request.action, request.payload)}. It's done.`,
      link: request.action === 'delete_memorial' ? '/family' : manageLink(memorialId),
    });
    return rows[0];
  });
  res.json({ approval: camel(result) });
});

// POST /api/memorials/:id/approvals/:approvalId/reject  — the other owner says no
approvalsRouter.post('/:approvalId/reject', async (req, res) => {
  const memorialId = idParam(req);
  const approvalId = idParam(req, 'approvalId');
  const userId = req.user!.id;
  await requireRole(memorialId, userId, ['owner']);

  const result = await transaction(async (db) => {
    const request = await lockRequest(db, memorialId, approvalId);
    if (request.requested_by === userId) {
      throw forbidden('To withdraw your own request, cancel it instead.');
    }
    const { rows } = await db.query(
      `UPDATE owner_approvals SET status = 'rejected', decided_by = $2, decided_at = now()
        WHERE id = $1 RETURNING *`,
      [approvalId, userId],
    );
    await audit(db, { memorialId, userId, action: `approval.rejected.${request.action}`, targetType: 'approval', targetId: approvalId });
    await notifyUsers(db, memorialId, [request.requested_by], {
      kind: 'approval.rejected',
      message: `${await nameOf(db, userId)} did not agree to ${await describe(db, request.action, request.payload)}.`,
      link: manageLink(memorialId, 'family'),
    });
    return rows[0];
  });
  res.json({ approval: camel(result) });
});

// POST /api/memorials/:id/approvals/:approvalId/cancel  — withdraw your own request
approvalsRouter.post('/:approvalId/cancel', async (req, res) => {
  const memorialId = idParam(req);
  const approvalId = idParam(req, 'approvalId');
  const userId = req.user!.id;
  await requireRole(memorialId, userId, ['owner']);

  const result = await transaction(async (db) => {
    const request = await lockRequest(db, memorialId, approvalId);
    if (request.requested_by !== userId) throw forbidden('Only the person who sent this request can cancel it');
    const { rows } = await db.query(
      `UPDATE owner_approvals SET status = 'cancelled' WHERE id = $1 RETURNING *`,
      [approvalId],
    );
    await audit(db, { memorialId, userId, action: `approval.cancelled.${request.action}`, targetType: 'approval', targetId: approvalId });
    return rows[0];
  });
  res.json({ approval: camel(result) });
});
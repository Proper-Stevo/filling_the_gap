import { Router } from 'express';
import { PoolClient } from 'pg';
import { z } from 'zod';
import { requireStaff } from '../auth';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, conflict, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily, notifyUsers } from '../notify';
import { signedDownloadUrl } from '../storage';
import { addCaseEvent } from '../support';
import { camel, camelAll, idParam } from '../util';
import { describe, execute, validate } from './approvals';

// Site support: the queue of cases and the tools to settle them.
// Only site staff (users.site_role) can use these.
//   GET  /api/admin/cases?status=open|closed
//   GET  /api/admin/cases/:caseId
//   POST /api/admin/cases/:caseId/notes     { body }
//   POST /api/admin/cases/:caseId/actions   see actionSchema
//   POST /api/admin/cases/:caseId/close     { status, outcome }
//   POST /api/admin/cases/:caseId/reopen
export const adminRouter = Router();
adminRouter.use(requireStaff);

adminRouter.get('/cases', async (req, res) => {
  const closed = req.query.status === 'closed';
  const rows = await query(
    `SELECT c.id, c.kind, c.status, c.reason, c.created_at, c.closed_at,
            m.id AS memorial_id, m.first_name, m.last_name, m.slug,
            COALESCE(u.full_name, c.contact_name, 'A visitor') AS opened_by_name,
            (SELECT count(*)::int FROM case_files f WHERE f.case_id = c.id AND f.upload_complete) AS file_count
       FROM support_cases c
       JOIN memorials m ON m.id = c.memorial_id
       LEFT JOIN users u ON u.id = c.opened_by
      WHERE (c.status = 'open') <> $1
      ORDER BY ${closed ? 'c.closed_at DESC' : 'c.created_at'}
      LIMIT 200`,
    [closed],
  );
  res.json({ cases: camelAll(rows) });
});

async function loadCase(caseId: string) {
  const c = await queryOne(
    `SELECT c.*, ou.full_name AS opened_by_name, ou.email AS opened_by_email,
            au.full_name AS about_user_name, cu.full_name AS closed_by_name
       FROM support_cases c
       LEFT JOIN users ou ON ou.id = c.opened_by
       LEFT JOIN users au ON au.id = c.about_user_id
       LEFT JOIN users cu ON cu.id = c.closed_by
      WHERE c.id = $1`,
    [caseId],
  );
  if (!c) throw notFound('Case not found');
  return c;
}

adminRouter.get('/cases/:caseId', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const c = await loadCase(caseId);
  const memorialId = c.memorial_id;

  const [memorial, members, successors, approvals, files, events, otherCases, activity] = await Promise.all([
    queryOne(
      `SELECT id, slug, first_name, last_name, birth_date, death_date, status, visibility,
              hidden_at, hidden_reason, deleted_at, created_at
         FROM memorials WHERE id = $1`,
      [memorialId],
    ),
    query(
      `SELECT u.id AS user_id, u.full_name, u.email, u.last_login_at, mm.role, mm.relationship, mm.joined_at
         FROM memorial_members mm JOIN users u ON u.id = mm.user_id
        WHERE mm.memorial_id = $1 ORDER BY mm.role, mm.joined_at`,
      [memorialId],
    ),
    query(`SELECT owner_id, successor_id FROM owner_successors WHERE memorial_id = $1`, [memorialId]),
    query(
      `SELECT a.id, a.action, a.payload, a.reason, a.requested_at, u.full_name AS requested_by_name
         FROM owner_approvals a JOIN users u ON u.id = a.requested_by
        WHERE a.memorial_id = $1 AND a.status = 'pending' AND a.expires_at > now()
        ORDER BY a.requested_at`,
      [memorialId],
    ),
    query(
      `SELECT id, storage_key, file_name, mime_type, size_bytes, created_at
         FROM case_files WHERE case_id = $1 AND upload_complete ORDER BY created_at`,
      [caseId],
    ),
    query(
      `SELECT e.id, e.kind, e.body, e.created_at, u.full_name AS user_name
         FROM case_events e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.case_id = $1 ORDER BY e.id`,
      [caseId],
    ),
    query(
      `SELECT id, kind, status, created_at FROM support_cases
        WHERE memorial_id = $1 AND id <> $2 ORDER BY created_at DESC LIMIT 20`,
      [memorialId, caseId],
    ),
    // Recent changes on the memorial, to see who did what.
    query(
      `SELECT a.action, a.created_at, u.full_name AS user_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.memorial_id = $1 ORDER BY a.created_at DESC LIMIT 30`,
      [memorialId],
    ),
  ]);

  const approvalList = [];
  for (const a of approvals) {
    approvalList.push({
      ...camel(a),
      description: await describe(pool, a.action, a.payload),
    });
  }

  res.json({
    case: camel(c),
    memorial: camel(memorial),
    members: camelAll(members),
    successors: camelAll(successors),
    pendingApprovals: approvalList,
    files: await Promise.all(files.map(async (f) => ({
      id: f.id,
      fileName: f.file_name,
      mimeType: f.mime_type,
      sizeBytes: f.size_bytes,
      createdAt: f.created_at,
      url: await signedDownloadUrl(f.storage_key, f.file_name),
    }))),
    events: camelAll(events),
    otherCases: camelAll(otherCases),
    activity: camelAll(activity),
  });
});

adminRouter.post('/cases/:caseId/notes', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const { body } = z.object({ body: z.string().trim().min(1).max(5000) }).parse(req.body);
  await loadCase(caseId);
  await addCaseEvent(pool, caseId, req.user!.id, 'note', body);
  res.status(201).json({ ok: true });
});

// ---------------------------------------------------------------------
//  Actions support can take on a memorial
// ---------------------------------------------------------------------
const actionSchema = z.discriminatedUnion('action', [
  // Make someone an owner. If the memorial already has two owners, say whose
  // seat they take; that person becomes an editor or leaves the memorial.
  z.object({
    action: z.literal('make_owner'),
    userId: z.uuid(),
    replaceUserId: z.uuid().optional(),
    keepReplacedAsEditor: z.boolean().default(true),
  }),
  // Take away someone's owner role. The memorial must keep one owner.
  z.object({ action: z.literal('remove_owner'), userId: z.uuid(), keepAsEditor: z.boolean().default(true) }),
  // Carry out a request the other owner never answered.
  z.object({ action: z.literal('approve_request'), approvalId: z.uuid() }),
  // Take the page off the site while a report is looked at, or put it back.
  z.object({ action: z.literal('hide'), reason: z.string().trim().min(3).max(500) }),
  z.object({ action: z.literal('unhide') }),
]);
type Action = z.infer<typeof actionSchema>;

async function memberRole(db: PoolClient, memorialId: string, userId: string) {
  const { rows } = await db.query(
    `SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2 FOR UPDATE`,
    [memorialId, userId],
  );
  return rows[0]?.role as 'owner' | 'editor' | undefined;
}

async function stepDown(db: PoolClient, memorialId: string, userId: string, keepAsEditor: boolean) {
  if (keepAsEditor) {
    await db.query(`UPDATE memorial_members SET role = 'editor' WHERE memorial_id = $1 AND user_id = $2`, [memorialId, userId]);
  } else {
    await db.query(`DELETE FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, userId]);
  }
}

// Does the action. Returns a sentence for the case history.
async function runAction(db: PoolClient, staffId: string, c: any, a: Action, memorialName: string): Promise<string> {
  const memorialId = c.memorial_id;
  const link = manageLink(memorialId, 'family');

  switch (a.action) {
    case 'make_owner': {
      const { rows: [user] } = await db.query(`SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL`, [a.userId]);
      if (!user) throw notFound('That person was not found');
      // Lock the owner list while it changes.
      const { rows: owners } = await db.query(
        `SELECT user_id FROM memorial_members WHERE memorial_id = $1 AND role = 'owner' FOR UPDATE`,
        [memorialId],
      );
      if (owners.some((o) => o.user_id === a.userId)) throw conflict('That person is already an owner');
      if (a.replaceUserId && !owners.some((o) => o.user_id === a.replaceUserId)) {
        throw badRequest('The person being replaced is not an owner');
      }
      if (!a.replaceUserId && owners.length >= 2) {
        throw conflict('This memorial already has two owners. Choose whose place the new owner takes.');
      }

      const promote = async () => {
        await db.query(
          `INSERT INTO memorial_members (memorial_id, user_id, role, relationship, invited_by)
           VALUES ($1, $2, 'owner', $3, $4)
           ON CONFLICT (memorial_id, user_id) DO UPDATE SET role = 'owner'`,
          [memorialId, a.userId, a.userId === c.opened_by ? c.relationship : null, staffId],
        );
      };
      // Keep within the one-to-two owner rule at every step.
      if (a.replaceUserId && owners.length === 1) {
        await promote();
        await stepDown(db, memorialId, a.replaceUserId, a.keepReplacedAsEditor);
      } else {
        if (a.replaceUserId) await stepDown(db, memorialId, a.replaceUserId, a.keepReplacedAsEditor);
        await promote();
      }

      const newName = await nameOf(db, a.userId);
      await notifyUsers(db, memorialId, [a.userId], {
        kind: 'support.made_owner',
        message: `After a review, site support made you an owner of the memorial for ${memorialName}.`,
        link: manageLink(memorialId),
      });
      if (a.replaceUserId) {
        await notifyUsers(db, memorialId, [a.replaceUserId], {
          kind: 'support.removed_owner',
          message: `After a review, site support gave your owner role on the memorial for ${memorialName} to ${newName}.${a.keepReplacedAsEditor ? ' You can still help as an editor.' : ''}`,
          link: a.keepReplacedAsEditor ? link : undefined,
        });
      }
      await notifyFamily(db, memorialId, {
        kind: 'support.owner_changed',
        message: `Site support made ${newName} an owner of the memorial for ${memorialName}.`,
        link,
      }, { except: a.userId });
      const replaced = a.replaceUserId ? await nameOf(db, a.replaceUserId) : null;
      return `Made ${newName} an owner${replaced ? `, in place of ${replaced} (${a.keepReplacedAsEditor ? 'now an editor' : 'removed from the memorial'})` : ''}.`;
    }

    case 'remove_owner': {
      if ((await memberRole(db, memorialId, a.userId)) !== 'owner') throw badRequest('That person is not an owner');
      await stepDown(db, memorialId, a.userId, a.keepAsEditor);
      const name = await nameOf(db, a.userId);
      await notifyUsers(db, memorialId, [a.userId], {
        kind: 'support.removed_owner',
        message: `After a review, site support removed your owner role on the memorial for ${memorialName}.${a.keepAsEditor ? ' You can still help as an editor.' : ''}`,
        link: a.keepAsEditor ? link : undefined,
      });
      await notifyFamily(db, memorialId, {
        kind: 'support.owner_changed',
        message: `Site support removed ${name} as an owner of the memorial for ${memorialName}.`,
        link,
      });
      return `Removed ${name} as an owner (${a.keepAsEditor ? 'now an editor' : 'removed from the memorial'}).`;
    }

    case 'approve_request': {
      const { rows: [r] } = await db.query(
        `SELECT * FROM owner_approvals WHERE id = $1 AND memorial_id = $2 AND status = 'pending' AND expires_at > now() FOR UPDATE`,
        [a.approvalId, memorialId],
      );
      if (!r) throw notFound('That request is no longer waiting');
      await validate(db, memorialId, r.action, r.payload);
      const what = await describe(db, r.action, r.payload); // before it runs, while names still apply
      await execute(db, memorialId, r.action, r.payload);
      // No owner decided this one, so decided_by stays empty.
      await db.query(`UPDATE owner_approvals SET status = 'executed', executed_at = now() WHERE id = $1`, [r.id]);
      await notifyFamily(db, memorialId, {
        kind: 'support.request_approved',
        message: `Site support approved the request to ${what}, because it went unanswered. It's done.`,
        link: r.action === 'delete_memorial' ? '/family' : link,
      });
      return `Approved the waiting request to ${what}.`;
    }

    case 'hide': {
      const { rowCount } = await db.query(
        `UPDATE memorials SET hidden_at = now(), hidden_reason = $2, hidden_by = $3 WHERE id = $1 AND hidden_at IS NULL`,
        [memorialId, a.reason, staffId],
      );
      if (!rowCount) throw conflict('The page is already hidden');
      await notifyFamily(db, memorialId, {
        kind: 'support.hidden',
        message: `Site support hid the memorial for ${memorialName} from visitors while they look into a concern: ${a.reason}`,
        link: manageLink(memorialId),
      }, { includeEditors: true });
      return `Hid the page from visitors: ${a.reason}`;
    }

    case 'unhide': {
      const { rowCount } = await db.query(
        `UPDATE memorials SET hidden_at = NULL, hidden_reason = NULL, hidden_by = NULL WHERE id = $1 AND hidden_at IS NOT NULL`,
        [memorialId],
      );
      if (!rowCount) throw conflict('The page is not hidden');
      await notifyFamily(db, memorialId, {
        kind: 'support.unhidden',
        message: `The memorial for ${memorialName} is back on the site.`,
        link: manageLink(memorialId),
      }, { includeEditors: true });
      return 'Put the page back on the site.';
    }
  }
}

adminRouter.post('/cases/:caseId/actions', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const staffId = req.user!.id;
  const action = actionSchema.parse(req.body);

  const done = await transaction(async (db) => {
    const { rows: [c] } = await db.query(`SELECT * FROM support_cases WHERE id = $1 FOR UPDATE`, [caseId]);
    if (!c) throw notFound('Case not found');
    if (c.status !== 'open') throw conflict('Reopen the case before acting on it');
    const { rows: [m] } = await db.query(
      `SELECT first_name, last_name FROM memorials WHERE id = $1 AND deleted_at IS NULL`,
      [c.memorial_id],
    );
    if (!m) throw conflict('This memorial has been taken down');

    const sentence = await runAction(db, staffId, c, action, `${m.first_name} ${m.last_name}`);
    await addCaseEvent(db, caseId, staffId, 'action', sentence);
    await audit(db, {
      memorialId: c.memorial_id, userId: staffId, action: `support.${action.action}`,
      targetType: 'case', targetId: caseId, details: action,
    });
    return sentence;
  });
  res.json({ ok: true, done });
});

adminRouter.post('/cases/:caseId/close', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const staffId = req.user!.id;
  const body = z.object({
    status: z.enum(['resolved', 'dismissed']),
    outcome: z.string().trim().max(2000).optional(),
  }).parse(req.body);

  await transaction(async (db) => {
    const { rows: [c] } = await db.query(
      `UPDATE support_cases SET status = $2, outcome = $3, closed_by = $4, closed_at = now()
        WHERE id = $1 AND status = 'open' RETURNING *`,
      [caseId, body.status, body.outcome || null, staffId],
    );
    if (!c) throw conflict('This case is already closed');
    await addCaseEvent(db, caseId, staffId, 'closed',
      `${body.status === 'resolved' ? 'Resolved' : 'Closed without changes'}${body.outcome ? `: ${body.outcome}` : ''}`);
    if (c.opened_by) {
      const { rows: [m] } = await db.query(`SELECT first_name, last_name FROM memorials WHERE id = $1`, [c.memorial_id]);
      await notifyUsers(db, c.memorial_id, [c.opened_by], {
        kind: 'case.closed',
        message: `Site support ${body.status === 'resolved' ? 'finished' : 'closed'} your request about the memorial for ${m.first_name} ${m.last_name}.${body.outcome ? ` ${body.outcome}` : ''}`,
      });
    }
  });
  res.json({ ok: true });
});

adminRouter.post('/cases/:caseId/reopen', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  await transaction(async (db) => {
    const { rowCount } = await db.query(
      `UPDATE support_cases SET status = 'open', closed_by = NULL, closed_at = NULL WHERE id = $1 AND status <> 'open'`,
      [caseId],
    );
    if (!rowCount) throw conflict('This case is already open');
    await addCaseEvent(db, caseId, req.user!.id, 'reopened', 'Reopened the case');
  });
  res.json({ ok: true });
});
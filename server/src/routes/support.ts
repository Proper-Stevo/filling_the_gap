import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth';
import { config, uploadsEnabled } from '../config';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily, notifyUsers } from '../notify';
import { signedUploadUrl } from '../storage';
import { addCaseEvent, CASE_KINDS, caseLink, notifyStaff, REPORT_REASONS } from '../support';
import { camel, camelAll, hashIp, idParam, optionalText } from '../util';

// Asking site support for help, for when the family can't settle it alone.
//
// Visitors:
//   POST /api/public/memorials/:slug/report        report something on a page
//
// Signed-in people:
//   POST /api/memorials/:id/cases                  open a case (co_owner, successor, next_of_kin)
//   GET  /api/memorials/:id/succession             who my backup is, and who named me
//   PUT  /api/memorials/:id/succession             name my backup (owners)
//   DELETE /api/memorials/:id/succession           remove my backup (owners)
//   GET  /api/cases/mine                           cases I opened
//   POST /api/cases/:caseId/files/upload-url       attach proof
//   POST /api/cases/:caseId/files/:fileId/complete

// ---------------------------------------------------------------------
//  Visitor reports
// ---------------------------------------------------------------------
export const reportRouter = Router();

const reportSchema = z.object({
  reason: z.enum(Object.keys(REPORT_REASONS) as [keyof typeof REPORT_REASONS]),
  message: z.string().trim().min(10, 'Please tell us a little more').max(5000),
  name: optionalText(120),
  email: z.union([z.email().max(254), z.literal('')]).optional(),
  website: z.string().optional(), // hidden field; people leave it empty, bots fill it in
});

reportRouter.post('/memorials/:slug/report', async (req, res) => {
  const m = await queryOne(`SELECT id, first_name, last_name FROM public_memorials WHERE slug = $1`, [req.params.slug]);
  if (!m) throw notFound('This memorial is not available');
  const body = reportSchema.parse(req.body);
  const thanks = { message: 'Thank you. Site support will look at this. The family is not told who reported it.' };
  if (body.website) return res.status(202).json(thanks);

  const ipHash = hashIp(req, config.jwtSecret);
  const recent = await queryOne(
    `SELECT count(*)::int AS n FROM support_cases
      WHERE kind = 'report' AND ip_hash = $1 AND created_at > now() - interval '1 hour'`,
    [ipHash],
  );
  if (recent!.n >= 3) throw new HttpError(429, 'You have sent several reports already. Please try again later.');

  await transaction(async (db) => {
    const { rows: [c] } = await db.query(
      `INSERT INTO support_cases (kind, memorial_id, contact_name, contact_email, reason, message, ip_hash)
       VALUES ('report', $1, $2, $3, $4, $5, $6) RETURNING id`,
      [m.id, body.name ?? null, body.email || null, body.reason, body.message, ipHash],
    );
    await addCaseEvent(db, c.id, null, 'opened', `Visitor reported: ${REPORT_REASONS[body.reason]}`);
    await notifyStaff(db, m.id, `New report on the memorial for ${m.first_name} ${m.last_name}: ${REPORT_REASONS[body.reason].toLowerCase()}.`, caseLink(c.id));
  });
  res.status(202).json(thanks);
});

// ---------------------------------------------------------------------
//  Cases opened by family
// ---------------------------------------------------------------------
export const memorialSupportRouter = Router({ mergeParams: true });
memorialSupportRouter.use(requireAuth);

const caseSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('co_owner'),
    aboutUserId: z.uuid(),
    approvalId: z.uuid().optional(),
    message: z.string().trim().min(10, 'Please explain what is happening').max(5000),
  }),
  z.object({
    kind: z.literal('successor'),
    aboutUserId: z.uuid(),
    message: z.string().trim().min(10, 'Please explain what happened').max(5000),
  }),
  z.object({
    kind: z.literal('next_of_kin'),
    relationship: z.string().trim().min(2, 'Tell us how you are related').max(80),
    message: z.string().trim().min(10, 'Please explain why you should help manage it').max(5000),
  }),
]);

memorialSupportRouter.post('/cases', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  const body = caseSchema.parse(req.body);

  const created = await transaction(async (db) => {
    const { rows: [m] } = await db.query(
      `SELECT id, first_name, last_name, status, visibility FROM memorials WHERE id = $1 AND deleted_at IS NULL`,
      [memorialId],
    );
    if (!m) throw notFound('Memorial not found');
    const { rows: [me] } = await db.query(
      `SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`,
      [memorialId, userId],
    );
    const roleOf = async (id: string) =>
      (await db.query(`SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, id])).rows[0]?.role;

    let aboutUserId: string | null = null;
    let approvalId: string | null = null;
    let relationship: string | null = null;

    if (body.kind === 'co_owner') {
      if (me?.role !== 'owner') throw forbidden('Only an owner can ask for help with a co-owner');
      if (body.aboutUserId === userId || (await roleOf(body.aboutUserId)) !== 'owner') {
        throw badRequest('Choose the other owner of this memorial');
      }
      aboutUserId = body.aboutUserId;
      if (body.approvalId) {
        const { rows } = await db.query(
          `SELECT 1 FROM owner_approvals WHERE id = $1 AND memorial_id = $2 AND requested_by = $3 AND status = 'pending'`,
          [body.approvalId, memorialId, userId],
        );
        if (!rows.length) throw badRequest('That request is no longer waiting for an answer');
        approvalId = body.approvalId;
      }
    }

    if (body.kind === 'successor') {
      const { rows } = await db.query(
        `SELECT 1 FROM owner_successors s
           JOIN memorial_members mm ON mm.memorial_id = s.memorial_id AND mm.user_id = s.owner_id AND mm.role = 'owner'
          WHERE s.memorial_id = $1 AND s.owner_id = $2 AND s.successor_id = $3`,
        [memorialId, body.aboutUserId, userId],
      );
      if (!rows.length) throw forbidden('You are not named as the backup for that owner');
      aboutUserId = body.aboutUserId;
    }

    if (body.kind === 'next_of_kin') {
      if (me?.role === 'owner') throw badRequest('You are already an owner of this memorial');
      const visible = me || (m.status === 'published' && m.visibility !== 'private');
      if (!visible) throw notFound('Memorial not found');
      relationship = body.relationship;
    }

    const { rows: [c] } = await db.query(
      `INSERT INTO support_cases (kind, memorial_id, opened_by, about_user_id, approval_id, relationship, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [body.kind, memorialId, userId, aboutUserId, approvalId, relationship, body.message],
    ).catch((err) => {
      if (err.code === '23505') throw conflict('You already have an open case like this. Support will be in touch.');
      throw err;
    });

    const who = await nameOf(db, userId);
    const name = `${m.first_name} ${m.last_name}`;
    await addCaseEvent(db, c.id, userId, 'opened', `${who} opened the case: ${CASE_KINDS[body.kind]}`);
    await audit(db, { memorialId, userId, action: `case.opened.${body.kind}`, targetType: 'case', targetId: c.id });
    await notifyStaff(db, memorialId, `${who} needs help with the memorial for ${name}: ${CASE_KINDS[body.kind].toLowerCase()}.`, caseLink(c.id));

    // Fairness: the people a case is about hear about it.
    if (body.kind === 'co_owner' || body.kind === 'successor') {
      await notifyUsers(db, memorialId, [aboutUserId!], {
        kind: 'case.about_you',
        message: body.kind === 'co_owner'
          ? `${who} asked site support to step in on the memorial for ${name}, because they could not reach agreement with you. Support may contact you by email.`
          : `${who}, whom you named as your backup, asked site support to hand over your owner role on the memorial for ${name}. If you did not expect this, reply to support when they contact you.`,
        link: manageLink(memorialId, 'family'),
      });
    } else {
      await notifyFamily(db, memorialId, {
        kind: 'case.next_of_kin',
        message: `${who} (${relationship}) asked site support to review who manages the memorial for ${name}. Support may contact you by email.`,
        link: manageLink(memorialId, 'family'),
      }, { except: userId });
    }
    return c;
  });

  res.status(201).json({
    case: camel(created),
    uploadsEnabled,
    message: 'Your request went to site support. You will get a notification when they decide.',
  });
});

// ---------- backups (successors) ----------
memorialSupportRouter.get('/succession', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  const member = await queryOne(`SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, userId]);
  if (!member) throw notFound('Memorial not found');
  const mine = await queryOne(
    `SELECT s.successor_id, u.full_name AS successor_name
       FROM owner_successors s JOIN users u ON u.id = s.successor_id
      WHERE s.memorial_id = $1 AND s.owner_id = $2`,
    [memorialId, userId],
  );
  const namedMe = await query(
    `SELECT s.owner_id, u.full_name AS owner_name,
            u.last_login_at,
            EXISTS (SELECT 1 FROM support_cases c
                     WHERE c.memorial_id = s.memorial_id AND c.opened_by = $2 AND c.kind = 'successor'
                       AND c.about_user_id = s.owner_id AND c.status = 'open') AS case_open
       FROM owner_successors s
       JOIN users u ON u.id = s.owner_id
       JOIN memorial_members mm ON mm.memorial_id = s.memorial_id AND mm.user_id = s.owner_id AND mm.role = 'owner'
      WHERE s.memorial_id = $1 AND s.successor_id = $2`,
    [memorialId, userId],
  );
  res.json({
    mySuccessor: mine ? { userId: mine.successor_id, fullName: mine.successor_name } : null,
    namedMe: camelAll(namedMe),
  });
});

memorialSupportRouter.put('/succession', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  const { successorId } = z.object({ successorId: z.uuid() }).parse(req.body);
  if (successorId === userId) throw badRequest('Choose someone other than yourself');

  await transaction(async (db) => {
    const { rows } = await db.query(
      `SELECT user_id, role FROM memorial_members WHERE memorial_id = $1 AND user_id = ANY($2::uuid[])`,
      [memorialId, [userId, successorId]],
    );
    if (rows.find((r) => r.user_id === userId)?.role !== 'owner') throw forbidden('Only an owner can name a backup');
    if (!rows.find((r) => r.user_id === successorId)) throw badRequest('Your backup must already help with this memorial');

    await db.query(
      `INSERT INTO owner_successors (memorial_id, owner_id, successor_id) VALUES ($1, $2, $3)
       ON CONFLICT (memorial_id, owner_id) DO UPDATE SET successor_id = EXCLUDED.successor_id, created_at = now()`,
      [memorialId, userId, successorId],
    );
    await audit(db, { memorialId, userId, action: 'successor.named', targetType: 'user', targetId: successorId });
    const { rows: [m] } = await db.query(`SELECT first_name, last_name FROM memorials WHERE id = $1`, [memorialId]);
    await notifyUsers(db, memorialId, [successorId], {
      kind: 'successor.named',
      message: `${await nameOf(db, userId)} named you as their backup for the memorial for ${m.first_name} ${m.last_name}. If they ever pass away or can't be reached, you can ask support to hand their owner role to you.`,
      link: manageLink(memorialId, 'family'),
    });
  });
  res.json({ ok: true });
});

memorialSupportRouter.delete('/succession', async (req, res) => {
  const memorialId = idParam(req);
  const userId = req.user!.id;
  await query(`DELETE FROM owner_successors WHERE memorial_id = $1 AND owner_id = $2`, [memorialId, userId]);
  await audit(pool, { memorialId, userId, action: 'successor.removed' });
  res.status(204).end();
});

// ---------------------------------------------------------------------
//  My cases and proof files
// ---------------------------------------------------------------------
export const casesRouter = Router();
casesRouter.use(requireAuth);

casesRouter.get('/mine', async (req, res) => {
  const rows = await query(
    `SELECT c.id, c.kind, c.status, c.outcome, c.created_at, c.closed_at,
            m.id AS memorial_id, m.first_name, m.last_name
       FROM support_cases c JOIN memorials m ON m.id = c.memorial_id
      WHERE c.opened_by = $1
      ORDER BY c.created_at DESC LIMIT 50`,
    [req.user!.id],
  );
  res.json({ cases: camelAll(rows) });
});

const PROOF_TYPES = /^(image\/(jpeg|png|heic|heif|webp)|application\/pdf)$/;
const PROOF_MAX_BYTES = 20 * 1024 * 1024;
const PROOF_MAX_FILES = 5;

async function myOpenCase(caseId: string, userId: string) {
  const c = await queryOne(`SELECT id, status FROM support_cases WHERE id = $1 AND opened_by = $2`, [caseId, userId]);
  if (!c) throw notFound('Case not found');
  if (c.status !== 'open') throw conflict('This case is closed');
  return c;
}

casesRouter.post('/:caseId/files/upload-url', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const userId = req.user!.id;
  if (!uploadsEnabled) throw new HttpError(503, 'File uploads are not set up yet. Describe your proof in the message instead.');
  await myOpenCase(caseId, userId);
  const body = z.object({
    fileName: z.string().trim().min(1).max(200),
    mimeType: z.string().regex(PROOF_TYPES, 'Attach a photo (JPG, PNG, HEIC) or a PDF'),
    sizeBytes: z.number().int().positive().max(PROOF_MAX_BYTES, 'Files can be up to 20 MB'),
  }).parse(req.body);

  const count = await queryOne(`SELECT count(*)::int AS n FROM case_files WHERE case_id = $1`, [caseId]);
  if (count!.n >= PROOF_MAX_FILES) throw conflict(`You can attach up to ${PROOF_MAX_FILES} files`);

  const fileId = crypto.randomUUID();
  const key = `cases/${caseId}/${fileId}`;
  await query(
    `INSERT INTO case_files (id, case_id, storage_key, file_name, mime_type, size_bytes, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [fileId, caseId, key, body.fileName, body.mimeType, body.sizeBytes, userId],
  );
  const url = await signedUploadUrl(key, body.mimeType, config.s3.privateBucket);
  res.status(201).json({ fileId, upload: { url, method: 'PUT', headers: { 'Content-Type': body.mimeType } } });
});

casesRouter.post('/:caseId/files/:fileId/complete', async (req, res) => {
  const caseId = idParam(req, 'caseId');
  const fileId = idParam(req, 'fileId');
  const userId = req.user!.id;
  await myOpenCase(caseId, userId);
  const file = await queryOne(
    `UPDATE case_files SET upload_complete = true WHERE id = $1 AND case_id = $2 RETURNING file_name`,
    [fileId, caseId],
  );
  if (!file) throw notFound('File not found');
  await addCaseEvent(pool, caseId, userId, 'file', `Attached ${file.file_name}`);
  res.json({ ok: true });
});
import { Router } from 'express';
import { z } from 'zod';
import { hashToken, makeOneTimeToken, requireAuth, requireRole } from '../auth';
import { config } from '../config';
import { audit, pool, query, queryOne, transaction } from '../db';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { manageLink, nameOf, notifyFamily, notifyUsers } from '../notify';
import { camel, camelAll, idParam, optionalText } from '../util';

// ---------------------------------------------------------------------
//  /api/memorials/:id/...   (members and invitations of one memorial)
// ---------------------------------------------------------------------
export const membersRouter = Router({ mergeParams: true });
membersRouter.use(requireAuth);

const ownerCount = async (memorialId: string) =>
  (await queryOne(
    `SELECT count(*)::int AS n FROM memorial_members WHERE memorial_id = $1 AND role = 'owner'`,
    [memorialId],
  ))!.n as number;

const inviteSchema = z.object({
  email: z.email().max(254),
  role: z.enum(['owner', 'editor']),
  relationship: optionalText(80),
});

// POST /api/memorials/:id/invitations  — invite a co-owner or an editor (owners only)
membersRouter.post('/invitations', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id, ['owner']);
  const body = inviteSchema.parse(req.body);

  if (body.role === 'owner' && (await ownerCount(memorialId)) >= 2) {
    throw conflict('This memorial already has two owners');
  }
  const alreadyMember = await queryOne(
    `SELECT 1 FROM memorial_members mm JOIN users u ON u.id = mm.user_id
      WHERE mm.memorial_id = $1 AND u.email = $2`,
    [memorialId, body.email],
  );
  if (alreadyMember) throw conflict('That person is already part of this memorial');

  const token = makeOneTimeToken();
  const invite = await transaction(async (db) => {
    // Replace any older open invite to the same email.
    await db.query(
      `UPDATE invitations SET revoked_at = now()
        WHERE memorial_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL`,
      [memorialId, body.email],
    );
    const { rows } = await db.query(
      `INSERT INTO invitations (memorial_id, email, role, relationship, token_hash, invited_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, role, relationship, expires_at, created_at`,
      [memorialId, body.email, body.role, body.relationship ?? null, token.hash, req.user!.id],
    );
    await audit(db, {
      memorialId, userId: req.user!.id, action: 'invite.create',
      targetType: 'invitation', targetId: rows[0].id, details: { email: body.email, role: body.role },
    });
    return rows[0];
  });

  // TODO: email this link once an email service is set up.
  // For now the website shows it so the owner can text or email it themselves.
  res.status(201).json({
    invitation: camel(invite),
    inviteLink: `${config.appUrl}/invite/${token.raw}`,
  });
});

// GET /api/memorials/:id/invitations  — open invitations (owners only)
membersRouter.get('/invitations', async (req, res) => {
  const memorialId = idParam(req);
  await requireRole(memorialId, req.user!.id, ['owner']);
  const rows = await query(
    `SELECT id, email, role, relationship, expires_at, created_at
       FROM invitations
      WHERE memorial_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC`,
    [memorialId],
  );
  res.json({ invitations: camelAll(rows) });
});

// DELETE /api/memorials/:id/invitations/:inviteId  — cancel an invitation (owners only)
membersRouter.delete('/invitations/:inviteId', async (req, res) => {
  const memorialId = idParam(req);
  const inviteId = idParam(req, 'inviteId');
  await requireRole(memorialId, req.user!.id, ['owner']);
  const row = await queryOne(
    `UPDATE invitations SET revoked_at = now()
      WHERE id = $1 AND memorial_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL
      RETURNING id`,
    [inviteId, memorialId],
  );
  if (!row) throw notFound('Invitation not found');
  res.status(204).end();
});

const memberUpdateSchema = z.object({
  role: z.enum(['owner', 'editor']).optional(),
  relationship: optionalText(80),
});

// PATCH /api/memorials/:id/members/:userId  — promote an editor to co-owner,
// or change how they're related (owners only).
// Taking owner rights AWAY needs both owners: use the approvals routes.
membersRouter.patch('/members/:userId', async (req, res) => {
  const memorialId = idParam(req);
  const targetId = idParam(req, 'userId');
  await requireRole(memorialId, req.user!.id, ['owner']);
  const body = memberUpdateSchema.parse(req.body);

  const member = await queryOne(
    `SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`,
    [memorialId, targetId],
  );
  if (!member) throw notFound('Member not found');
  if (member.role === 'owner' && body.role === 'editor') {
    throw forbidden('Removing owner rights needs both owners to agree. Send a "remove owner" request instead.');
  }

  const row = await queryOne(
    `UPDATE memorial_members
        SET role = COALESCE($3, role),
            relationship = CASE WHEN $4::boolean THEN $5 ELSE relationship END
      WHERE memorial_id = $1 AND user_id = $2
      RETURNING user_id, role, relationship`,
    [memorialId, targetId, body.role ?? null, body.relationship !== undefined, body.relationship ?? null],
  );
  await audit(pool, {
    memorialId, userId: req.user!.id, action: 'member.update', targetType: 'user', targetId, details: body,
  });
  if (body.role === 'owner' && member.role !== 'owner') {
    await notifyUsers(pool, memorialId, [targetId], {
      kind: 'member.promoted',
      message: `${await nameOf(pool, req.user!.id)} made you a co-owner of a memorial you help with.`,
      link: manageLink(memorialId),
    });
  }
  res.json({ member: camel(row) });
});

// DELETE /api/memorials/:id/members/:userId  — remove an editor (owners),
// or leave a memorial you edit (yourself). Owners are removed through approvals.
membersRouter.delete('/members/:userId', async (req, res) => {
  const memorialId = idParam(req);
  const targetId = idParam(req, 'userId');
  const myRole = await requireRole(memorialId, req.user!.id);

  const member = await queryOne(
    `SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`,
    [memorialId, targetId],
  );
  if (!member) throw notFound('Member not found');
  if (member.role === 'owner') {
    throw forbidden('Removing an owner needs both owners to agree. Send a "remove owner" request instead.');
  }
  if (myRole !== 'owner' && targetId !== req.user!.id) throw forbidden('Only an owner can remove editors');

  await transaction(async (db) => {
    await db.query(`DELETE FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, targetId]);
    await audit(db, { memorialId, userId: req.user!.id, action: 'member.remove', targetType: 'user', targetId });
    const { rows: [m] } = await db.query(`SELECT first_name, last_name FROM memorials WHERE id = $1`, [memorialId]);
    const memorialName = `${m.first_name} ${m.last_name}`;
    const actor = await nameOf(db, req.user!.id);
    if (targetId === req.user!.id) {
      // Someone left on their own
      await notifyFamily(db, memorialId, {
        kind: 'member.left', message: `${actor} stopped helping with the memorial for ${memorialName}.`,
        link: manageLink(memorialId, 'family'),
      }, { except: targetId });
    } else {
      // An owner removed an editor: tell the person removed and the other owner.
      await notifyUsers(db, memorialId, [targetId], {
        kind: 'member.removed', message: `${actor} removed you from the memorial for ${memorialName}.`,
      });
      await notifyFamily(db, memorialId, {
        kind: 'member.removed', message: `${actor} removed ${await nameOf(db, targetId)} as an editor.`,
        link: manageLink(memorialId, 'family'),
      }, { except: req.user!.id });
    }
  });
  res.status(204).end();
});

// ---------------------------------------------------------------------
//  /api/invitations/...   (the person who was invited)
// ---------------------------------------------------------------------
export const invitationsRouter = Router();

async function findOpenInvite(rawToken: string) {
  const invite = await queryOne(
    `SELECT i.*, m.first_name, m.last_name, m.birth_date, m.death_date,
            u.full_name AS invited_by_name
       FROM invitations i
       JOIN memorials m ON m.id = i.memorial_id AND m.deleted_at IS NULL
       JOIN users u ON u.id = i.invited_by
      WHERE i.token_hash = $1`,
    [hashToken(rawToken)],
  );
  if (!invite || invite.revoked_at) throw notFound('This invitation is no longer valid');
  if (invite.accepted_at) throw conflict('This invitation has already been used');
  if (new Date(invite.expires_at) < new Date()) throw badRequest('This invitation has expired. Ask for a new one.');
  return invite;
}

// GET /api/invitations/:token  — show who is inviting you, before you log in
invitationsRouter.get('/:token', async (req, res) => {
  const i = await findOpenInvite(String(req.params.token));
  res.json({
    invitation: {
      email: i.email,
      role: i.role,
      invitedByName: i.invited_by_name,
      memorial: {
        firstName: i.first_name, lastName: i.last_name,
        birthDate: i.birth_date, deathDate: i.death_date,
      },
    },
  });
});

// POST /api/invitations/:token/accept  — join the memorial (must be logged in
// with the same email address the invitation was sent to)
invitationsRouter.post('/:token/accept', requireAuth, async (req, res) => {
  const invite = await findOpenInvite(String(req.params.token));
  if (invite.email.toLowerCase() !== req.user!.email.toLowerCase()) {
    throw forbidden(`This invitation was sent to ${invite.email}. Log in with that email to accept it.`);
  }

  await transaction(async (db) => {
    await db.query(
      `INSERT INTO memorial_members (memorial_id, user_id, role, relationship, invited_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (memorial_id, user_id) DO NOTHING`,
      [invite.memorial_id, req.user!.id, invite.role, invite.relationship, invite.invited_by],
    );
    await db.query(`UPDATE invitations SET accepted_at = now() WHERE id = $1`, [invite.id]);
    await audit(db, {
      memorialId: invite.memorial_id, userId: req.user!.id, action: 'invite.accept',
      targetType: 'invitation', targetId: invite.id, details: { role: invite.role },
    });
    await notifyFamily(db, invite.memorial_id, {
      kind: 'invite.accepted',
      message: `${await nameOf(db, req.user!.id)} accepted the invitation and joined as ${invite.role === 'owner' ? 'a co-owner' : 'an editor'}.`,
      link: manageLink(invite.memorial_id, 'family'),
    }, { except: req.user!.id });
  });
  res.json({ memorialId: invite.memorial_id, role: invite.role });
});
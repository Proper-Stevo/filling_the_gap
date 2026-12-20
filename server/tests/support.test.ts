// Tests for site support: reports, co-owner disputes, next-of-kin claims,
// backups (successors) and the admin's tools.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { pool } from '../src/db';
import { migrate } from '../src/migrations';
import { makeStaff } from '../src/adminSetup';
import { codeAt, currentStep } from '../src/totp';

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function api(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(base + url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json };
}
const signUp = async (name: string, email: string) =>
  (await api('POST', '/api/auth/register', { email, password: 'correct horse battery', fullName: name })).body;
const bell = async (token: string) => (await api('GET', '/api/notifications', undefined, token)).body;
const role = async (memorialId: string, userId: string) =>
  (await pool.query(`SELECT role FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [memorialId, userId])).rows[0]?.role;

before(async () => {
  await migrate(pool);
  await pool.query(`TRUNCATE users, memorials, audit_log RESTART IDENTITY CASCADE`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

describe('Site support', () => {
  let admin: any, ana: any, ben: any, cara: any, kin: any;
  let id = '';
  let slug = '';

  test('setup: an admin, two owners and an editor on a published memorial', async () => {
    admin = await signUp('Steven', 'steven@ex.com');
        // Make Steven the admin (with his sign-in code), then sign in with password + code.
    const staff = await makeStaff('steven@ex.com');
    const step1 = await api('POST', '/api/auth/login', { email: 'steven@ex.com', password: 'correct horse battery' });
    const step2 = await api('POST', '/api/auth/login/code', { codeToken: step1.body.codeToken, code: codeAt(staff!.secret, currentStep()) });
    admin.token = step2.body.token;
    ana = await signUp('Ana', 'ana@ex.com');
    ben = await signUp('Ben', 'ben@ex.com');
    cara = await signUp('Cara', 'cara@ex.com');
    kin = await signUp('Kim', 'kim@ex.com');
    const m = (await api('POST', '/api/memorials', { firstName: 'Rosa', lastName: 'Vega', birthDate: '1940-01-01', deathDate: '2023-03-03' }, ana.token)).body.memorial;
    id = m.id;
    slug = m.slug;
    for (const [who, r] of [[ben, 'owner'], [cara, 'editor']] as const) {
      const inv = await api('POST', `/api/memorials/${id}/invitations`, { email: who.user.email, role: r }, ana.token);
      await api('POST', `/api/invitations/${inv.body.inviteLink.split('/invite/')[1]}/accept`, undefined, who.token);
    }
    await api('PUT', `/api/memorials/${id}/publishing`, { status: 'published', visibility: 'public' }, ana.token);

    const me = (await api('GET', '/api/auth/me', undefined, admin.token)).body;
    assert.equal(me.user.siteRole, 'admin');
    assert.equal((await api('GET', '/api/auth/me', undefined, ana.token)).body.user.siteRole, null);
  });

  test('only site staff can open the support queue', async () => {
    assert.equal((await api('GET', '/api/admin/cases', undefined, ana.token)).status, 403);
    assert.equal((await api('GET', '/api/admin/cases')).status, 401);
    assert.equal((await api('GET', '/api/admin/cases', undefined, admin.token)).status, 200);
  });

  test('a visitor reports the page; support hides it, then puts it back', async () => {
    const r = await api('POST', `/api/public/memorials/${slug}/report`, {
      reason: 'false', message: 'The dates on this page are wrong, she was born in 1941.', email: 'visitor@ex.com',
    });
    assert.equal(r.status, 202);
    const bot = await api('POST', `/api/public/memorials/${slug}/report`, { reason: 'spam', message: 'buy cheap things now', website: 'x' });
    assert.equal(bot.status, 202, 'bots get a thank-you but nothing is saved');

    const queue = (await api('GET', '/api/admin/cases', undefined, admin.token)).body.cases;
    assert.equal(queue.length, 1);
    assert.equal(queue[0].kind, 'report');
    assert.equal(queue[0].openedByName, 'A visitor');
    assert.ok((await bell(admin.token)).notifications.some((n: any) => /New report/.test(n.message)), 'admin is notified');
    assert.ok(!(await bell(ana.token)).notifications.some((n: any) => /report/i.test(n.message)), 'the family is not told about reports');

    const caseId = queue[0].id;
    const detail = (await api('GET', `/api/admin/cases/${caseId}`, undefined, admin.token)).body;
    assert.equal(detail.case.contactEmail, 'visitor@ex.com');
    assert.equal(detail.members.length, 3);

    const hide = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'hide', reason: 'Checking the dates' }, admin.token);
    assert.equal(hide.status, 200);
    assert.equal((await api('GET', `/api/public/memorials/${slug}`)).status, 404, 'visitors cannot see it');
    const manage = (await api('GET', `/api/memorials/${id}`, undefined, cara.token)).body;
    assert.ok(manage.memorial.hiddenAt, 'the family sees it is hidden');
    assert.equal(manage.memorial.hiddenReason, 'Checking the dates');
    assert.ok((await bell(cara.token)).notifications.some((n: any) => n.kind === 'support.hidden'), 'editors told too');

    await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'unhide' }, admin.token);
    assert.equal((await api('GET', `/api/public/memorials/${slug}`)).status, 200);

    await api('POST', `/api/admin/cases/${caseId}/notes`, { body: 'Emailed the visitor.' }, admin.token);
    const close = await api('POST', `/api/admin/cases/${caseId}/close`, { status: 'dismissed', outcome: 'The family confirmed the dates.' }, admin.token);
    assert.equal(close.status, 200);
    const again = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'unhide' }, admin.token);
    assert.equal(again.status, 409, 'closed cases cannot be acted on');

    const events = (await api('GET', `/api/admin/cases/${caseId}`, undefined, admin.token)).body.events;
    assert.deepEqual(events.map((e: any) => e.kind), ['opened', 'action', 'action', 'note', 'closed']);
  });

  test('co-owner not answering: support approves the waiting request', async () => {
    // Ana asks to take Ben off as owner; Ben never answers.
    const req = (await api('POST', `/api/memorials/${id}/approvals`, { action: 'remove_owner', payload: { userId: ben.user.id }, reason: 'He stopped answering' }, ana.token)).body.approval;
    assert.equal(req.status, 'pending');

    const editorTry = await api('POST', `/api/memorials/${id}/cases`, { kind: 'co_owner', aboutUserId: ben.user.id, message: 'Ben has gone quiet for months.' }, cara.token);
    assert.equal(editorTry.status, 403, 'only owners open co-owner cases');

    const opened = await api('POST', `/api/memorials/${id}/cases`, {
      kind: 'co_owner', aboutUserId: ben.user.id, approvalId: req.id, message: 'Ben has not answered in two months.',
    }, ana.token);
    assert.equal(opened.status, 201);
    const twice = await api('POST', `/api/memorials/${id}/cases`, { kind: 'co_owner', aboutUserId: ben.user.id, message: 'Asking again, please help.' }, ana.token);
    assert.equal(twice.status, 409, 'one open case of each kind');
    assert.ok((await bell(ben.token)).notifications.some((n: any) => n.kind === 'case.about_you'), 'Ben is told about the case');

    const caseId = opened.body.case.id;
    const detail = (await api('GET', `/api/admin/cases/${caseId}`, undefined, admin.token)).body;
    assert.equal(detail.pendingApprovals.length, 1);
    assert.equal(detail.pendingApprovals[0].description, 'remove Ben as an owner');

    const ok = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'approve_request', approvalId: req.id }, admin.token);
    assert.equal(ok.status, 200);
    assert.equal(await role(id, ben.user.id), undefined, 'Ben was removed');
    const row = (await pool.query(`SELECT status, decided_by FROM owner_approvals WHERE id = $1`, [req.id])).rows[0];
    assert.equal(row.status, 'executed');
    assert.equal(row.decided_by, null);

    await api('POST', `/api/admin/cases/${caseId}/close`, { status: 'resolved', outcome: 'Ben has been removed as owner.' }, admin.token);
    const n = (await bell(ana.token)).notifications;
    assert.ok(n.some((x: any) => x.kind === 'case.closed' && /Ben has been removed/.test(x.message)), 'Ana hears the outcome');
    const mine = (await api('GET', '/api/cases/mine', undefined, ana.token)).body.cases;
    assert.equal(mine[0].status, 'resolved');
  });

  test('backups: an owner names one, the backup asks support to take over', async () => {
    // Ana is now the only owner. She names Cara (an editor) as her backup.
    const outsider = await api('PUT', `/api/memorials/${id}/succession`, { successorId: kin.user.id }, ana.token);
    assert.equal(outsider.status, 400, 'the backup must already be on the memorial');
    const editorTry = await api('PUT', `/api/memorials/${id}/succession`, { successorId: ana.user.id }, cara.token);
    assert.equal(editorTry.status, 403, 'only owners name a backup');
    assert.equal((await api('PUT', `/api/memorials/${id}/succession`, { successorId: cara.user.id }, ana.token)).status, 200);

    const mine = (await api('GET', `/api/memorials/${id}/succession`, undefined, ana.token)).body;
    assert.equal(mine.mySuccessor.fullName, 'Cara');
    const hers = (await api('GET', `/api/memorials/${id}/succession`, undefined, cara.token)).body;
    assert.equal(hers.namedMe.length, 1);
    assert.equal(hers.namedMe[0].ownerName, 'Ana');
    assert.ok((await bell(cara.token)).notifications.some((n: any) => n.kind === 'successor.named'));

    const wrong = await api('POST', `/api/memorials/${id}/cases`, { kind: 'successor', aboutUserId: ana.user.id, message: 'Trying to take over.' }, kin.token);
    assert.equal(wrong.status, 403, 'only the named backup can ask');

    const opened = await api('POST', `/api/memorials/${id}/cases`, { kind: 'successor', aboutUserId: ana.user.id, message: 'Ana passed away last month. Obituary attached.' }, cara.token);
    assert.equal(opened.status, 201);
    assert.ok((await bell(ana.token)).notifications.some((n: any) => n.kind === 'case.about_you'), 'the owner hears about it, in case it is not true');

    // Proof upload: a signed link, then marked complete.
    const caseId = opened.body.case.id;
    const badType = await api('POST', `/api/cases/${caseId}/files/upload-url`, { fileName: 'x.exe', mimeType: 'application/x-msdownload', sizeBytes: 100 }, cara.token);
    assert.equal(badType.status, 400);
    const up = await api('POST', `/api/cases/${caseId}/files/upload-url`, { fileName: 'obituary.pdf', mimeType: 'application/pdf', sizeBytes: 50_000 }, cara.token);
    assert.equal(up.status, 201);
    assert.match(up.body.upload.url, /cases%2F|cases\//);
    const notMine = await api('POST', `/api/cases/${caseId}/files/${up.body.fileId}/complete`, undefined, ana.token);
    assert.equal(notMine.status, 404, 'only the person who opened the case adds files');
    await api('POST', `/api/cases/${caseId}/files/${up.body.fileId}/complete`, undefined, cara.token);
    const detail = (await api('GET', `/api/admin/cases/${caseId}`, undefined, admin.token)).body;
    assert.equal(detail.files.length, 1);
    assert.equal(detail.files[0].fileName, 'obituary.pdf');
    assert.ok(detail.files[0].url, 'admin gets a private link to open it');

    // Ana is the only owner: Cara takes her seat; Ana leaves the memorial.
    const act = await api('POST', `/api/admin/cases/${caseId}/actions`, {
      action: 'make_owner', userId: cara.user.id, replaceUserId: ana.user.id, keepReplacedAsEditor: false,
    }, admin.token);
    assert.equal(act.status, 200, JSON.stringify(act.body));
    assert.equal(await role(id, cara.user.id), 'owner');
    assert.equal(await role(id, ana.user.id), undefined);
    const left = (await pool.query(`SELECT count(*)::int AS n FROM owner_successors WHERE memorial_id = $1`, [id])).rows[0].n;
    assert.equal(left, 0, "Ana's backup choice went away with her");
  });

  test('next of kin: asks support, gets added as owner', async () => {
    const owner = await api('POST', `/api/memorials/${id}/cases`, { kind: 'next_of_kin', relationship: 'daughter', message: 'I am her daughter.' }, cara.token);
    assert.equal(owner.status, 400, 'owners do not need to claim');

    const opened = await api('POST', `/api/memorials/${id}/cases`, {
      kind: 'next_of_kin', relationship: 'daughter', message: 'I am her only daughter and was never told about this page.',
    }, kin.token);
    assert.equal(opened.status, 201);
    assert.ok((await bell(cara.token)).notifications.some((n: any) => n.kind === 'case.next_of_kin'), 'owners hear about the claim');

    const caseId = opened.body.case.id;
    // One owner now, so no replacement needed.
    const act = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'make_owner', userId: kin.user.id }, admin.token);
    assert.equal(act.status, 200);
    assert.equal(await role(id, kin.user.id), 'owner');
    const m = (await pool.query(`SELECT relationship FROM memorial_members WHERE memorial_id = $1 AND user_id = $2`, [id, kin.user.id])).rows[0];
    assert.equal(m.relationship, 'daughter');

    // Two owners now: a third needs a seat to replace.
    const dev = await signUp('Dev', 'dev@ex.com');
    const third = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'make_owner', userId: dev.user.id }, admin.token);
    assert.equal(third.status, 409);

    // Taking away the last owner is never allowed.
    await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'remove_owner', userId: kin.user.id }, admin.token);
    const last = await api('POST', `/api/admin/cases/${caseId}/actions`, { action: 'remove_owner', userId: cara.user.id }, admin.token);
    assert.equal(last.status, 409);
    assert.match(last.body.error, /at least one owner/);
    assert.equal(await role(id, kin.user.id), 'editor', 'kept as an editor by default');
  });

  test('private drafts cannot be claimed by strangers', async () => {
    const draft = (await api('POST', '/api/memorials', { firstName: 'Hidden', lastName: 'Draft' }, ana.token)).body.memorial;
    const r = await api('POST', `/api/memorials/${draft.id}/cases`, { kind: 'next_of_kin', relationship: 'son', message: 'Let me in please, I am family.' }, kin.token);
    assert.equal(r.status, 404);
  });
});
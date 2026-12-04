// Tests for the family safeguards: recently removed, earlier versions,
// joining an existing memorial, owners-only approvals and notifications.
// Like api.test.ts, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { cleanUp } from '../src/cleanup';
import { pool } from '../src/db';
import { migrate } from '../src/migrations';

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

before(async () => {
  await migrate(pool);
  await migrate(pool); // running it twice must be harmless
  await pool.query(`TRUNCATE users, memorials, audit_log RESTART IDENTITY CASCADE`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

describe('Family safeguards', () => {
  let ana: any, ben: any, cara: any, dev: any;
  let id = '';
  let slug = '';

  test('upgrade system: every migration recorded once', async () => {
    const { rows } = await pool.query(`SELECT name FROM schema_migrations ORDER BY name`);
    const names = rows.map((r) => r.name);
    assert.ok(names.includes('002_family_safeguards.sql'));
    assert.equal(new Set(names).size, names.length, 'no migration ran twice');
  });

  test('setup: two owners and an editor', async () => {
    ana = await signUp('Ana', 'ana@ex.com');
    ben = await signUp('Ben', 'ben@ex.com');
    cara = await signUp('Cara', 'cara@ex.com');
    dev = await signUp('Dev', 'dev@ex.com');
    const m = (await api('POST', '/api/memorials', { firstName: 'José', lastName: 'Núñez', birthDate: '1950-02-02', deathDate: '2024-05-05' }, ana.token)).body.memorial;
    id = m.id;
    slug = m.slug;
    for (const [who, role] of [[ben, 'owner'], [cara, 'editor']] as const) {
      const inv = await api('POST', `/api/memorials/${id}/invitations`, { email: who.user.email, role }, ana.token);
      await api('POST', `/api/invitations/${inv.body.inviteLink.split('/invite/')[1]}/accept`, undefined, who.token);
    }
    const n = await bell(ana.token);
    assert.equal(n.unread, 2, 'Ana hears that both people joined');
    assert.match(n.notifications[0].message, /accepted the invitation/);
  });

  test('earlier versions: edits are kept and can be restored', async () => {
    await api('PATCH', `/api/memorials/${id}`, { summary: 'The original story Ana wrote.' }, ana.token);
    await api('PATCH', `/api/memorials/${id}`, { summary: 'Cara rewrote it.' }, cara.token);
    const ch = (await api('POST', `/api/memorials/${id}/chapters`, { title: 'Early years', body: 'First draft' }, ana.token)).body.item;
    await api('PATCH', `/api/memorials/${id}/chapters/${ch.id}`, { body: 'Second draft' }, cara.token);
    await api('PATCH', `/api/memorials/${id}/chapters/${ch.id}`, { body: 'Second draft' }, cara.token);

    const h = (await api('GET', `/api/memorials/${id}/history`, undefined, cara.token)).body;
    const chapterVersions = h.versions.filter((v: any) => v.targetType === 'chapters');
    assert.equal(chapterVersions.length, 1, 'saving the same text twice does not create a version');
    assert.equal(chapterVersions[0].before.body, 'First draft');
    assert.equal(chapterVersions[0].now.body, 'Second draft');
    assert.equal(chapterVersions[0].changedByName, 'Cara');

    const summaryV = h.versions.find((v: any) => v.targetType === 'memorial' && v.before.summary === 'The original story Ana wrote.');
    const editorTry = await api('POST', `/api/memorials/${id}/history/versions/${summaryV.id}/restore`, undefined, cara.token);
    assert.equal(editorTry.status, 403, 'only owners restore');
    const ok = await api('POST', `/api/memorials/${id}/history/versions/${summaryV.id}/restore`, undefined, ana.token);
    assert.equal(ok.status, 200);
    const page = (await api('GET', `/api/memorials/${id}`, undefined, ana.token)).body;
    assert.equal(page.memorial.summary, 'The original story Ana wrote.');

    // The restore itself can be undone: Cara's text is now an earlier version.
    const h2 = (await api('GET', `/api/memorials/${id}/history`, undefined, ana.token)).body;
    assert.ok(h2.versions.some((v: any) => v.before.summary === 'Cara rewrote it.'));
    assert.ok((await bell(ben.token)).notifications.some((n: any) => /restored an earlier version/.test(n.message)), 'other owner told');
  });

  test('recently removed: hidden, restorable by owners, gone for good after 30 days', async () => {
    const fact = (await api('POST', `/api/memorials/${id}/facts`, { label: 'Hobby', value: 'Fishing' }, ana.token)).body.item;
    const del = await api('DELETE', `/api/memorials/${id}/facts/${fact.id}`, undefined, cara.token);
    assert.equal(del.status, 204);

    const list = (await api('GET', `/api/memorials/${id}/facts`, undefined, ana.token)).body.items;
    assert.equal(list.length, 0, 'removed fact is hidden');
    const notes = (await bell(ana.token)).notifications;
    assert.ok(notes.some((n: any) => n.message === 'Cara removed the fact “Hobby”. You can restore it for 30 days.'), 'owners told');
    assert.ok(!(await bell(cara.token)).notifications.some((n: any) => n.kind === 'item.removed'), 'the person who removed it is not notified');

    const h = (await api('GET', `/api/memorials/${id}/history`, undefined, ana.token)).body;
    assert.equal(h.removed.length, 1);
    assert.equal(h.removed[0].title, 'Hobby');
    assert.equal(h.removed[0].deletedByName, 'Cara');

    const editEdit = await api('PATCH', `/api/memorials/${id}/facts/${fact.id}`, { value: 'x' }, cara.token);
    assert.equal(editEdit.status, 404, 'removed items cannot be edited');
    const editorRestore = await api('POST', `/api/memorials/${id}/history/removed/facts/${fact.id}/restore`, undefined, cara.token);
    assert.equal(editorRestore.status, 403);
    const restore = await api('POST', `/api/memorials/${id}/history/removed/facts/${fact.id}/restore`, undefined, ben.token);
    assert.equal(restore.status, 200);
    assert.equal((await api('GET', `/api/memorials/${id}/facts`, undefined, ana.token)).body.items.length, 1, 'back again');

    // Remove again, pretend 31 days pass, run the clean-up.
    await api('DELETE', `/api/memorials/${id}/facts/${fact.id}`, undefined, ana.token);
    await pool.query(`UPDATE memorial_facts SET deleted_at = now() - interval '31 days' WHERE id = $1`, [fact.id]);
    const late = await api('POST', `/api/memorials/${id}/history/removed/facts/${fact.id}/restore`, undefined, ana.token);
    assert.equal(late.status, 404, 'too late to restore');
    await cleanUp();
    const { rows } = await pool.query(`SELECT 1 FROM memorial_facts WHERE id = $1`, [fact.id]);
    assert.equal(rows.length, 0, 'deleted for good');
  });

  test('restoring a version of a removed item is refused until the item is restored', async () => {
    const ch = (await api('POST', `/api/memorials/${id}/chapters`, { title: 'Navy', body: 'v1' }, ana.token)).body.item;
    await api('PATCH', `/api/memorials/${id}/chapters/${ch.id}`, { body: 'v2' }, ana.token);
    await api('DELETE', `/api/memorials/${id}/chapters/${ch.id}`, undefined, ana.token);
    const v = (await api('GET', `/api/memorials/${id}/history`, undefined, ana.token)).body.versions.find((x: any) => x.targetId === ch.id);
    assert.equal(v.targetRemoved, true);
    const r = await api('POST', `/api/memorials/${id}/history/versions/${v.id}/restore`, undefined, ana.token);
    assert.equal(r.status, 409);
  });

  test('owners-only approvals', async () => {
    const editorFlip = await api('PATCH', `/api/memorials/${id}`, { tributesOwnersOnly: true }, cara.token);
    assert.equal(editorFlip.status, 403, 'editors cannot change who approves');
    await api('PATCH', `/api/memorials/${id}`, { tributesOwnersOnly: true }, ana.token);
    await api('PUT', `/api/memorials/${id}/publishing`, { status: 'published', visibility: 'unlisted' }, ana.token);

    const before = (await bell(cara.token)).unread;
    await api('POST', `/api/public/memorials/${slug}/tributes`, { authorName: 'Neighbor', message: 'He fixed our fence every spring.' });
    assert.equal((await bell(cara.token)).unread, before, 'editor not pinged when owners-only');
    assert.ok((await bell(ana.token)).notifications.some((n: any) => n.kind === 'tribute.waiting'), 'owners pinged');

    const t = (await api('GET', `/api/memorials/${id}/tributes?status=pending`, undefined, cara.token)).body.tributes[0];
    const editorApprove = await api('POST', `/api/memorials/${id}/tributes/${t.id}/approve`, undefined, cara.token);
    assert.equal(editorApprove.status, 403);
    const ownerApprove = await api('POST', `/api/memorials/${id}/tributes/${t.id}/approve`, undefined, ben.token);
    assert.equal(ownerApprove.status, 200);
    assert.ok((await bell(ana.token)).notifications.some((n: any) => n.kind === 'tribute.approved'), 'other owner hears it went live');
  });

  test('join an existing memorial instead of making a duplicate', async () => {
    // Dev searches with no accents and only the birth year right
    const sim = await api('GET', `/api/memorials/similar?firstName=jose&lastName=nunez&birthDate=1950-09-09&deathDate=`, undefined, dev.token);
    assert.equal(sim.status, 200);
    assert.equal(sim.body.matches.length, 1);
    assert.equal(sim.body.matches[0].id, id);

    const wrongYears = await api('GET', `/api/memorials/similar?firstName=jose&lastName=nunez&birthDate=1960-01-01&deathDate=2010-01-01`, undefined, dev.token);
    assert.equal(wrongYears.body.matches.length, 0, 'different person with the same name');
    const mine = await api('GET', `/api/memorials/similar?firstName=jose&lastName=nunez`, undefined, ana.token);
    assert.equal(mine.body.matches.length, 0, 'not shown to people already on it');

    const ask = await api('POST', `/api/memorials/${id}/join-requests`, { relationship: 'grandson', message: 'I have photos from the 70s.' }, dev.token);
    assert.equal(ask.status, 201);
    const twice = await api('POST', `/api/memorials/${id}/join-requests`, {}, dev.token);
    assert.equal(twice.status, 409);
    assert.ok((await bell(ben.token)).notifications.some((n: any) => n.kind === 'join.requested'));

    const manage = (await api('GET', `/api/memorials/${id}`, undefined, ana.token)).body;
    assert.equal(manage.pendingJoinRequestCount, 1);
    const editorList = await api('GET', `/api/memorials/${id}/join-requests`, undefined, cara.token);
    assert.equal(editorList.status, 403, 'only owners decide');
    const reqs = (await api('GET', `/api/memorials/${id}/join-requests`, undefined, ana.token)).body.requests;
    assert.equal(reqs[0].fullName, 'Dev');
    const ok = await api('POST', `/api/memorials/${id}/join-requests/${reqs[0].id}/approve`, undefined, ana.token);
    assert.equal(ok.status, 200);

    const devView = await api('GET', `/api/memorials/${id}`, undefined, dev.token);
    assert.equal(devView.body.myRole, 'editor');
    assert.ok((await bell(dev.token)).notifications.some((n: any) => n.kind === 'join.approved'));
  });

  test('drafts are never revealed by the duplicate check', async () => {
    await api('POST', '/api/memorials', { firstName: 'Secret', lastName: 'Draft', birthDate: '1940-01-01' }, ana.token);
    const sim = await api('GET', `/api/memorials/similar?firstName=Secret&lastName=Draft&birthDate=1940-01-01`, undefined, dev.token);
    assert.equal(sim.body.matches.length, 0);
  });

  test('removing an editor tells them and the other owner', async () => {
    await api('DELETE', `/api/memorials/${id}/members/${cara.user.id}`, undefined, ana.token);
    assert.ok((await bell(cara.token)).notifications.some((n: any) => n.message.startsWith('Ana removed you from the memorial')));
    assert.ok((await bell(ben.token)).notifications.some((n: any) => n.message === 'Ana removed Cara as an editor.'));
  });

  test('two-owner requests notify both ways', async () => {
    const r = await api('POST', `/api/memorials/${id}/approvals`, { action: 'change_slug', payload: { newSlug: 'jose-nunez' } }, ben.token);
    assert.ok((await bell(ana.token)).notifications.some((n: any) => n.message === 'Ben is asking you to agree to change the page address to /m/jose-nunez.'));
    await api('POST', `/api/memorials/${id}/approvals/${r.body.approval.id}/reject`, undefined, ana.token);
    assert.ok((await bell(ben.token)).notifications.some((n: any) => n.kind === 'approval.rejected'));
  });

  test('the bell: mark as read', async () => {
    assert.ok((await bell(ana.token)).unread > 0);
    const r = await api('POST', '/api/notifications/read', {}, ana.token);
    assert.equal(r.status, 204);
    assert.equal((await bell(ana.token)).unread, 0);
    const other = await bell(ben.token);
    assert.ok(other.unread > 0, "marking yours read doesn't touch anyone else's");
  });
});
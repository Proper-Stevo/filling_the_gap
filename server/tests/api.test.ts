// End-to-end tests. They use a real database, so point DATABASE_URL at an
// EMPTY test database (never your real one) — every table is wiped first.
//   npm test
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../src/app';
import { pool } from '../src/db';

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

async function api(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(base + url, {
    method,
    redirect: 'manual',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}

const signUp = async (name: string, email: string) =>
  (await api('POST', '/api/auth/register', { email, password: 'correct horse battery', fullName: name })).body;

before(async () => {
  const exists = await pool.query(`SELECT to_regclass('public.memorials') AS t`);
  if (!exists.rows[0].t) {
    await pool.query(fs.readFileSync(path.resolve(__dirname, '../../database/schema.sql'), 'utf8'));
  }
  await pool.query(`TRUNCATE users, memorials, audit_log RESTART IDENTITY CASCADE`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server.close();
  await pool.end();
});

describe('Filling in the Dash API', () => {
  let steven: any, sister: any, cousin: any, stranger: any;
  let memorialId = '';
  let slug = '';
  let shortCode = '';

  test('accounts: sign up, log in, wrong password', async () => {
    steven = await signUp('Steven', 'steven@example.com');
    sister = await signUp('Ana', 'ana@example.com');
    cousin = await signUp('Luis', 'luis@example.com');
    stranger = await signUp('Stranger', 'stranger@example.com');
    assert.ok(steven.token);

    const dup = await api('POST', '/api/auth/register', { email: 'STEVEN@example.com', password: 'whatever123', fullName: 'X' });
    assert.equal(dup.status, 409, 'emails are not case sensitive');

    const ok = await api('POST', '/api/auth/login', { email: 'steven@example.com', password: 'correct horse battery' });
    assert.equal(ok.status, 200);
    const bad = await api('POST', '/api/auth/login', { email: 'steven@example.com', password: 'nope' });
    assert.equal(bad.status, 401);
    const noToken = await api('GET', '/api/auth/me');
    assert.equal(noToken.status, 401);
  });

  test('memorial: create, address and QR code', async () => {
    const res = await api('POST', '/api/memorials', {
      firstName: 'María', lastName: 'López', birthDate: '1948-03-02', deathDate: '2024-10-11',
      epitaph: 'She filled every room with music.', relationship: 'son',
    }, steven.token);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    memorialId = res.body.memorial.id;
    slug = res.body.memorial.slug;
    shortCode = res.body.memorial.shortCode;
    assert.equal(slug, 'maria-lopez-1948');
    assert.match(shortCode, /^[A-Z2-9]{7}$/);
    assert.equal(res.body.memorial.birthDate, '1948-03-02', 'dates do not shift with time zones');

    const second = await api('POST', '/api/memorials', { firstName: 'Maria', lastName: 'Lopez', birthDate: '1948-01-01' }, steven.token);
    assert.equal(second.body.memorial.slug, 'maria-lopez-1948-2', 'a taken address gets a number added');

    const badDates = await api('POST', '/api/memorials', { firstName: 'A', lastName: 'B', birthDate: '2000-01-01', deathDate: '1990-01-01' }, steven.token);
    assert.equal(badDates.status, 400);

    const me = await api('GET', '/api/auth/me', undefined, steven.token);
    assert.equal(me.body.memorials.length, 2);
    assert.equal(me.body.memorials[0].role, 'owner');

    const png = await fetch(`${base}/api/memorials/${memorialId}/qr.png`, { headers: { Authorization: `Bearer ${steven.token}` } });
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');
    const svg = await api('GET', `/api/memorials/${memorialId}/qr.svg`, undefined, steven.token);
    assert.match(svg.body, /<svg/);
  });

  test('privacy: strangers and visitors cannot see a draft', async () => {
    const asStranger = await api('GET', `/api/memorials/${memorialId}`, undefined, stranger.token);
    assert.equal(asStranger.status, 404);
    const visitor = await api('GET', `/api/public/memorials/${slug}`);
    assert.equal(visitor.status, 404);
  });

  test('the life story: facts, chapters, timeline, people', async () => {
    const t = steven.token;
    const fact = await api('POST', `/api/memorials/${memorialId}/facts`, { label: 'Occupation', value: 'Seamstress and choir director' }, t);
    assert.equal(fact.status, 201);
    const chapter = await api('POST', `/api/memorials/${memorialId}/chapters`, { title: 'Growing up in El Paso', startYear: 1948, endYear: 1966, body: 'Oldest of six…' }, t);
    assert.equal(chapter.status, 201);
    const event = await api('POST', `/api/memorials/${memorialId}/timeline`, {
      title: 'Married Roberto', eventDate: '1969-06-14', chapterId: chapter.body.item.id, location: 'San Jacinto Plaza',
    }, t);
    assert.equal(event.status, 201);
    const fuzzy = await api('POST', `/api/memorials/${memorialId}/timeline`, { title: 'Started the church choir', eventDate: '1975-01-01', datePrecision: 'year' }, t);
    assert.equal(fuzzy.body.item.datePrecision, 'year');
    const person = await api('POST', `/api/memorials/${memorialId}/relationships`, { personName: 'Roberto López', relationship: 'husband', isLiving: false }, t);
    assert.equal(person.status, 201);

    const backwards = await api('PATCH', `/api/memorials/${memorialId}/chapters/${chapter.body.item.id}`, { endYear: 1900 }, t);
    assert.equal(backwards.status, 400);
    const edit = await api('PATCH', `/api/memorials/${memorialId}/facts/${fact.body.item.id}`, { value: 'Seamstress, choir director, grandmother of 11' }, t);
    assert.equal(edit.body.item.value, 'Seamstress, choir director, grandmother of 11');

    const extra = await api('POST', `/api/memorials/${memorialId}/facts`, { label: 'Faith', value: 'Catholic' }, t);
    const order = await api('PUT', `/api/memorials/${memorialId}/facts/order`, { ids: [extra.body.item.id, fact.body.item.id] }, t);
    assert.equal(order.status, 204);
    const facts = await api('GET', `/api/memorials/${memorialId}/facts`, undefined, t);
    assert.equal(facts.body.items[0].label, 'Faith');

    const strangerAdd = await api('POST', `/api/memorials/${memorialId}/facts`, { label: 'x', value: 'y' }, stranger.token);
    assert.equal(strangerAdd.status, 404);
  });

  test('photos: upload link, finish, cover photo', async () => {
    const t = steven.token;
    const tooBig = await api('POST', `/api/memorials/${memorialId}/media/upload-url`, { kind: 'photo', mimeType: 'image/jpeg', sizeBytes: 999 * 1024 * 1024 }, t);
    assert.equal(tooBig.status, 400);
    const wrongType = await api('POST', `/api/memorials/${memorialId}/media/upload-url`, { kind: 'photo', mimeType: 'application/x-msdownload', sizeBytes: 100 }, t);
    assert.equal(wrongType.status, 400);

    const up = await api('POST', `/api/memorials/${memorialId}/media/upload-url`, { kind: 'photo', mimeType: 'image/jpeg', sizeBytes: 2_000_000, caption: 'Wedding day' }, t);
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.match(up.body.upload.url, /X-Amz-Signature=/);
    const mediaId = up.body.media.id;

    const notYet = await api('PATCH', `/api/memorials/${memorialId}`, { coverMediaId: mediaId }, t);
    assert.equal(notYet.status, 400, 'an unfinished upload cannot be the cover');

    const done = await api('POST', `/api/memorials/${memorialId}/media/${mediaId}/complete`, { width: 1200, height: 800 }, t);
    assert.equal(done.status, 200);
    const cover = await api('PATCH', `/api/memorials/${memorialId}`, { coverMediaId: mediaId }, t);
    assert.equal(cover.status, 200);
  });

  test('invitations: co-owner and editor join', async () => {
    const t = steven.token;
    const inviteAna = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'ana@example.com', role: 'owner', relationship: 'daughter' }, t);
    assert.equal(inviteAna.status, 201);
    const anaToken = inviteAna.body.inviteLink.split('/invite/')[1];

    const preview = await api('GET', `/api/invitations/${anaToken}`);
    assert.equal(preview.body.invitation.invitedByName, 'Steven');

    const wrongPerson = await api('POST', `/api/invitations/${anaToken}/accept`, undefined, stranger.token);
    assert.equal(wrongPerson.status, 403, 'only the invited email can accept');
    const accepted = await api('POST', `/api/invitations/${anaToken}/accept`, undefined, sister.token);
    assert.equal(accepted.status, 200);
    const reuse = await api('POST', `/api/invitations/${anaToken}/accept`, undefined, sister.token);
    assert.equal(reuse.status, 409, 'an invite only works once');

    const thirdOwner = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'luis@example.com', role: 'owner' }, t);
    assert.equal(thirdOwner.status, 409, 'no third owner');

    const inviteLuis = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'luis@example.com', role: 'editor', relationship: 'nephew' }, sister.token);
    assert.equal(inviteLuis.status, 201, 'the co-owner can invite too');
    await api('POST', `/api/invitations/${inviteLuis.body.inviteLink.split('/invite/')[1]}/accept`, undefined, cousin.token);

    const promote = await api('PATCH', `/api/memorials/${memorialId}/members/${cousin.user.id}`, { role: 'owner' }, t);
    assert.equal(promote.status, 409, 'promoting to a third owner is blocked by the database');

    const editorInvites = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'x@example.com', role: 'editor' }, cousin.token);
    assert.equal(editorInvites.status, 403, 'editors cannot invite');
    const editorAdds = await api('POST', `/api/memorials/${memorialId}/facts`, { label: 'Hobby', value: 'Gardening' }, cousin.token);
    assert.equal(editorAdds.status, 201, 'editors can add to the story');
    const editorPublishes = await api('PUT', `/api/memorials/${memorialId}/publishing`, { status: 'published', visibility: 'unlisted' }, cousin.token);
    assert.equal(editorPublishes.status, 403, 'only owners publish');

    const view = await api('GET', `/api/memorials/${memorialId}`, undefined, cousin.token);
    assert.equal(view.body.myRole, 'editor');
    assert.equal(view.body.members.length, 3);
  });

  test('publishing: visitors can read the page, QR code works, visits counted', async () => {
    const pub = await api('PUT', `/api/memorials/${memorialId}/publishing`, { status: 'published', visibility: 'unlisted' }, steven.token);
    assert.equal(pub.status, 200);

    const page = await api('GET', `/api/public/memorials/${slug}?via=qr`);
    assert.equal(page.status, 200);
    assert.equal(page.body.memorial.firstName, 'María');
    assert.equal(page.body.memorial.epitaph, 'She filled every room with music.');
    assert.ok(page.body.memorial.coverUrl);
    assert.equal(page.body.chapters.length, 1);
    assert.equal(page.body.timeline.length, 2);
    assert.equal(page.body.facts.length, 3);
    assert.equal(page.body.media.length, 1);
    assert.equal(page.body.memorial.createdBy, undefined, 'private fields stay private');

    const qr = await api('GET', `/q/${shortCode}`);
    assert.equal(qr.status, 302);
    assert.match(qr.headers.get('location')!, new RegExp(`/m/${slug}\\?via=qr$`));
    const qrLower = await api('GET', `/api/public/qr/${shortCode.toLowerCase()}`);
    assert.equal(qrLower.body.slug, slug);

    const unlistedSearch = await api('GET', '/api/public/search?q=lopez');
    assert.equal(unlistedSearch.body.results.length, 0, 'unlisted pages are not searchable');
    await api('PUT', `/api/memorials/${memorialId}/publishing`, { status: 'published', visibility: 'public' }, steven.token);
    const search = await api('GET', '/api/public/search?q=maria%20lop');
    assert.equal(search.body.results.length, 1);

    await new Promise((r) => setTimeout(r, 100));
    const admin = await api('GET', `/api/memorials/${memorialId}`, undefined, steven.token);
    assert.equal(admin.body.visits.fromQr, 1);
  });

  test('guestbook: memories wait for approval, bots ignored, spam limited', async () => {
    const leave = await api('POST', `/api/public/memorials/${slug}/tributes`, {
      authorName: 'Carmen R.', relationship: 'Sang next to her in the choir for 20 years',
      message: 'She taught me every harmony I know.',
    });
    assert.equal(leave.status, 202);
    const bot = await api('POST', `/api/public/memorials/${slug}/tributes`, { authorName: 'Bot', message: 'buy now', website: 'spam.example' });
    assert.equal(bot.status, 202);

    let page = await api('GET', `/api/public/memorials/${slug}`);
    assert.equal(page.body.tributes.length, 0, 'not shown until approved');

    const pending = await api('GET', `/api/memorials/${memorialId}/tributes?status=pending`, undefined, cousin.token);
    assert.equal(pending.body.tributes.length, 1, 'the bot was quietly dropped');
    const approve = await api('POST', `/api/memorials/${memorialId}/tributes/${pending.body.tributes[0].id}/approve`, undefined, cousin.token);
    assert.equal(approve.status, 200);

    page = await api('GET', `/api/public/memorials/${slug}`);
    assert.equal(page.body.tributes.length, 1);
    assert.equal(page.body.tributes[0].authorEmail, undefined, 'emails never shown publicly');

    for (let i = 0; i < 4; i++) {
      await api('POST', `/api/public/memorials/${slug}/tributes`, { authorName: 'Same person', message: `Memory ${i}` });
    }
    const limited = await api('POST', `/api/public/memorials/${slug}/tributes`, { authorName: 'Same person', message: 'one more' });
    assert.equal(limited.status, 429);
  });

  test('two owners: big actions need both', async () => {
    const url = `/api/memorials/${memorialId}/approvals`;

    const editorTries = await api('POST', url, { action: 'delete_memorial' }, cousin.token);
    assert.equal(editorTries.status, 403, 'editors cannot request deletion');

    const req1 = await api('POST', url, { action: 'change_slug', payload: { newSlug: 'maria-lopez' }, reason: 'shorter' }, steven.token);
    assert.equal(req1.status, 201);
    assert.equal(req1.body.approval.status, 'pending');
    const dupe = await api('POST', url, { action: 'change_slug', payload: { newSlug: 'maria-l' } }, steven.token);
    assert.equal(dupe.status, 409, 'one waiting request of each kind');

    const self = await api('POST', `${url}/${req1.body.approval.id}/approve`, undefined, steven.token);
    assert.equal(self.status, 403, 'cannot approve your own request');
    const ok = await api('POST', `${url}/${req1.body.approval.id}/approve`, undefined, sister.token);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.approval.status, 'executed');
    const moved = await api('GET', '/api/public/memorials/maria-lopez');
    assert.equal(moved.status, 200, 'new address works');
    const qrStill = await api('GET', `/api/public/qr/${shortCode}`);
    assert.equal(qrStill.body.slug, 'maria-lopez', 'the QR code follows the new address');

    const del = await api('POST', url, { action: 'delete_memorial', reason: 'test' }, sister.token);
    const reject = await api('POST', `${url}/${del.body.approval.id}/reject`, undefined, steven.token);
    assert.equal(reject.body.approval.status, 'rejected');
    assert.equal((await api('GET', '/api/public/memorials/maria-lopez')).status, 200, 'still up after a rejection');

    const transfer = await api('POST', url, { action: 'transfer_ownership', payload: { fromUserId: steven.user.id, toUserId: cousin.user.id } }, steven.token);
    const cancel = await api('POST', `${url}/${transfer.body.approval.id}/cancel`, undefined, sister.token);
    assert.equal(cancel.status, 403, 'only the requester can cancel');
    const doTransfer = await api('POST', `${url}/${transfer.body.approval.id}/approve`, undefined, sister.token);
    assert.equal(doTransfer.status, 200);
    const afterTransfer = await api('GET', `/api/memorials/${memorialId}`, undefined, steven.token);
    assert.equal(afterTransfer.body.myRole, 'editor');
    const luisNow = await api('GET', `/api/memorials/${memorialId}`, undefined, cousin.token);
    assert.equal(luisNow.body.myRole, 'owner');

    // Ana asks to remove Luis as owner; Luis agrees to step down.
    const remove = await api('POST', url, { action: 'remove_owner', payload: { userId: cousin.user.id } }, sister.token);
    const agreed = await api('POST', `${url}/${remove.body.approval.id}/approve`, undefined, cousin.token);
    assert.equal(agreed.status, 200);
    assert.equal(agreed.body.approval.status, 'executed');

    // Ana is now the only owner: she can act alone, but cannot remove herself.
    const removeSelf = await api('POST', url, { action: 'remove_owner', payload: { userId: sister.user.id } }, sister.token);
    assert.equal(removeSelf.status, 409, 'a memorial always keeps one owner');
    const solo = await api('POST', url, { action: 'delete_memorial' }, sister.token);
    assert.equal(solo.status, 201);
    assert.equal(solo.body.approval.status, 'executed', 'a sole owner acts alone');

    const gone = await api('GET', '/api/public/memorials/maria-lopez');
    assert.equal(gone.status, 404);
    const goneAdmin = await api('GET', `/api/memorials/${memorialId}`, undefined, sister.token);
    assert.equal(goneAdmin.status, 404);

    const history = await pool.query(`SELECT action FROM audit_log WHERE memorial_id = $1 ORDER BY id`, [memorialId]);
    assert.ok(history.rows.some((r) => r.action === 'approval.executed.delete_memorial'), 'it is all in the change history');
  });

  test('bad input gets clear errors', async () => {
    const badId = await api('GET', '/api/memorials/not-a-uuid', undefined, steven.token);
    assert.equal(badId.status, 400);
    const missing = await api('POST', '/api/memorials', { firstName: '' }, steven.token);
    assert.equal(missing.status, 400);
    assert.ok(Array.isArray(missing.body.fields));
    const brokenJson = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    assert.equal(brokenJson.status, 400);
    const nowhere = await api('GET', '/api/nothing-here');
    assert.equal(nowhere.status, 404);
  });
});
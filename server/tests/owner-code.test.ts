// Tests for the 6-digit sign-in code on family owners, backup codes, and the
// email reset (with its 48-hour wait) for a lost phone.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { config } from '../src/config';
import { pool } from '../src/db';
import { migrate } from '../src/migrations';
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
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const quiet = async <T>(work: () => Promise<T>) => {
  const original = console.log;
  console.log = () => {};
  try { return await work(); } finally { console.log = original; }
};
// Without email set up, emails are printed to the terminal. Catch them here.
async function catchEmails(work: () => Promise<unknown>): Promise<string[]> {
  const printed: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { printed.push(args.join(' ')); };
  try { await work(); } finally { console.log = original; }
  return printed.filter((p) => p.includes('Email (not sent'));
}
const register = async (email: string, name: string) =>
  (await api('POST', '/api/auth/register', { email, password: 'family-password', fullName: name })).body;
async function signIn(email: string, code: string) {
  const first = await api('POST', '/api/auth/login', { email, password: 'family-password' });
  return api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code });
}

before(async () => {
  await migrate(pool);
  await pool.query(`TRUNCATE users, memorials, audit_log, login_attempts RESTART IDENTITY CASCADE`);
  config.requireOwnerCode = true; // the other test files switch it off
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

describe('Sign-in code for family owners', () => {
  let rosa: any;
  let secret = '';
  let backupCodes: string[] = [];
  let memorialId = '';

  test('creating a memorial needs the code turned on first', async () => {
    rosa = await register('rosa@ex.com', 'Rosa');
    const r = await api('POST', '/api/memorials', { firstName: 'Ana', lastName: 'Ruiz' }, rosa.token);
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'code_required', 'the website knows to open the setup screen');
  });

  test('turning it on: QR code, confirm, 2 backup codes, other logins signed out', async () => {
    const setup = await api('POST', '/api/auth/code/setup', {}, rosa.token);
    assert.equal(setup.status, 200);
    assert.match(setup.body.qr, /^data:image\/png;base64,/);
    secret = setup.body.secret;

    assert.equal((await api('POST', '/api/auth/code/enable', { code: '000000' }, rosa.token)).status, 400);
    const on = await quiet(() => api('POST', '/api/auth/code/enable', { code: codeAt(secret, currentStep()) }, rosa.token));
    assert.equal(on.status, 200);
    backupCodes = on.body.backupCodes;
    assert.equal(backupCodes.length, 2);
    assert.match(backupCodes[0], /^[a-z0-9]{4}-[a-z0-9]{4}$/);
    assert.equal((await api('GET', '/api/auth/me', undefined, rosa.token)).status, 401, 'the old login is signed out');
    rosa.token = on.body.token;

    const m = await api('POST', '/api/memorials', { firstName: 'Ana', lastName: 'Ruiz' }, rosa.token);
    assert.equal(m.status, 201, 'now she can create the memorial');
    memorialId = m.body.memorial.id;
  });

  test('owners now sign in with password + code', async () => {
    const first = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
    assert.equal(first.body.codeRequired, true);
    const ok = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: codeAt(secret, currentStep() + 1) });
    assert.equal(ok.status, 200);
  });

  test('a backup code works once, in place of the app', async () => {
    const r = await signIn('rosa@ex.com', backupCodes[0].toUpperCase());
    assert.equal(r.status, 200, 'any capitals are fine');
    assert.equal(r.body.backupCodesLeft, 1);
    assert.equal((await signIn('rosa@ex.com', backupCodes[0])).status, 401, 'used up');
    const fresh = await api('POST', '/api/auth/code/backup-codes', {}, r.body.token);
    assert.equal(fresh.body.backupCodes.length, 2);
    assert.equal((await signIn('rosa@ex.com', backupCodes[1])).status, 401, 'old set replaced');
    backupCodes = fresh.body.backupCodes;
  });

  test('editors keep signing in with just a password', async () => {
    const ed = await register('ed@ex.com', 'Ed');
    const inv = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'ed@ex.com', role: 'editor' }, rosa.token);
    await api('POST', `/api/invitations/${inv.body.inviteLink.split('/invite/')[1]}/accept`, undefined, ed.token);
    assert.equal((await api('GET', `/api/memorials/${memorialId}`, undefined, ed.token)).status, 200);
    const r = await api('POST', '/api/auth/login', { email: 'ed@ex.com', password: 'family-password' });
    assert.ok(r.body.token);
  });

  test('someone made a co-owner is stopped until they turn on their code', async () => {
    const ben = await register('ben@ex.com', 'Ben');
    const inv = await api('POST', `/api/memorials/${memorialId}/invitations`, { email: 'ben@ex.com', role: 'owner' }, rosa.token);
    await api('POST', `/api/invitations/${inv.body.inviteLink.split('/invite/')[1]}/accept`, undefined, ben.token);
    const blocked = await api('GET', `/api/memorials/${memorialId}`, undefined, ben.token);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'code_required');

    const s = await api('POST', '/api/auth/code/setup', {}, ben.token);
    const on = await quiet(() => api('POST', '/api/auth/code/enable', { code: codeAt(s.body.secret, currentStep()) }, ben.token));
    assert.equal((await api('GET', `/api/memorials/${memorialId}`, undefined, on.body.token)).status, 200);
  });

  test('lost phone: the email reset waits 48 hours and tells the co-owner', async () => {
    const link = (email: string, kind: 'confirm' | 'cancel') => email.match(new RegExp(`/lost-code/${kind}/([A-Za-z0-9_-]+)`))![1];
    const first = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
    let emails = await catchEmails(() => api('POST', '/api/auth/lost-code', { codeToken: first.body.codeToken }));
    assert.equal(emails.length, 1);
    assert.match(emails[0], /To: rosa@ex.com/);
    const confirmToken = link(emails[0], 'confirm');

    let confirmed: any;
    emails = await catchEmails(async () => { confirmed = await api('POST', '/api/auth/lost-code/confirm', { token: confirmToken }); });
    assert.equal(confirmed.status, 200);
    const hours = (new Date(confirmed.body.takesEffectAt).getTime() - Date.now()) / 3_600_000;
    assert.ok(hours > 47.9 && hours <= 48, 'it waits 48 hours');
    assert.ok(emails.some((e) => /To: ben@ex.com/.test(e) && /resetting their sign-in code/.test(e)), 'the co-owner is emailed');
    const benLogin = await api('POST', '/api/auth/login', { email: 'ben@ex.com', password: 'family-password' });
    assert.equal(benLogin.body.codeRequired, true);
    assert.equal((await api('POST', '/api/auth/lost-code/confirm', { token: confirmToken })).status, 400, 'the link works once');

    // During the wait, the code is still needed.
    const waiting = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
    assert.equal(waiting.body.codeRequired, true);
    assert.ok(waiting.body.resetWaitingUntil);

    // 48 hours later, signing in turns the code off, and she sets up a new one.
    await pool.query(`UPDATE code_resets SET takes_effect_at = now() - interval '1 minute' WHERE confirmed_at IS NOT NULL AND cancelled_at IS NULL`);
    const after = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
    assert.ok(after.body.token, 'password alone now');
    const blocked = await api('GET', `/api/memorials/${memorialId}`, undefined, after.body.token);
    assert.equal(blocked.body.code, 'code_required', 'and she sets up a new code before managing the memorial');

    const s2 = await api('POST', '/api/auth/code/setup', {}, after.body.token);
    const on = await quiet(() => api('POST', '/api/auth/code/enable', { code: codeAt(s2.body.secret, currentStep()) }, after.body.token));
    secret = s2.body.secret;
    rosa.token = on.body.token;
  });

  test('the reset can be stopped by the cancel link, or by signing in with the real code', async () => {
    const link = (email: string, kind: 'confirm' | 'cancel') => email.match(new RegExp(`/lost-code/${kind}/([A-Za-z0-9_-]+)`))![1];
    const start = async () => {
      const first = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
      const [email] = await catchEmails(() => api('POST', '/api/auth/lost-code', { codeToken: first.body.codeToken }));
      await quiet(() => api('POST', '/api/auth/lost-code/confirm', { token: link(email, 'confirm') }));
      return link(email, 'cancel');
    };
    await pool.query(`TRUNCATE code_resets`);

    const cancelToken = await start();
    assert.equal((await api('POST', '/api/auth/lost-code/cancel', { token: cancelToken })).status, 200);
    assert.equal((await api('POST', '/api/auth/lost-code/cancel', { token: cancelToken })).status, 400, 'nothing left to cancel');

    await start();
    const ok = await signIn('rosa@ex.com', codeAt(secret, currentStep() + 1));
    assert.equal(ok.status, 200);
    await pool.query(`UPDATE code_resets SET takes_effect_at = now() - interval '1 minute'`);
    const later = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
    assert.equal(later.body.codeRequired, true, 'the real code cancelled the reset, so the code stays on');
  });

    test('when the code is optional, an owner can turn it off, but only with a code', async () => {
    config.requireOwnerCode = false;
    try {
      assert.equal((await api('POST', '/api/auth/code/disable', { code: '000000' }, rosa.token)).status, 400, 'a wrong code is refused');
      await pool.query(`UPDATE users SET totp_last_step = NULL WHERE email = 'rosa@ex.com'`); // allow a fresh code in this test
      const off = await quiet(() => api('POST', '/api/auth/code/disable', { code: codeAt(secret, currentStep()) }, rosa.token));
      assert.equal(off.status, 200, JSON.stringify(off.body));
      assert.equal((await api('GET', '/api/auth/me', undefined, rosa.token)).status, 401, 'other logins are signed out');
      const r = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'family-password' });
      assert.ok(r.body.token, 'password alone now');
      assert.equal((await api('GET', `/api/memorials/${memorialId}`, undefined, r.body.token)).status, 200, 'and she can still manage the memorial');
    } finally {
      config.requireOwnerCode = true;
    }
  });

  test('site support codes cannot be set up from the website', async () => {
    const s = await register('helper@ex.com', 'Helper');
    await pool.query(`UPDATE users SET site_role = 'support' WHERE email = 'helper@ex.com'`);
    assert.equal((await api('POST', '/api/auth/code/setup', {}, s.token)).status, 403);
  });
});
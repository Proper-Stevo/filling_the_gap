// Tests for the 6-digit sign-in code on site support accounts.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { makeStaff, newCode, removeStaff } from '../src/adminSetup';
import { createApp } from '../src/app';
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

before(async () => {
  await migrate(pool);
  await pool.query(`TRUNCATE users, memorials, audit_log, login_attempts RESTART IDENTITY CASCADE`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

describe('Sign-in code for site support', () => {
  let secret = '';
  let oldToken = '';
  const login = () => api('POST', '/api/auth/login', { email: 'staff@ex.com', password: 'staff-password' });

  test('becoming admin turns the code on at once and signs out old logins', async () => {
    const r = await api('POST', '/api/auth/register', { email: 'staff@ex.com', password: 'staff-password', fullName: 'Sam Staff' });
    oldToken = r.body.token;
    const made = await makeStaff('staff@ex.com');
    assert.ok(made);
    assert.match(made!.link, /^otpauth:\/\/totp\//);
    secret = made!.secret;
    assert.equal((await api('GET', '/api/auth/me', undefined, oldToken)).status, 401, 'the login from before is signed out');
  });

  test('site support cannot set up a code from the website', async () => {
    const r = await api('POST', '/api/auth/register', { email: 'sup@ex.com', password: 'staff-password', fullName: 'Sue' });
    await pool.query(`UPDATE users SET site_role = 'support' WHERE email = 'sup@ex.com'`);
    assert.equal((await api('POST', '/api/auth/code/setup', {}, r.body.token)).status, 403);
    assert.equal((await api('POST', '/api/auth/code/enable', { code: '123456' }, r.body.token)).status, 403);
  });

  test('signing in takes the password and then the code', async () => {
    const first = await login();
    assert.equal(first.status, 200);
    assert.equal(first.body.codeRequired, true);
    assert.equal(first.body.token, undefined, 'no login yet after just the password');
    assert.equal((await api('GET', '/api/auth/me', undefined, first.body.codeToken)).status, 401, 'the in-between pass is not a login');

    const wrong = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: '123456' });
    assert.equal(wrong.status, 401);

    const code = codeAt(secret, currentStep());
    const ok = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.mfa, true);
    assert.equal((await api('GET', '/api/admin/cases', undefined, ok.body.token)).status, 200);

    const again = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code });
    assert.equal(again.status, 401, 'each code works once');
  });

  test('wrong codes count toward the wrong-password limit', async () => {
    await pool.query(`TRUNCATE login_attempts`);
    const first = await login();
    for (let i = 0; i < 5; i++) {
      await quiet(() => api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: '111111' }));
    }
    const paused = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: codeAt(secret, currentStep() + 1) });
    assert.equal(paused.status, 429);
    await pool.query(`TRUNCATE login_attempts`);
  });

  test('a new phone: --reset-code makes a new code and the old one stops working', async () => {
    const fresh = await newCode('staff@ex.com');
    assert.ok(fresh);
    assert.notEqual(fresh!.secret, secret);
    const first = await login();
    const old = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: codeAt(secret, currentStep()) });
    assert.equal(old.status, 401, 'the lost phone no longer works');
    const ok = await api('POST', '/api/auth/login/code', { codeToken: first.body.codeToken, code: codeAt(fresh!.secret, currentStep()) });
    assert.equal(ok.status, 200);
    secret = fresh!.secret;
  });

  test('a staff account with no code cannot open support', async () => {
    const r = await api('POST', '/api/auth/register', { email: 'old@ex.com', password: 'staff-password', fullName: 'Ola' });
    await pool.query(`UPDATE users SET site_role = 'admin' WHERE email = 'old@ex.com'`); // made the old way
    const blocked = await api('GET', '/api/admin/cases', undefined, r.body.token);
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.error, /make-admin/);
  });

  test('removing the admin role takes the code away too', async () => {
    assert.equal(await removeStaff('staff@ex.com'), 'Sam Staff');
    const r = await login();
    assert.ok(r.body.token, 'signs in as a normal family account');
    assert.equal(r.body.codeRequired, undefined);
    assert.equal((await api('GET', '/api/admin/cases', undefined, r.body.token)).status, 403);
  });

  test('families sign in as before, with no code', async () => {
    await api('POST', '/api/auth/register', { email: 'fam@ex.com', password: 'family-password', fullName: 'Fay' });
    const r = await api('POST', '/api/auth/login', { email: 'fam@ex.com', password: 'family-password' });
    assert.ok(r.body.token);
    assert.equal(r.body.codeRequired, undefined);
  });
});
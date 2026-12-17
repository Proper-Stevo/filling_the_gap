// Tests for password reset.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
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
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Without email set up, emails are printed to the terminal. Catch them here.
async function catchEmails(work: () => Promise<unknown>): Promise<string[]> {
  const printed: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { printed.push(args.join(' ')); };
  try { await work(); } finally { console.log = original; }
  return printed.filter((p) => p.includes('Email (not sent'));
}
const linkIn = (email: string) => email.match(/\/reset-password\/([A-Za-z0-9_-]+)/)?.[1] ?? '';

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

describe('Password reset', () => {
  let oldToken = '';
  let resetToken = '';

  test('setup: an account that is signed in', async () => {
    const r = await api('POST', '/api/auth/register', { email: 'rosa@ex.com', password: 'first-password', fullName: 'Rosa' });
    oldToken = r.body.token;
    assert.equal((await api('GET', '/api/auth/me', undefined, oldToken)).status, 200);
  });

  test('asking for a reset gives the same answer for unknown emails', async () => {
    const emails = await catchEmails(async () => {
      const known = await api('POST', '/api/auth/forgot-password', { email: 'rosa@ex.com' });
      const unknown = await api('POST', '/api/auth/forgot-password', { email: 'nobody@ex.com' });
      assert.equal(known.status, 200);
      assert.equal(unknown.status, 200);
      assert.equal(known.body.message, unknown.body.message, 'no way to tell who has an account');
    });
    assert.equal(emails.length, 1, 'only the real account gets an email');
    assert.match(emails[0], /To: rosa@ex.com/);
    resetToken = linkIn(emails[0]);
    assert.ok(resetToken.length > 20);
    const stored = await pool.query(`SELECT token_hash FROM auth_tokens WHERE purpose = 'reset_password'`);
    assert.notEqual(stored.rows[0].token_hash, resetToken, 'only a hash of the link is stored');
  });

  test('a newer link replaces the older one', async () => {
    const emails = await catchEmails(() => api('POST', '/api/auth/forgot-password', { email: 'rosa@ex.com' }));
    const newer = linkIn(emails[0]);
    assert.equal((await api('GET', `/api/auth/reset-password/${resetToken}`)).status, 400, 'old link stops working');
    const check = await api('GET', `/api/auth/reset-password/${newer}`);
    assert.equal(check.status, 200);
    assert.equal(check.body.email, 'rosa@ex.com');
    resetToken = newer;
  });

  test('resetting changes the password and signs out other devices', async () => {
    const short = await api('POST', '/api/auth/reset-password', { token: resetToken, password: 'short' });
    assert.equal(short.status, 400);

    let done: any;
    const emails = await catchEmails(async () => {
      done = await api('POST', '/api/auth/reset-password', { token: resetToken, password: 'new-password-2' });
    });
    assert.equal(done.status, 200);
    assert.ok(done.body.token, 'signed in right away');
    assert.ok(emails.some((e) => /Your password was changed/.test(e)), 'a heads-up email is sent');

    assert.equal((await api('GET', '/api/auth/me', undefined, oldToken)).status, 401, 'old login no longer works');
    assert.equal((await api('GET', '/api/auth/me', undefined, done.body.token)).status, 200);

    const oldPw = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'first-password' });
    assert.equal(oldPw.status, 401);
    const newPw = await api('POST', '/api/auth/login', { email: 'rosa@ex.com', password: 'new-password-2' });
    assert.equal(newPw.status, 200);
    assert.equal((await api('GET', '/api/auth/me', undefined, newPw.body.token)).status, 200);
  });

  test('a link works only once', async () => {
    const again = await api('POST', '/api/auth/reset-password', { token: resetToken, password: 'third-password' });
    assert.equal(again.status, 400);
  });

  test('expired links do not work', async () => {
    const emails = await catchEmails(() => api('POST', '/api/auth/forgot-password', { email: 'rosa@ex.com' }));
    const t = linkIn(emails[0]);
    await pool.query(`UPDATE auth_tokens SET expires_at = now() - interval '1 minute' WHERE used_at IS NULL`);
    assert.equal((await api('POST', '/api/auth/reset-password', { token: t, password: 'whatever-123' })).status, 400);
  });

  test('no more than 3 reset emails an hour', async () => {
    // 3 were already sent in the last hour (first, newer, expired).
    const emails = await catchEmails(() => api('POST', '/api/auth/forgot-password', { email: 'rosa@ex.com' }));
    assert.equal(emails.length, 0);
  });
});
// Tests for confirming the email on new accounts.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { config } from '../src/config';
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
const linkFrom = (email: string) => email.match(/\/confirm-email\/([A-Za-z0-9_-]+)/)![1];

before(async () => {
  await migrate(pool);
  await pool.query(`TRUNCATE users, memorials, audit_log, login_attempts RESTART IDENTITY CASCADE`);
  config.requireEmailConfirmed = true; // the other test files switch it off
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server.close();
  await pool.end();
});

describe('Confirming the email on new accounts', () => {
  let token = '';
  let firstLink = '';

  test('signing up emails a confirmation link', async () => {
    let r: any;
    const emails = await catchEmails(async () => {
      r = await api('POST', '/api/auth/register', { email: 'nina@ex.com', password: 'family-password', fullName: 'Nina' });
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.user.emailConfirmed, false);
    assert.equal(emails.length, 1);
    assert.match(emails[0], /To: nina@ex.com/);
    firstLink = linkFrom(emails[0]);
    token = r.body.token;
    assert.equal((await api('GET', '/api/auth/me', undefined, token)).body.user.emailConfirmed, false);
  });

  test('creating a memorial waits until the email is confirmed', async () => {
    const r = await api('POST', '/api/memorials', { firstName: 'Ana', lastName: 'Ruiz' }, token);
    assert.equal(r.status, 403);
    assert.equal(r.body.code, 'email_unconfirmed');
  });

  test('"Send it again" replaces the old link, and the new one confirms once', async () => {
    let r: any;
    const emails = await catchEmails(async () => { r = await api('POST', '/api/auth/confirm-email/resend', {}, token); });
    assert.equal(r.status, 200);
    assert.equal(emails.length, 1);
    assert.equal((await api('POST', '/api/auth/confirm-email', { token: firstLink })).status, 400, 'the old link stopped working');

    const ok = await api('POST', '/api/auth/confirm-email', { token: linkFrom(emails[0]) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.email, 'nina@ex.com');
    assert.equal((await api('POST', '/api/auth/confirm-email', { token: linkFrom(emails[0]) })).status, 400, 'each link works once');

    assert.equal((await api('GET', '/api/auth/me', undefined, token)).body.user.emailConfirmed, true);
    const m = await api('POST', '/api/memorials', { firstName: 'Ana', lastName: 'Ruiz' }, token);
    assert.equal(m.status, 201, JSON.stringify(m.body));
  });

  test('resetting the password also confirms the email', async () => {
    await quiet(() => api('POST', '/api/auth/register', { email: 'omar@ex.com', password: 'family-password', fullName: 'Omar' }));
    const emails = await catchEmails(() => api('POST', '/api/auth/forgot-password', { email: 'omar@ex.com' }));
    const resetToken = emails[0].match(/\/reset-password\/([A-Za-z0-9_-]+)/)![1];
    const r = await quiet(() => api('POST', '/api/auth/reset-password', { token: resetToken, password: 'new-password-1' }));
    assert.equal(r.status, 200);
    assert.equal(r.body.user.emailConfirmed, true);
  });
});
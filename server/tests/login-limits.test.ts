// Tests for the wrong-password limits.
// Like the other tests, this wipes the database it points at. Use the TEST database.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { AddressInfo } from 'node:net';
import { createApp } from '../src/app';
import { pool } from '../src/db';
import { migrate } from '../src/migrations';

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
const post = async (url: string, body: unknown) => {
  const res = await fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const login = (email: string, password: string) => post('/api/auth/login', { email, password });

// Without email set up, emails are printed to the terminal. Catch them here.
async function catchEmails(work: () => Promise<unknown>): Promise<string[]> {
  const printed: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => { printed.push(args.join(' ')); };
  try { await work(); } finally { console.log = original; }
  return printed.filter((p) => p.includes('Email (not sent'));
}

before(async () => {
  await migrate(pool);
  await pool.query(`TRUNCATE users, memorials, audit_log RESTART IDENTITY CASCADE`);
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await post('/api/auth/register', { email: 'rosa@ex.com', password: 'right-password', fullName: 'Rosa' });
});
beforeEach(async () => {
  await pool.query(`TRUNCATE login_attempts`);
});
after(async () => {
  server.close();
  await pool.end();
});

test('5 wrong passwords pause sign-in, even with the right one', async () => {
  let emails: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const caught = await catchEmails(async () => {
      assert.equal((await login('rosa@ex.com', `wrong-${i}`)).status, 401);
    });
    emails = emails.concat(caught);
  }
  assert.equal(emails.length, 1, 'the owner gets one heads-up email');
  assert.match(emails[0], /Someone tried to sign in/);

  const paused = await login('rosa@ex.com', 'right-password');
  assert.equal(paused.status, 429);
  assert.match(paused.body.error, /paused for 15 minutes/);
});

test('the pause ends after 15 minutes', async () => {
  for (let i = 0; i < 5; i++) await login('rosa@ex.com', 'wrong');
  await pool.query(`UPDATE login_attempts SET created_at = now() - interval '16 minutes'`);
  assert.equal((await login('rosa@ex.com', 'right-password')).status, 200);
});

test('the right password starts the count over', async () => {
  for (let i = 0; i < 4; i++) await login('rosa@ex.com', 'wrong');
  assert.equal((await login('rosa@ex.com', 'right-password')).status, 200);
  for (let i = 0; i < 4; i++) await login('rosa@ex.com', 'wrong');
  assert.equal((await login('rosa@ex.com', 'right-password')).status, 200, 'still not paused');
});

test('unknown emails are paused the same way, so nothing is revealed', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('nobody@ex.com', 'wrong')).status, 401);
  assert.equal((await login('nobody@ex.com', 'wrong')).status, 429);
});

test('one connection trying many emails is paused after 20 wrong tries', async () => {
  for (let i = 0; i < 20; i++) await login(`guess${i}@ex.com`, 'wrong');
  const r = await login('rosa@ex.com', 'right-password');
  assert.equal(r.status, 429);
  assert.match(r.body.error, /this connection/);
});
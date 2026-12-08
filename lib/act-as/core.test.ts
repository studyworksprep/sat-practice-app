import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SessionCookieJar,
  actAsHomePath,
  formatActAsCookie,
  isActAsBlockedPath,
  isStaffSessionTimestamp,
  isSupabaseAuthCookie,
  newActAsSecret,
  openSession,
  parseActAsCookie,
  roleMayActAs,
  safeReturnPath,
  sealSession,
  sha256Hex,
} from './core.ts';

const ID = '5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f';

test('the cookie round-trips and rejects anything malformed', () => {
  const secret = newActAsSecret();
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(secret, newActAsSecret());
  assert.deepEqual(parseActAsCookie(formatActAsCookie(ID, secret)), { id: ID, secret });

  for (const bad of [
    undefined,
    null,
    '',
    ID,
    `${ID}.`,
    `${ID}.short`,
    `not-a-uuid.${secret}`,
    `${ID}.${secret}=`,
    `${ID}.${secret}.extra`,
  ]) {
    assert.equal(parseActAsCookie(bad), null, String(bad));
  }
});

test('sha256Hex matches the digest the SQL functions compute', async () => {
  // encode(sha256(convert_to('abc', 'UTF8')), 'hex') in Postgres.
  assert.equal(
    await sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('only Supabase session cookies count as auth cookies', () => {
  assert.ok(isSupabaseAuthCookie('sb-abc123-auth-token'));
  assert.ok(isSupabaseAuthCookie('sb-abc123-auth-token.0'));
  assert.ok(isSupabaseAuthCookie('sb-abc123-auth-token.12'));
  // The PKCE verifier belongs to whoever is at the keyboard.
  assert.equal(isSupabaseAuthCookie('sb-abc123-auth-token-code-verifier'), false);
  assert.equal(isSupabaseAuthCookie('sw-act-as'), false);
  assert.equal(isSupabaseAuthCookie('preferences'), false);
});

test('the jar keeps session cookies only and tracks changes', () => {
  const jar = SessionCookieJar.from([
    { name: 'sb-x-auth-token.0', value: 'a' },
    { name: 'sb-x-auth-token.1', value: 'b' },
    { name: 'preferences', value: 'nope' },
    { name: 'sb-x-auth-token.2', value: '' },
    { name: 42, value: 'nope' },
    null,
  ]);
  assert.equal(jar.size, 2);
  assert.equal(jar.dirty, false);

  // Writing the same value is not a change.
  jar.apply([{ name: 'sb-x-auth-token.0', value: 'a' }]);
  assert.equal(jar.dirty, false);

  // A refresh: new value for chunk 0, chunk 1 cleared, other names ignored.
  jar.apply([
    { name: 'sb-x-auth-token.0', value: 'a2' },
    { name: 'sb-x-auth-token.1', value: '' },
    { name: 'sw-act-as', value: 'ignored' },
  ]);
  assert.equal(jar.dirty, true);
  assert.deepEqual(jar.toJSON(), [{ name: 'sb-x-auth-token.0', value: 'a2' }]);

  assert.equal(SessionCookieJar.from('not an array').size, 0);
  assert.equal(SessionCookieJar.from(null).size, 0);
});

test('a sealed session opens only with both secrets', async () => {
  const cookies = [
    { name: 'sb-x-auth-token.0', value: 'base64-abc_DEF-123' },
    { name: 'sb-x-auth-token.1', value: 'xyz' },
  ];
  const sessionSecret = newActAsSecret();
  const serverSecret = 'server-only-key';
  const sealed = await sealSession(cookies, sessionSecret, serverSecret);

  // Safe as an HTTP header value and as a JSON string; reveals nothing.
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
  assert.ok(!sealed.includes('abc_DEF'));
  // Sealing twice never repeats (fresh nonce each time).
  assert.notEqual(sealed, await sealSession(cookies, sessionSecret, serverSecret));

  assert.deepEqual((await openSession(sealed, sessionSecret, serverSecret))?.toJSON(), cookies);

  // What the staff member holds (the cookie secret) is not enough…
  assert.equal(await openSession(sealed, sessionSecret, 'some-other-server-key'), null);
  // …and neither is the server key with another session's secret.
  assert.equal(await openSession(sealed, newActAsSecret(), serverSecret), null);
  assert.equal(await openSession(sealed, '', serverSecret), null);
  assert.equal(await openSession(sealed, sessionSecret, ''), null);

  // Tampering and junk do not open.
  const [v, iv, data] = sealed.split('.');
  const flipped = data.slice(0, -2) + (data.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(await openSession(`${v}.${iv}.${flipped}`, sessionSecret, serverSecret), null);
  for (const junk of [null, undefined, '', 'v1', 'v1..', 'v2.' + iv + '.' + data, sealed + '.x', 42, cookies]) {
    assert.equal(await openSession(junk, sessionSecret, serverSecret), null, String(junk));
  }

  await assert.rejects(() => sealSession(cookies, sessionSecret, ''));
});

test('a session lands on the target role’s own home', () => {
  assert.equal(actAsHomePath('student'), '/dashboard');
  assert.equal(actAsHomePath('practice'), '/practice/start');
  assert.equal(actAsHomePath('teacher'), '/tutor/dashboard');
  assert.equal(actAsHomePath('manager'), '/tutor/dashboard');
  assert.equal(actAsHomePath('admin'), '/admin');
  assert.equal(actAsHomePath('contributor'), '/contribute');
  assert.equal(actAsHomePath(null), '/dashboard');
});

test('account, billing and sign-in surfaces are closed during a session', () => {
  for (const path of [
    '/account',
    '/account/billing',
    '/auth/update-password',
    '/login',
    '/api/billing/create-checkout',
    '/api/billing/create-portal',
  ]) {
    assert.ok(isActAsBlockedPath(path), path);
  }
  // /subscribe stays open: an unsubscribed student is sent there.
  for (const path of ['/subscribe', '/dashboard', '/accounting', '/practice/start', '/api/practice/time-ping']) {
    assert.equal(isActAsBlockedPath(path), false, path);
  }
});

test('return paths must stay on this site', () => {
  assert.equal(safeReturnPath('/tutor/students/abc?tab=tests'), '/tutor/students/abc?tab=tests');
  assert.equal(safeReturnPath('/'), '/');
  for (const bad of ['', null, undefined, 'https://evil.example', '//evil.example', '/\\evil.example', 'tutor', `/${'a'.repeat(600)}`]) {
    assert.equal(safeReturnPath(bad), null, String(bad));
  }
});

test('the role half of the rule mirrors can_act_as', () => {
  for (const target of ['admin', 'manager', 'teacher', 'student', 'practice', 'contributor']) {
    assert.ok(roleMayActAs('admin', target), `admin -> ${target}`);
    assert.equal(roleMayActAs('student', target), false, `student -> ${target}`);
    assert.equal(roleMayActAs('practice', target), false, `practice -> ${target}`);
    assert.equal(roleMayActAs('contributor', target), false, `contributor -> ${target}`);
  }
  assert.ok(roleMayActAs('manager', 'teacher'));
  assert.ok(roleMayActAs('manager', 'student'));
  assert.ok(roleMayActAs('manager', 'practice'));
  assert.equal(roleMayActAs('manager', 'manager'), false);
  assert.equal(roleMayActAs('manager', 'admin'), false);
  assert.ok(roleMayActAs('teacher', 'student'));
  assert.ok(roleMayActAs('teacher', 'practice'));
  assert.equal(roleMayActAs('teacher', 'teacher'), false);
  assert.equal(roleMayActAs('teacher', 'admin'), false);
  assert.equal(roleMayActAs('teacher', null), false);
});

test('auth timestamps made by a staff session are recognised', () => {
  const history = [{ startedAt: '2026-12-07T15:00:10.000Z' }];
  // The login is minted a moment before the session row is written.
  assert.ok(isStaffSessionTimestamp('2026-12-07T15:00:08.500Z', history));
  assert.ok(isStaffSessionTimestamp('2026-12-07T15:00:10.000Z', history));
  // The student's own sign-ins, before and after.
  assert.equal(isStaffSessionTimestamp('2026-12-07T14:30:00.000Z', history), false);
  assert.equal(isStaffSessionTimestamp('2026-12-07T15:20:00.000Z', history), false);
  assert.equal(isStaffSessionTimestamp(null, history), false);
  assert.equal(isStaffSessionTimestamp('2026-12-07T15:00:09.000Z', []), false);
});

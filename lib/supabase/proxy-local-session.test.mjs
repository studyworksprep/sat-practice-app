// The proxy's two ways of checking a session (lib/supabase/session-user.ts)
// and its short memory of passed gates (lib/gate-passes.ts), run against
// a stand-in auth server that signs tokens with ES256 as production does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server.js';

const require = createRequire(import.meta.url);
const source = (await readFile(new URL('../../proxy.js', import.meta.url), 'utf8'))
  .replace("'next/server'", JSON.stringify(pathToFileURL(require.resolve('next/server.js')).href))
  .replace("'@supabase/ssr'", JSON.stringify(pathToFileURL(require.resolve('@supabase/ssr')).href))
  .replace("'./lib/flags'", JSON.stringify(new URL('../flags.ts', import.meta.url).href))
  .replace("'./lib/act-as/core'", JSON.stringify(new URL('../act-as/core.ts', import.meta.url).href))
  .replace("'./lib/act-as/overlay'", JSON.stringify(new URL('../act-as/overlay.ts', import.meta.url).href))
  .replace("'./lib/supabase/timeout-fetch'", JSON.stringify(new URL('./timeout-fetch.ts', import.meta.url).href))
  .replace("'./lib/supabase/session-user'", JSON.stringify(new URL('./session-user.ts', import.meta.url).href))
  .replace("'./lib/gate-passes'", JSON.stringify(new URL('../gate-passes.ts', import.meta.url).href));
const { proxy } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const SUPABASE_URL = 'https://local-session-test.supabase.co';
const COOKIE_NAME = 'sb-local-session-test-auth-token';
const KEY = 'test-publishable-key';
const CHECK_HEADER = 'x-sw-session-check';

const signing = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const stranger = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwks = { keys: [{ ...signing.publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'ES256', use: 'sig' }] };
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function sessionCookie(userId, { signedBy = signing.privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = encode({ alg: 'ES256', typ: 'JWT', kid: 'key-1' });
  const body = encode({ sub: userId, exp: now + 3600, iat: now, role: 'authenticated', app_metadata: {} });
  const signature = createSign('SHA256').update(`${head}.${body}`)
    .sign({ key: signedBy, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `${COOKIE_NAME}=base64-` + Buffer.from(JSON.stringify({
    access_token: `${head}.${body}.${signature}`,
    refresh_token: 'refresh-token',
    expires_at: now + 3600,
    expires_in: 3600,
    token_type: 'bearer',
    user: { id: userId },
  })).toString('base64url');
}

async function withServer({ role = 'teacher', subscribed = true } = {}, run) {
  const previous = { fetch: globalThis.fetch, url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = KEY;
  const state = { role, subscribed };
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    assert.equal(url.origin, SUPABASE_URL, 'the test must never contact a real server');
    calls.push(url.pathname);
    let data;
    if (url.pathname === '/auth/v1/.well-known/jwks.json') data = jwks;
    else if (url.pathname === '/auth/v1/user') data = { id: 'from-the-auth-server', app_metadata: {} };
    else if (url.pathname === '/rest/v1/profiles') data = [{ role: state.role, subscription_exempt: false }];
    else if (url.pathname === '/rest/v1/feature_flags') data = [];
    else if (url.pathname === '/rest/v1/subscriptions') data = state.subscribed ? [{ status: 'active' }] : [];
    else assert.fail(`Unexpected request: ${url.pathname}`);
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    await run(calls, state);
  } finally {
    globalThis.fetch = previous.fetch;
    for (const [name, value] of [['NEXT_PUBLIC_SUPABASE_URL', previous.url], ['NEXT_PUBLIC_SUPABASE_ANON_KEY', previous.key]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function request(path, cookie, { method = 'GET', headers = {} } = {}) {
  return new NextRequest(`https://app.example${path}`, { method, headers: { cookie, ...headers } });
}
// What the proxy forwards to the app in a request header.
const forwarded = (response, name) => response.headers.get(`x-middleware-request-${name}`);
const count = (calls, path) => calls.filter((c) => c === path).length;

test('a page load checks the token here and never asks the auth server', async () => {
  await withServer({}, async (calls) => {
    const userId = randomUUID();
    for (let i = 0; i < 2; i++) {
      const response = await proxy(request('/account', sessionCookie(userId)));
      assert.equal(response.status, 200);
      assert.equal(forwarded(response, 'x-user-id'), userId);
      assert.equal(forwarded(response, CHECK_HEADER), 'proxy');
    }
    assert.equal(count(calls, '/auth/v1/user'), 0);
    assert.ok(count(calls, '/auth/v1/.well-known/jwks.json') <= 1, 'signing keys are fetched once and kept');
  });
});

test('a request that can change something asks the auth server', async () => {
  await withServer({}, async (calls) => {
    const response = await proxy(request('/account', sessionCookie(randomUUID()), { method: 'POST', headers: { 'next-action': 'abc' } }));
    assert.equal(count(calls, '/auth/v1/user'), 1);
    // The auth server's answer is the one used, not the token's.
    assert.equal(forwarded(response, 'x-user-id'), 'from-the-auth-server');
  });
});

test('a token signed by anyone else is signed out', async () => {
  await withServer({}, async (calls) => {
    const response = await proxy(request('/tutor/roster', sessionCookie(randomUUID(), { signedBy: stranger.privateKey })));
    assert.equal(forwarded(response, 'x-user-id'), null);
    assert.equal(count(calls, '/rest/v1/profiles'), 0);
  });
});

test('a request cannot arrive claiming the proxy checked it', async () => {
  await withServer({}, async () => {
    for (const path of ['/logo.svg', '/api/public/thing', '/api/webhooks/stripe']) {
      const response = await proxy(request(path, '', { headers: { [CHECK_HEADER]: 'proxy' } }));
      // Present only when the proxy replaced the request's headers; it
      // lists the ones that survive.
      const kept = response.headers.get('x-middleware-override-headers');
      assert.notEqual(kept, null, `${path} must replace the request headers`);
      assert.ok(!kept.split(',').includes(CHECK_HEADER), `${path} must drop the claim`);
      assert.equal(forwarded(response, CHECK_HEADER), null);
    }
  });
});

test('a passed gate is not looked up again for the next requests', async () => {
  await withServer({ role: 'teacher', subscribed: true }, async (calls) => {
    const cookie = sessionCookie(randomUUID());
    assert.equal((await proxy(request('/tutor/roster', cookie))).status, 200);
    assert.equal(count(calls, '/rest/v1/profiles'), 1);
    assert.equal(count(calls, '/rest/v1/subscriptions'), 1);
    calls.length = 0;
    assert.equal((await proxy(request('/tutor/assignments', cookie))).status, 200);
    assert.deepEqual(calls, [], 'the second page makes no Supabase call at all');
    // Another user is looked up on their own account.
    assert.equal((await proxy(request('/tutor/roster', sessionCookie(randomUUID())))).status, 200);
    assert.equal(count(calls, '/rest/v1/profiles'), 1);
  });
});

test('a refusal is never remembered: subscribing lets the next request in', async () => {
  await withServer({ role: 'teacher', subscribed: false }, async (calls, state) => {
    const cookie = sessionCookie(randomUUID());
    for (let i = 0; i < 2; i++) {
      const refused = await proxy(request('/tutor/roster', cookie));
      assert.equal(new URL(refused.headers.get('location')).pathname, '/subscribe');
    }
    assert.equal(count(calls, '/rest/v1/subscriptions'), 2);
    state.subscribed = true;
    assert.equal((await proxy(request('/tutor/roster', cookie))).status, 200);
  });
});

test('a practice-only account is refused every time, and let in once upgraded', async () => {
  await withServer({ role: 'practice' }, async (calls, state) => {
    const cookie = sessionCookie(randomUUID());
    for (let i = 0; i < 2; i++) {
      const refused = await proxy(request('/dashboard', cookie));
      assert.equal(new URL(refused.headers.get('location')).pathname, '/practice/start');
    }
    assert.equal(count(calls, '/rest/v1/profiles'), 2);
    state.role = 'student';
    assert.equal((await proxy(request('/dashboard', cookie))).status, 200);
  });
});

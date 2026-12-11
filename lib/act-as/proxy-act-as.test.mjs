// "Sign in as" through the real proxy, against a fake Supabase.
//
// What these pin down:
//   - a live session hands the TARGET's session to the app in a
//     request header, and never puts it on the response (the browser
//     must not get the target's tokens);
//   - everything else — an ended session, a lost one, someone else's
//     cookie — falls back to the staff member, and stops the request
//     rather than running it as the wrong person;
//   - only the proxy can mark a request as "acting as".
//
// Same loading trick as lib/supabase/proxy-session.test.mjs: proxy.js
// is imported from source with its bare/relative imports resolved.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server.js';
import { createServerClient } from '@supabase/ssr';
import { openSession, sealSession } from './core.ts';

const require = createRequire(import.meta.url);
const source = (await readFile(new URL('../../proxy.js', import.meta.url), 'utf8'))
  .replace("'next/server'", JSON.stringify(pathToFileURL(require.resolve('next/server.js')).href))
  .replace("'@supabase/ssr'", JSON.stringify(pathToFileURL(require.resolve('@supabase/ssr')).href))
  .replace("'./lib/flags'", JSON.stringify(new URL('../flags.ts', import.meta.url).href))
  .replace("'./lib/act-as/core'", JSON.stringify(new URL('./core.ts', import.meta.url).href))
  .replace("'./lib/act-as/overlay'", JSON.stringify(new URL('./overlay.ts', import.meta.url).href))
  .replace("'./lib/supabase/timeout-fetch'", JSON.stringify(new URL('../supabase/timeout-fetch.ts', import.meta.url).href))
  .replace("'./lib/supabase/session-user'", JSON.stringify(new URL('../supabase/session-user.ts', import.meta.url).href))
  .replace("'./lib/gate-passes'", JSON.stringify(new URL('../gate-passes.ts', import.meta.url).href));
const { proxy } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const SUPABASE_URL = 'https://act-as-test.supabase.co';
const COOKIE_NAME = 'sb-act-as-test-auth-token';
const KEY = 'test-publishable-key';
const ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const TARGET_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_ID = '44444444-4444-4444-8444-444444444444';
const SESSION_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECRET = 'S'.repeat(43);
const SERVER_SECRET = 'test-service-role-key';
const ACT_AS = `${SESSION_ID}.${SECRET}`;

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const decode = (text) => JSON.parse(Buffer.from(text, 'base64url').toString());

/** A token the fake server can read back: who it is for and which one. */
function accessToken(sub, tag, expiresAt) {
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, tag, exp: expiresAt })}.sig`;
}

function sessionCookieValue({ sub, tag, expiresIn = 3600 }) {
  const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
  return 'base64-' + encode({
    access_token: accessToken(sub, tag, expiresAt),
    refresh_token: `${tag}-refresh`,
    expires_at: expiresAt,
    expires_in: expiresIn,
    token_type: 'bearer',
    user: { id: sub },
  });
}

const actorCookie = () => sessionCookieValue({ sub: ACTOR_ID, tag: 'actor' });

function readSessionCookie(value) {
  return decode(value.slice('base64-'.length));
}

const forwardedHeader = (response) => response.headers.get('x-middleware-request-x-act-as-session');

/** The session the proxy handed to the app, opened the way the server
 *  Supabase client opens it: as [{name, value}], or null. */
async function forwardedSession(response) {
  const jar = await openSession(forwardedHeader(response), SECRET, SERVER_SECRET);
  return jar ? jar.toJSON() : null;
}

/**
 * Fake auth + REST server. `stored` is what act_as_resolve returns
 * (null = no live session). `targetIs` lets a test make the stored
 * session belong to someone else; `refreshFails` breaks the target's
 * refresh.
 */
async function withServer(
  { stored, targetRole = 'student', targetIs = TARGET_ID, refreshFails = false, serverSecret = SERVER_SECRET },
  run,
) {
  const previous = {
    fetch: globalThis.fetch,
    error: console.error,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    service: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = KEY;
  if (serverSecret) process.env.SUPABASE_SERVICE_ROLE_KEY = serverSecret;
  else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (refreshFails) console.error = () => {}; // auth-js logs the rejected refresh
  const calls = [];

  const users = {
    [ACTOR_ID]: { id: ACTOR_ID, app_metadata: { role: 'teacher' } },
    [TARGET_ID]: { id: targetIs, app_metadata: { role: targetRole } },
  };

  globalThis.fetch = async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    assert.equal(url.origin, SUPABASE_URL, 'the test must never contact a real server');
    const bearer = (new Headers(options?.headers).get('authorization') ?? '').replace(/^Bearer /, '');
    const claims = bearer.includes('.') ? decode(bearer.split('.')[1]) : null;
    const body = options?.body ? JSON.parse(options.body) : null;
    calls.push({ path: url.pathname, as: claims?.sub ?? null, tag: claims?.tag ?? null, body });

    let data;
    let status = 200;
    if (url.pathname === '/auth/v1/user') {
      data = users[claims.sub];
    } else if (url.pathname === '/auth/v1/token') {
      assert.equal(body.refresh_token, 'target-refresh', 'only the target session should refresh here');
      if (refreshFails) {
        status = 400;
        data = { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' };
      } else {
        const expiresAt = Math.floor(Date.now() / 1000) + 3600;
        data = {
          access_token: accessToken(TARGET_ID, 'target-fresh', expiresAt),
          refresh_token: 'target-fresh-refresh',
          expires_in: 3600,
          expires_at: expiresAt,
          token_type: 'bearer',
          user: users[TARGET_ID],
        };
      }
    } else if (url.pathname === '/rest/v1/rpc/act_as_resolve') {
      // The database releases cookies only to the session's own actor.
      const ok = claims?.sub === ACTOR_ID && body.p_id === SESSION_ID && body.p_secret === SECRET;
      data = ok ? stored : null;
    } else if (url.pathname === '/rest/v1/rpc/act_as_store') {
      data = true;
    } else if (url.pathname === '/rest/v1/rpc/act_as_end') {
      data = '';
    } else if (url.pathname === '/rest/v1/profiles') {
      data = [{ role: claims?.sub === ACTOR_ID ? 'teacher' : targetRole, subscription_exempt: true }];
    } else if (url.pathname === '/rest/v1/feature_flags' || url.pathname === '/rest/v1/subscriptions') {
      data = [];
    } else {
      assert.fail(`Unexpected request: ${url.pathname}`);
    }
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
    });
  };

  try {
    await run(calls);
  } finally {
    globalThis.fetch = previous.fetch;
    console.error = previous.error;
    if (previous.url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous.url;
    if (previous.key === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = previous.key;
    if (previous.service === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previous.service;
  }
}

/** What act_as_resolve returns for a live session: the target's
 *  cookies, sealed, as the one-element array the Start action stores. */
async function storedSession(expiresIn = 3600, { sealedWith = SERVER_SECRET } = {}) {
  const cookies = [{ name: COOKIE_NAME, value: sessionCookieValue({ sub: TARGET_ID, tag: 'target', expiresIn }) }];
  return {
    target_id: TARGET_ID,
    session_cookies: [await sealSession(cookies, SECRET, sealedWith)],
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
}

function request(path, { method = 'GET', cookies, headers = {} } = {}) {
  const jar = cookies ?? { [COOKIE_NAME]: actorCookie(), 'sw-act-as': ACT_AS, preferences: 'keep' };
  const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  return new NextRequest(`https://app.example${path}`, { method, headers: { ...headers, cookie } });
}

/** Nothing the browser receives may carry the target's tokens. */
function assertNoTargetTokensInResponse(response) {
  for (const cookie of response.cookies.getAll()) {
    if (!cookie.value.startsWith('base64-')) continue;
    assert.notEqual(readSessionCookie(cookie.value).user?.id, TARGET_ID, `${cookie.name} leaked the target session`);
  }
  assert.doesNotMatch(response.headers.get('set-cookie') ?? '', /target/);
}

function assertActAsCookieCleared(response) {
  const cleared = response.cookies.get('sw-act-as');
  assert.ok(cleared, 'the stale sign-in-as cookie must be removed');
  assert.equal(cleared.value, '');
  assert.equal(cleared.maxAge, 0);
}

test('a live session runs the request as the target without giving the browser their session', async () => {
  await withServer({ stored: await storedSession() }, async (calls) => {
    const req = request('/dashboard');
    const response = await proxy(req);
    assert.equal(response.status, 200);

    // The app sees the target: identity headers, and the target's
    // session in the header the server Supabase client reads.
    assert.equal(response.headers.get('x-middleware-request-x-user-id'), TARGET_ID);
    assert.equal(response.headers.get('x-middleware-request-x-act-as-actor'), ACTOR_ID);
    const session = await forwardedSession(response);
    assert.equal(session.length, 1);
    assert.equal(session[0].name, COOKIE_NAME);
    assert.equal(readSessionCookie(session[0].value).user.id, TARGET_ID);
    // Sealed in transit: the header itself shows none of it.
    assert.match(forwardedHeader(response), /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.ok(!forwardedHeader(response).includes(session[0].value.slice(0, 40)));

    // The browser's own cookies travel on untouched: still the staff
    // member's. (Next re-sends them to itself on a Server Action
    // redirect, and that request must look like the original.)
    assert.equal(readSessionCookie(req.cookies.get(COOKIE_NAME).value).user.id, ACTOR_ID);
    assert.equal(req.cookies.get('sw-act-as')?.value, ACT_AS);
    assert.equal(req.cookies.get('preferences')?.value, 'keep');

    // Downstream auth reads (lib/supabase/server.ts builds its client
    // on the header's cookies) resolve to the target.
    const downstream = createServerClient(SUPABASE_URL, KEY, {
      cookies: { getAll: () => session, setAll() {} },
    });
    const { data } = await downstream.auth.getUser();
    assert.equal(data.user.id, TARGET_ID);

    // The role/subscription gate asked about the target, as the target.
    const gate = calls.find((c) => c.path === '/rest/v1/profiles');
    assert.equal(gate.as, TARGET_ID);
    // The database was asked as the staff member.
    assert.equal(calls.find((c) => c.path === '/rest/v1/rpc/act_as_resolve').as, ACTOR_ID);

    assertNoTargetTokensInResponse(response);
    assert.equal(response.cookies.get('sw-act-as'), undefined, 'a live cookie is left alone');
  });
});

test('inbound acting-as headers are never trusted', async () => {
  await withServer({ stored: null }, async () => {
    // Even a correctly sealed session is not accepted from outside.
    const smuggled = await sealSession(
      [{ name: COOKIE_NAME, value: sessionCookieValue({ sub: TARGET_ID, tag: 'smuggled' }) }],
      SECRET,
      SERVER_SECRET,
    );
    const req = request('/tutor/dashboard', {
      cookies: { [COOKIE_NAME]: actorCookie() },
      headers: { 'x-act-as-actor': OTHER_ID, 'x-act-as-session': smuggled },
    });
    const response = await proxy(req);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-middleware-request-x-act-as-actor'), null);
    assert.equal(forwardedHeader(response), null);
    assert.doesNotMatch(response.headers.get('x-middleware-override-headers') ?? '', /x-act-as/);
    assert.equal(response.headers.get('x-middleware-request-x-user-id'), ACTOR_ID);
  });
});

test('a request Next re-sends to itself is resolved afresh, not taken at its word', async () => {
  // After a Server Action redirect, Next fetches the destination with
  // the action request's headers: the browser's cookies plus the two
  // headers this proxy set the first time round.
  await withServer({ stored: await storedSession() }, async (calls) => {
    const req = request('/practice/s/abc/0', {
      headers: { 'x-act-as-actor': OTHER_ID, 'x-act-as-session': 'v1.stale.stale' },
    });
    const response = await proxy(req);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-middleware-request-x-act-as-actor'), ACTOR_ID);
    assert.equal(readSessionCookie((await forwardedSession(response))[0].value).user.id, TARGET_ID);
    assert.equal(calls.filter((c) => c.path === '/rest/v1/rpc/act_as_resolve').length, 1);
  });
});

test('an ended session reloads the page as the staff member', async () => {
  await withServer({ stored: null }, async () => {
    const req = request('/dashboard?tab=x');
    const response = await proxy(req);
    assert.equal(response.status, 307);
    const location = new URL(response.headers.get('location'));
    assert.equal(location.pathname + location.search, '/dashboard?tab=x');
    assertActAsCookieCleared(response);
    assert.equal(forwardedHeader(response), null);
  });
});

test('an ended session refuses a write instead of running it as the staff member', async () => {
  await withServer({ stored: null }, async (calls) => {
    for (const [path, method] of [['/practice/s/abc/0', 'POST'], ['/api/practice/time-ping', 'POST'], ['/api/practice/thing', 'GET']]) {
      const response = await proxy(request(path, { method }));
      assert.equal(response.status, 409, `${method} ${path}`);
      assert.match((await response.json()).error, /sign-in-as session has ended/i);
      assertActAsCookieCleared(response);
    }
    // No gate ran: the request stopped before anything was done as anyone.
    assert.equal(calls.filter((c) => c.path === '/rest/v1/profiles').length, 0);
  });
});

test('another signed-in user cannot use someone else’s sign-in-as cookie', async () => {
  await withServer({ stored: await storedSession() }, async (calls) => {
    // Same cookie, but the browser's own session is a different person:
    // act_as_resolve only answers the session's actor.
    const req = request('/dashboard', {
      cookies: { [COOKIE_NAME]: sessionCookieValue({ sub: TARGET_ID, tag: 'intruder' }), 'sw-act-as': ACT_AS },
    });
    const response = await proxy(req);
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    assert.equal(calls.filter((c) => c.path === '/auth/v1/token').length, 0);
  });
});

test('a malformed cookie on a signed-out visitor is dropped and the visit carries on', async () => {
  await withServer({ stored: null }, async (calls) => {
    const response = await proxy(request('/login', { cookies: { 'sw-act-as': 'garbage' } }));
    assert.equal(response.status, 200);
    assertActAsCookieCleared(response);
    assert.equal(response.headers.get('x-middleware-request-x-act-as-actor'), null);
    assert.equal(calls.filter((c) => c.path.startsWith('/rest/v1/rpc/')).length, 0);
  });
});

test('account, sign-in and billing surfaces are closed during a session', async () => {
  await withServer({ stored: await storedSession() }, async () => {
    for (const path of ['/account', '/account/billing', '/login', '/auth/update-password']) {
      const response = await proxy(request(`${path}?x=1`));
      assert.equal(response.status, 307, path);
      const location = new URL(response.headers.get('location'));
      assert.equal(location.pathname + location.search, '/dashboard', path);
      assertNoTargetTokensInResponse(response);
    }
    for (const [path, method] of [['/api/billing/create-portal', 'POST'], ['/api/billing/create-checkout', 'POST'], ['/account', 'POST']]) {
      const response = await proxy(request(path, { method }));
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(await response.json(), { error: 'Not available while signed in as another user' });
    }
  });
});

test('blocked pages send a tutor target to the tutor home', async () => {
  await withServer({ stored: await storedSession(), targetRole: 'teacher' }, async () => {
    const response = await proxy(request('/account'));
    assert.equal(new URL(response.headers.get('location')).pathname, '/tutor/dashboard');
  });
});

test('the target’s token is refreshed server-side and saved, never sent to the browser', async () => {
  // Five minutes left: inside the ten-minute margin.
  await withServer({ stored: await storedSession(300) }, async (calls) => {
    const req = request('/dashboard');
    const response = await proxy(req);
    assert.equal(response.status, 200);

    assert.equal(calls.filter((c) => c.path === '/auth/v1/token').length, 1);
    const store = calls.find((c) => c.path === '/rest/v1/rpc/act_as_store');
    assert.ok(store, 'the refreshed cookies must be saved');
    assert.equal(store.as, ACTOR_ID);
    assert.equal(store.body.p_id, SESSION_ID);
    assert.equal(store.body.p_secret, SECRET);
    // Saved sealed, never in the clear.
    assert.equal(store.body.p_session_cookies.length, 1);
    assert.ok(!JSON.stringify(store.body).includes('target-fresh'));
    const saved = await openSession(store.body.p_session_cookies[0], SECRET, SERVER_SECRET);
    assert.equal(readSessionCookie(saved.toJSON()[0].value).refresh_token, 'target-fresh-refresh');

    // The app is handed the fresh session…
    assert.equal(readSessionCookie((await forwardedSession(response))[0].value).refresh_token, 'target-fresh-refresh');
    // …and the browser gets none of it.
    assertNoTargetTokensInResponse(response);
    assert.equal(response.cookies.get(COOKIE_NAME), undefined);
  });
});

test('a healthy token is not refreshed and nothing is re-saved', async () => {
  await withServer({ stored: await storedSession() }, async (calls) => {
    await proxy(request('/dashboard'));
    assert.equal(calls.filter((c) => c.path === '/auth/v1/token').length, 0);
    assert.equal(calls.filter((c) => c.path === '/rest/v1/rpc/act_as_store').length, 0);
  });
});

test('a target session that stops working ends the sign-in-as session', async () => {
  await withServer({ stored: await storedSession(300), refreshFails: true }, async (calls) => {
    const req = request('/dashboard');
    const response = await proxy(req);
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    const end = calls.find((c) => c.path === '/rest/v1/rpc/act_as_end');
    assert.equal(end.as, ACTOR_ID);
    assert.equal(end.body.p_reason, 'session_lost');
    assert.equal(forwardedHeader(response), null);
  });
});

test('a stored session that is not the target’s is refused', async () => {
  await withServer({ stored: await storedSession(), targetIs: OTHER_ID }, async (calls) => {
    const req = request('/dashboard');
    const response = await proxy(req);
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    assert.equal(calls.find((c) => c.path === '/rest/v1/rpc/act_as_end').body.p_reason, 'mismatch');
    assert.equal(response.headers.get('x-middleware-request-x-act-as-actor'), null);
  });
});

test('a session sealed under another server key does not open', async () => {
  const stored = await storedSession(3600, { sealedWith: 'a-different-server-key' });
  await withServer({ stored }, async (calls) => {
    const response = await proxy(request('/dashboard'));
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    assert.equal(calls.find((c) => c.path === '/rest/v1/rpc/act_as_end').body.p_reason, 'session_lost');
    // The target's session was never used.
    assert.equal(calls.filter((c) => c.as === TARGET_ID).length, 0);
  });
});

test('a session stored in the clear is not accepted', async () => {
  const stored = {
    target_id: TARGET_ID,
    session_cookies: [{ name: COOKIE_NAME, value: sessionCookieValue({ sub: TARGET_ID, tag: 'target' }) }],
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
  await withServer({ stored }, async (calls) => {
    const response = await proxy(request('/dashboard'));
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    assert.equal(calls.filter((c) => c.as === TARGET_ID).length, 0);
  });
});

test('a server without the key cannot run a session at all', async () => {
  await withServer({ stored: await storedSession(), serverSecret: null }, async (calls) => {
    const response = await proxy(request('/dashboard'));
    assert.equal(response.status, 307);
    assertActAsCookieCleared(response);
    assert.equal(calls.filter((c) => c.path.startsWith('/rest/v1/rpc/act_as')).length, 0);
  });
});

test('without the cookie the proxy asks the database nothing extra', async () => {
  await withServer({ stored: await storedSession() }, async (calls) => {
    const response = await proxy(request('/tutor/dashboard', { cookies: { [COOKIE_NAME]: actorCookie() } }));
    assert.equal(response.status, 200);
    assert.equal(calls.filter((c) => c.path.startsWith('/rest/v1/rpc/act_as')).length, 0);
    assert.equal(response.headers.get('x-middleware-request-x-user-id'), ACTOR_ID);
  });
});

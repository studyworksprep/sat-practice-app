import { NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { entitlementsGateEnabled } from './lib/flags';
import {
  ACT_AS_ACTOR_HEADER,
  ACT_AS_COOKIE,
  ACT_AS_SESSION_HEADER,
  actAsHomePath,
  isActAsBlockedPath,
  isSupabaseAuthCookie,
} from './lib/act-as/core';
import { resolveActAsOverlay } from './lib/act-as/overlay';
import { PROXY_TIMEOUT_MS, createTimeoutFetch } from './lib/supabase/timeout-fetch';
import { SESSION_CHECKED, SESSION_CHECK_HEADER, SESSION_SIGNED_OUT, readSessionUser } from './lib/supabase/session-user';
import { createGatePasses } from './lib/gate-passes';

// Every Supabase call in the proxy has a short time limit, and reads
// get one retry (lib/supabase/timeout-fetch.ts). The proxy runs before
// every page, so a stalled connection here used to hold the request
// until Vercel's 300s function limit.
const proxyFetch = createTimeoutFetch({ label: 'proxy', timeoutMs: PROXY_TIMEOUT_MS });

// When Supabase can't be reached, say so and ask for a retry. Carrying
// on would be worse: a failed sign-in check looks like a signed-out
// visitor, and a failed profile read looks like a practice-only user,
// so the request would be sent to /login, /practice/start or
// /subscribe for no reason.
function serviceUnavailable(request) {
  const headers = { 'retry-after': '5', 'cache-control': 'no-store' };
  const isPageLoad =
    (request.method === 'GET' || request.method === 'HEAD') &&
    !request.nextUrl.pathname.startsWith('/api/');
  if (isPageLoad) {
    return new NextResponse(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Studyworks is busy</title></head>' +
        '<body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5">' +
        '<h1 style="font-size:1.25rem">We couldn\u2019t load this page</h1>' +
        '<p>Studyworks is having trouble reaching its database. Please try again in a few seconds.</p>' +
        '<p><a href="">Try again</a></p></body></html>',
      { status: 503, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } },
    );
  }
  return new NextResponse(
    JSON.stringify({ error: 'Studyworks is having trouble reaching its database. Please try again.' }),
    { status: 503, headers: { ...headers, 'content-type': 'application/json' } },
  );
}

// auth-js reports a network failure or timeout (and a 502/503/504 from
// the auth server) as AuthRetryableFetchError. Any other auth error —
// an expired or revoked session — really does mean signed out.
function isAuthUnavailable(error) {
  return error?.name === 'AuthRetryableFetchError';
}

// postgrest-js returns status 0 when the request never got an answer
// (network failure, timeout) and 5xx when the database or gateway
// failed. A 4xx (say, two matching rows for maybeSingle) is a real
// answer and keeps its existing handling.
function isDbUnavailable({ error, status }) {
  return Boolean(error) && (status === 0 || status >= 500);
}

// entitlements_gate (§1.5 switchover): when 'on', the subscription gate
// below resolves access through the has_plan() SQL resolver instead of
// the legacy role/exempt/subscription checks. The flag value is cached
// per server instance for a short TTL so the hot path costs one
// feature_flags point-read every ~30s, not one per request; a flip
// therefore propagates within TTL. Any read failure counts as 'off'
// (legacy path) — a broken flag read must never change who gets in.
const ENTITLEMENTS_GATE_TTL_MS = 30_000;
let entitlementsGateCache = { enabled: false, expiresAt: 0 };

async function entitlementsGateOn(supabase) {
  const now = Date.now();
  if (now < entitlementsGateCache.expiresAt) return entitlementsGateCache.enabled;
  let enabled = false;
  try {
    const { data } = await supabase
      .from('feature_flags')
      .select('value')
      .eq('key', 'entitlements_gate')
      .maybeSingle();
    enabled = entitlementsGateEnabled(data?.value);
  } catch {
    enabled = false;
  }
  entitlementsGateCache = { enabled, expiresAt: now + ENTITLEMENTS_GATE_TTL_MS };
  return enabled;
}

// A user who has just passed the role gate or the subscription gate is
// let through the same gate for the next 30 seconds without asking the
// database again (lib/gate-passes.ts). Only a pass is remembered: a
// refusal is looked up afresh every time, so someone who has just
// subscribed, or just been upgraded from practice-only, gets in on the
// next request. The other direction waits: a subscription or role that
// ends keeps its pass for up to 30 seconds on a server instance that
// saw it. The tree layouts still read the role on every page.
const gatePasses = createGatePasses();

// Routes that practice-only users cannot access. They get redirected to
// /practice/start (the picker — what was /practice in the legacy tree).
const BLOCKED_FOR_PRACTICE = [
  '/dashboard',
  '/practice/tests',
  '/practice/test',
  '/admin',
  '/review',
  '/tutor',
  '/contribute',
];

// Routes that require an active subscription (or exemption).
//
// Every signed-in student surface that delivers content is here: a
// student a tutor invited is on the roster but has no access until they
// subscribe, and before 2026-11 lessons, assignments, flashcards, the
// study plan, performance and notes were all reachable by URL without
// one. /welcome (the onboarding intake) and /help stay open, as do
// /account and /subscribe (ALWAYS_ACCESSIBLE).
//
// /contribute is deliberately absent. Contributors donate calibration
// data; the `contributor` role has no subscription and never will, and
// gating the one surface they exist to use behind /subscribe would put
// them in a redirect loop.
const SUBSCRIPTION_REQUIRED = [
  '/practice',
  '/review',
  '/dashboard',
  '/tutor',
  '/today',
  '/learn',
  '/assignments',
  '/flashcards',
  '/plan',
  '/performance',
  '/notes',
];

// Routes that are always accessible (no subscription check).
const ALWAYS_ACCESSIBLE = ['/', '/login', '/subscribe', '/features', '/account', '/auth'];

// Routes that use their own auth (e.g. API-key) and skip session auth.
const EXTERNAL_API_PREFIX = '/api/external/';

// Legacy → next URL renames. 308 permanent so bookmarks and search
// engines learn the new shape, and emailed score-report links keep
// resolving after the legacy tree is gone. Order matters — more-specific
// patterns first so /teacher/content/[id] doesn't get caught by /teacher.
//
// Two legacy URLs intentionally do NOT redirect — there is no clean
// mapping from a question-id to a session-id, so they 404:
//   /practice/[questionId]    (single-question entry replaced by sessions)
//   /act-practice/[questionId]
const LEGACY_REDIRECTS = [
  { from: /^\/teacher\/content\/([^/]+)\/?$/, to: (m) => `/tutor/lesson-packs/${m[1]}` },
  { from: /^\/teacher\/content\/?$/,           to: () => `/tutor/lesson-packs` },
  { from: /^\/teacher\/performance\/?$/,       to: () => `/tutor/performance` },
  { from: /^\/teacher\/review\/([^/]+)\/?$/,   to: (m) => `/tutor/review/${m[1]}` },
  { from: /^\/teacher\/students\/?$/,          to: () => `/tutor/roster` },
  { from: /^\/teacher\/student\/([^/]+)\/stats\/?$/, to: (m) => `/tutor/students/${m[1]}/stats` },
  { from: /^\/teacher\/?$/,                    to: () => `/tutor/dashboard` },
  { from: /^\/teachers\/?$/,                   to: () => `/tutor/teachers` },
  { from: /^\/practice-test\/attempt\/([^/]+)\/results\/?$/, to: (m) => `/practice/test/attempt/${m[1]}/results` },
  { from: /^\/practice-test\/attempt\/([^/]+)\/?$/,          to: (m) => `/practice/test/attempt/${m[1]}` },
  { from: /^\/practice-test\/?$/,              to: () => `/practice/tests` },
  { from: /^\/practice\/?$/,                   to: () => `/practice/start` },
  { from: /^\/act-practice\/?$/,               to: () => `/practice/start` },
  { from: /^\/admin\/lessons\/([^/]+)\/editor\/?$/, to: (m) => `/admin/lessons/${m[1]}` },
  // The tutor session workspace, retired 2026-12 into the student page
  // (its coverage table is the Coverage tab there). /tutor/sessions/… —
  // the practice session reports — is a different, live route.
  { from: /^\/tutor\/session\/([^/]+)\/?$/, to: (m) => `/tutor/students/${m[1]}` },
];

// For the requests this proxy lets through without looking at the
// session. They must not arrive claiming that it did (the server would
// then skip its own call to the auth server; lib/api/auth.ts).
function passThroughUnchecked(request) {
  const internal = [SESSION_CHECK_HEADER, ACT_AS_ACTOR_HEADER, ACT_AS_SESSION_HEADER, 'x-user-id'];
  if (!internal.some((name) => request.headers.has(name))) return NextResponse.next();
  const headers = new Headers(request.headers);
  for (const name of internal) headers.delete(name);
  return NextResponse.next({ request: { headers } });
}

function matchLegacyRedirect(pathname) {
  for (const r of LEGACY_REDIRECTS) {
    const m = pathname.match(r.from);
    if (m) return r.to(m);
  }
  return null;
}

export async function proxy(request) {
  // External/public API routes and webhooks handle their own auth — skip session logic.
  if (
    request.nextUrl.pathname.startsWith(EXTERNAL_API_PREFIX) ||
    request.nextUrl.pathname.startsWith('/api/public/') ||
    request.nextUrl.pathname.startsWith('/api/webhooks/')
  ) {
    return passThroughUnchecked(request);
  }

  // Static assets in /public — skip everything (auth, role gate, subscription).
  // Without this, paths like /studyworks-logo.svg fall into the role/subscription
  // gates and can be 302'd to /login. The matcher already excludes _next/static,
  // _next/image, and favicon.ico; we extend that here for any path whose last
  // segment carries a file extension (logos, manifest, robots, and so on).
  if (/\/[^/]+\.[a-zA-Z0-9]{1,8}$/.test(request.nextUrl.pathname)) {
    return passThroughUnchecked(request);
  }

  const pathname = request.nextUrl.pathname;

  // Legacy URL renames — 308 redirect before session refresh, so bookmarks
  // and emailed links jump straight to the new URL with no auth cost.
  const redirectTo = matchLegacyRedirect(pathname);
  if (redirectTo) {
    const url = request.nextUrl.clone();
    url.pathname = redirectTo;
    return NextResponse.redirect(url, 308);
  }

  const cookiesToSet = new Map();
  const authHeaders = new Headers();
  // Set when the browser carries a sign-in-as cookie that no longer
  // matches a live session; every response path then removes it.
  let dropActAsCookie = false;

  // Every response path must retain session-cookie updates, including
  // redirects and rejected demo writes. Otherwise a rotated refresh token
  // is lost and the browser keeps sending the old one.
  function withAuthCookies(response) {
    for (const { name, value, options } of cookiesToSet.values()) {
      response.cookies.set(name, value, options);
    }
    if (dropActAsCookie) {
      response.cookies.set(ACT_AS_COOKIE, '', { path: '/', maxAge: 0 });
    }
    authHeaders.forEach((value, name) => response.headers.set(name, value));
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: { fetch: proxyFetch },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(updates, headers) {
          for (const cookie of updates) {
            const { name, value } = cookie;
            if (value) request.cookies.set(name, value);
            else request.cookies.delete(name);
            cookiesToSet.set(name, cookie);
          }
          for (const [name, value] of Object.entries(headers ?? {})) {
            authHeaders.set(name, value);
          }
        },
      },
    }
  );

  // Keep routine navigation local. Check individual student records,
  // staff APIs and admin pages live. Opening an ACT attempt can also
  // score an expired section, even on a GET.
  const isRead = request.method === 'GET' || request.method === 'HEAD';
  const sensitiveRead = /^\/(?:admin|api\/(?:admin|teacher)|tutor\/(?:students|sessions)|practice\/test\/act\/attempt)(?:\/|$)/.test(pathname);
  const sessionCheck = isRead && !sensitiveRead && !request.cookies.get(ACT_AS_COOKIE)?.value ? 'local' : 'live';
  const { user: sessionUser, error: sessionError } = await readSessionUser(supabase, sessionCheck);
  if (!sessionUser && isAuthUnavailable(sessionError)) {
    return withAuthCookies(serviceUnavailable(request));
  }

  // Who the rest of this request runs as. Normally the browser's own
  // session; during "Sign in as" (lib/act-as/core.ts) the person a
  // staff member is acting as.
  let user = sessionUser;
  let db = supabase;
  let actingActorId = null;
  let actingSealedSession = null;

  // Sign in as. The browser keeps the staff member's own session plus
  // an opaque `sw-act-as` cookie; the target's session lives in the
  // database, encrypted. When the cookie checks out, the target's
  // session is handed to the app, still encrypted, in a request header
  // (below), which the server Supabase client reads instead of the
  // browser's cookies. It travels on the forwarded REQUEST only —
  // nothing here ever sets it on a response, so the target's tokens
  // never reach the browser. When the cookie does not check out, drop
  // it and stop: a request made as the student must not quietly run as
  // the tutor.
  const actAsCookie = request.cookies.get(ACT_AS_COOKIE)?.value;
  if (actAsCookie) {
    const overlay = await resolveActAsOverlay({
      cookieValue: actAsCookie,
      actor: sessionUser,
      actorClient: supabase,
    });
    if (overlay.kind === 'active') {
      user = overlay.targetUser;
      db = overlay.targetClient;
      actingActorId = overlay.actorId;
      actingSealedSession = overlay.sealedSession;
    } else {
      dropActAsCookie = true;
      if (sessionUser) {
        const isPageLoad =
          (request.method === 'GET' || request.method === 'HEAD') &&
          !pathname.startsWith('/api/');
        if (isPageLoad) {
          // Same URL again, now as themselves; the tree layouts send
          // them home if the page belongs to another role.
          return withAuthCookies(NextResponse.redirect(request.nextUrl.clone()));
        }
        return withAuthCookies(new NextResponse(
          JSON.stringify({ error: 'Your sign-in-as session has ended. Reload the page.' }),
          { status: 409, headers: { 'content-type': 'application/json' } },
        ));
      }
      // Nobody is signed in underneath: carry on as an anonymous visitor.
    }
  }

  // The auth SDK clears some refused sessions but leaves other cookies
  // intact. Do not forward those credentials to any downstream client.
  // Keep PKCE, preference and other unrelated cookies for public routes.
  if (!user) {
    for (const { name } of request.cookies.getAll()) {
      if (isSupabaseAuthCookie(name)) request.cookies.delete(name);
    }
  }

  // Snapshot after refresh/cleanup so Server Components read the updated
  // Cookie header and do not retry the same stale refresh token.
  const requestHeaders = new Headers(request.headers);

  // Only this proxy may say a request is running as someone else, or
  // supply the session it runs with: drop any inbound copy of the two
  // headers before (maybe) setting them. That includes the copies Next
  // itself re-sends when a Server Action redirects — such a request
  // still carries the browser's own cookies, so it is resolved afresh
  // above like any other.
  requestHeaders.delete(ACT_AS_ACTOR_HEADER);
  requestHeaders.delete(ACT_AS_SESSION_HEADER);
  requestHeaders.delete('x-user-id');
  requestHeaders.set(SESSION_CHECK_HEADER, user ? SESSION_CHECKED : SESSION_SIGNED_OUT);
  if (actingActorId) {
    requestHeaders.set(ACT_AS_ACTOR_HEADER, actingActorId);
    requestHeaders.set(ACT_AS_SESSION_HEADER, actingSealedSession);
  }

  if (user) {
    requestHeaders.set('x-user-id', user.id);
  }

  // Closed while signed in as someone else: account settings, billing,
  // and the sign-in pages (changes that outlive the session or move
  // money). The server actions and routes behind them refuse too
  // (assertNotActingAs); this keeps the pages themselves out of reach.
  if (actingActorId && isActAsBlockedPath(pathname)) {
    const isPageLoad =
      (request.method === 'GET' || request.method === 'HEAD') &&
      !pathname.startsWith('/api/');
    if (isPageLoad) {
      const url = request.nextUrl.clone();
      url.pathname = actAsHomePath(user?.app_metadata?.role);
      url.search = '';
      return withAuthCookies(NextResponse.redirect(url));
    }
    return withAuthCookies(new NextResponse(
      JSON.stringify({ error: 'Not available while signed in as another user' }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    ));
  }

  // Demo-account write lockdown for REST mutations. The DB enforces this
  // authoritatively via the demo_readonly_* restrictive policies, but rejecting
  // raw /api/* writes here is faster (no DB round-trip, no Postgres RLS error
  // to translate) and lets the response carry a clean
  // "demo accounts are read-only" message.
  //
  // Server actions (POSTs carrying the `next-action` header) are deliberately
  // NOT gated here. The proxy can't tell a read action (countAvailable,
  // searchQuestions) from a write action (updateTargetScore), and read actions
  // auto-fire on mount from several pages — blocking them breaks the demo
  // experience. Demo writes from server actions still fail at the DB layer
  // via RLS; the user sees a Postgres "row violates RLS" error in the rare
  // case they click a button that mutates, which is an acceptable trade for
  // the demo surface to navigate cleanly.
  const isDemoSession = user?.app_metadata?.is_demo === true;
  if (isDemoSession) {
    const isApiMutation =
      pathname.startsWith('/api/') &&
      request.method !== 'GET' &&
      request.method !== 'HEAD';
    if (isApiMutation) {
      return withAuthCookies(new NextResponse(
        JSON.stringify({ error: 'Demo accounts are read-only' }),
        { status: 403, headers: { 'content-type': 'application/json' } },
      ));
    }
  }

  // Pass the original request pathname so server components / layouts can read
  // it via headers() when they need to (Next.js doesn't expose pathname to
  // layouts directly). Used by the (student) layout to allow shared-infra
  // paths like /practice/test/* through for non-student roles.
  requestHeaders.set('x-pathname', pathname);

  // Route protection for logged-in users.
  if (user) {
    const needsRoleCheck = BLOCKED_FOR_PRACTICE.some(r => pathname === r || pathname.startsWith(r + '/'));
    const needsSubCheck =
      !pathname.startsWith('/api/') &&
      SUBSCRIPTION_REQUIRED.some(r => pathname === r || pathname.startsWith(r + '/')) &&
      !ALWAYS_ACCESSIBLE.some(r => pathname === r || pathname.startsWith(r + '/'));

    // Skip subscription check if user just completed checkout (webhook may not
    // have arrived yet).
    const justCheckedOut = request.nextUrl.searchParams.get('checkout') === 'success';

    const rolePassed = !needsRoleCheck || gatePasses.has(user.id, 'role');
    const subPassed = !needsSubCheck || justCheckedOut || gatePasses.has(user.id, 'subscription');

    if (!rolePassed || !subPassed) {
      const profileResult = await db
        .from('profiles')
        .select('role, subscription_exempt')
        .eq('id', user.id)
        .maybeSingle();
      // A failed read is not "no profile": don't route on it.
      if (isDbUnavailable(profileResult)) return withAuthCookies(serviceUnavailable(request));
      const profile = profileResult.data;
      const role = profile?.role || 'practice';

      if (needsRoleCheck && role === 'practice') {
        const url = request.nextUrl.clone();
        url.pathname = '/practice/start';
        return withAuthCookies(NextResponse.redirect(url));
      }
      // A real answer that is not practice-only (a missing profile row
      // counts as practice-only and is not remembered).
      if (profile?.role && role !== 'practice') gatePasses.grant(user.id, 'role');

      // Access rule (owner policy, 2026-07-16): admin/manager are staff and
      // always pass. Teachers are NOT unconditionally staff — a Studyworks
      // tutor carries subscription_exempt=true (set by redeeming an
      // admin-issued teacher_codes invitation at signup) and passes via the
      // exempt check below; an OUTSIDE tutor has no exemption and needs the
      // teacher subscription plan, exactly like a self-serve student needs
      // the student plan. (A 2026-07-15 change briefly bypassed all
      // teacher-role users here, following the entitlements migration's
      // "staff = admin/manager/teacher" comment — that doctrine was wrong
      // for outside tutors and is corrected in the resolver too.)
      //
      // entitlements_gate ON routes this decision through has_plan() —
      // the single §1.5 resolver (parity-verified 0/0 against the legacy
      // checks). A resolver ERROR falls back to the legacy checks below
      // rather than deciding access off a failed query.
      if (!subPassed) {
        let denied = null;

        if (await entitlementsGateOn(db)) {
          const { data: hasFull, error: planErr } = await db.rpc('has_plan', {
            p_user: user.id,
            p_min_plan: 'full',
          });
          if (!planErr) denied = !hasFull;
        }

        if (denied === null && !['admin', 'manager'].includes(role) && !profile?.subscription_exempt) {
          const subResult = await db
            .from('subscriptions')
            .select('status')
            .eq('user_id', user.id)
            .in('status', ['active', 'trialing'])
            .maybeSingle();
          // A failed read is not "no subscription": don't send them to /subscribe.
          if (isDbUnavailable(subResult)) return withAuthCookies(serviceUnavailable(request));
          denied = !subResult.data;
        }

        if (denied) {
          const url = request.nextUrl.clone();
          url.pathname = '/subscribe';
          return withAuthCookies(NextResponse.redirect(url));
        }
        gatePasses.grant(user.id, 'subscription');
      }
    }
  }

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  return withAuthCookies(response);
}

export const config = {
  matcher: [
    /*
      Match all request paths except:
      - _next/static (static files)
      - _next/image (image optimization files)
      - favicon.ico (favicon file)
    */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};

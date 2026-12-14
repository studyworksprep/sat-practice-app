import { cookies, headers } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient as createJsClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/types/database';
import {
  ACT_AS_COOKIE,
  ACT_AS_SESSION_HEADER,
  SessionCookieJar,
  isSupabaseAuthCookie,
  openSession,
  parseActAsCookie,
} from '@/lib/act-as/core';
import { createTimeoutFetch } from './timeout-fetch';
import { countingFetch, getRequestTiming, logRequestTimingOnce } from '../api/request-timing';

// Server-side Supabase client for use inside route handlers, Server
// Components, and Server Actions. Async because Next.js 15+ made
// `cookies()` from `next/headers` return a Promise. Every caller does
// `const supabase = await createClient()`.
//
// Both factories are parameterized with the generated `Database` type
// (lib/types/database.ts, regenerated after every migration), so every
// `.from('table')` call is checked against the real schema — table
// names, column names, and row shapes. This is the seam that carries
// types into every query in every TypeScript consumer.
//
// Uses the modern `getAll` / `setAll` cookies accessor pattern from
// @supabase/ssr 0.10+. The legacy `get` / `set` / `remove` shape is
// deprecated and will be removed in the next major version.

export type TypedSupabaseClient = SupabaseClient<Database>;

// Every request these clients make has a time limit and reads get one
// retry (lib/supabase/timeout-fetch.ts). Without it a stalled
// connection held the page until Vercel's 300s function limit.
const serverFetch = createTimeoutFetch({ label: 'server' });
const serviceFetch = createTimeoutFetch({ label: 'service' });

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

export async function createClient(): Promise<TypedSupabaseClient> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  // "Sign in as" (lib/act-as/core.ts): while a staff member is acting
  // as someone else, the proxy passes the target's session, sealed, in
  // a request header. This client then reads its session from there,
  // not from the browser's cookies (which are still the staff
  // member's own), and keeps any session write in memory: the browser
  // never had the target's session and must not get it now — a write
  // through would replace the staff member's login with the target's.
  // A header that does not open (it takes the cookie's secret and the
  // server key) leaves an empty jar: signed out, never the staff
  // member's own session by mistake.
  // Count this request's Supabase calls and log the total once the
  // response is out (lib/api/request-timing.ts).
  const timing = getRequestTiming();
  logRequestTimingOnce(timing, requestHeaders.get('x-pathname'));
  const sealedSession = requestHeaders.get(ACT_AS_SESSION_HEADER);
  let actAsJar: SessionCookieJar | null = null;
  if (sealedSession != null) {
    const actAs = parseActAsCookie(cookieStore.get(ACT_AS_COOKIE)?.value);
    actAsJar =
      (actAs &&
        (await openSession(sealedSession, actAs.secret, process.env.SUPABASE_SERVICE_ROLE_KEY ?? ''))) ||
      new SessionCookieJar();
  }
  return createServerClient<Database>(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
    {
      global: { fetch: countingFetch(serverFetch, timing) },
      cookies: {
        getAll() {
          if (!actAsJar) return cookieStore.getAll();
          return [
            ...cookieStore.getAll().filter((c) => !isSupabaseAuthCookie(c.name)),
            ...actAsJar.getAll(),
          ];
        },
        setAll(cookiesToSet) {
          if (actAsJar) actAsJar.apply(cookiesToSet);
          try {
            for (const { name, value, options } of cookiesToSet) {
              if (actAsJar && isSupabaseAuthCookie(name)) continue;
              cookieStore.set(name, value, options);
            }
          } catch {
            // setAll() called from a Server Component context where the
            // Next.js cookie store is read-only. Safe to ignore — the
            // proxy/middleware refreshes the session before each
            // navigation, so cookies are always written from there.
          }
        },
      },
    },
  );
}

// Service-role client that bypasses RLS. Use only in server-side code
// after the caller has already been authenticated and authorised.
// Does NOT depend on cookies() so it stays synchronous.
export function createServiceClient(): TypedSupabaseClient {
  return createJsClient<Database>(
    requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
    requiredEnv('SUPABASE_SERVICE_ROLE_KEY'),
    { global: { fetch: serviceFetch } },
  );
}

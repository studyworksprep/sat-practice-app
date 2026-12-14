// Who is signed in on this request, read one of two ways.
//
//   'live'   asks the Supabase auth server (auth.getUser()). One network
//            call. Sees a session that was revoked a second ago.
//   'local'  checks the access token's signature here (auth.getClaims()),
//            against the project's public signing keys, which auth-js
//            keeps in memory for ten minutes per server instance. No
//            network call. Trusts the token until it expires (an hour at
//            most with the default setting), so a session revoked
//            meanwhile (a ban, "sign out everywhere", a deleted user)
//            keeps READING until then.
//
// Before 2026-12 every request made the live call twice: once in the
// proxy and once more in lib/api/auth.ts, 20 ms each at the median and
// 100 ms at the 90th percentile, before any page data was read. Now:
//
//   - proxy.js uses 'local' for ordinary reads. Sensitive reads, writes
//     and sign-in-as requests still require a live session.
//   - The server respects a proxy refusal even if a signed, unexpired
//     access token survived in the browser. Unchecked requests go live.
//
// Local checking needs asymmetric signing keys (production signs with
// ES256). On a project that still signs with a shared secret,
// getClaims() falls back to the live call by itself.
//
// A token carries the user's id, email and app/user metadata. It does
// NOT carry created_at, email_confirmed_at or anything else on the auth
// user record: code that needs those asks for the record
// (supabase.auth.getUser()), as the billing pages do for created_at.

import type { SupabaseClient } from '@supabase/supabase-js';

/** The part of the auth user that an access token carries. */
export interface SessionUser {
  id: string;
  email: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same shape as supabase-js User
  app_metadata: Record<string, any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same shape as supabase-js User
  user_metadata: Record<string, any>;
}

export type SessionCheck = 'live' | 'local';

/** Internal request markers. Only a successful check permits local reuse. */
export const SESSION_CHECK_HEADER = 'x-sw-session-check';
export const SESSION_CHECKED = 'proxy';
export const SESSION_SIGNED_OUT = 'signed-out';

export interface SessionUserResult {
  user: SessionUser | null;
  /** auth-js error, when there was one. `name` tells a server that
   *  could not be reached (AuthRetryableFetchError) from a session that
   *  is simply not valid. */
  error: { name?: string; message?: string } | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export async function readRequestUser(
  client: Parameters<typeof readSessionUser>[0],
  marker: string | null,
): Promise<SessionUserResult> {
  if (marker === SESSION_SIGNED_OUT) return { user: null, error: null };
  return readSessionUser(client, marker === SESSION_CHECKED ? 'local' : 'live');
}

export async function readSessionUser(
  // Any client: the typed server client, the proxy's, a sign-in-as jar client.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  check: SessionCheck,
): Promise<SessionUserResult> {
  if (check === 'live') {
    const { data, error } = await supabase.auth.getUser();
    const user = data?.user;
    if (error || !user?.id) return { user: null, error: error ?? null };
    return {
      user: {
        id: user.id,
        email: user.email ?? null,
        app_metadata: asRecord(user.app_metadata),
        user_metadata: asRecord(user.user_metadata),
      },
      error: null,
    };
  }

  // getClaims() reads the session from the cookies (refreshing it first
  // if the access token has run out, exactly as getUser() does), then
  // verifies the token. No session at all is data: null, error: null.
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims || typeof claims.sub !== 'string' || !claims.sub) {
    return { user: null, error: error ?? null };
  }
  return {
    user: {
      id: claims.sub,
      email: typeof claims.email === 'string' && claims.email ? claims.email : null,
      app_metadata: asRecord(claims.app_metadata),
      user_metadata: asRecord(claims.user_metadata),
    },
    error: null,
  };
}

// Sign in as — the per-request swap (see ./core.ts for the design).
//
// The proxy calls resolveActAsOverlay() when a request carries the
// `sw-act-as` cookie. A live session comes back as the target's user,
// a Supabase client bound to the target's session, and the sealed
// session to hand to the app. Anything else comes back as `ended`,
// and the proxy drops the cookie and carries on as the staff member.

import { createServerClient } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { SessionCookieJar, openSession, parseActAsCookie, sealSession } from './core.ts';
import { PROXY_TIMEOUT_MS, createTimeoutFetch } from '../supabase/timeout-fetch.ts';

// The jar client runs inside the proxy, before every page: same short
// limit as the proxy's own client.
const jarFetch = createTimeoutFetch({ label: 'act-as', timeoutMs: PROXY_TIMEOUT_MS });

// Refresh the target's access token while it still has this long to
// live, so the token the app receives never needs refreshing inside
// the request. A refresh there could not be saved (the app must not
// write the target's cookies anywhere), and the next request would
// then present a spent refresh token.
const REFRESH_MARGIN_MS = 10 * 60 * 1000;

export type ActAsEndReason =
  | 'malformed' // the cookie is not "<uuid>.<secret>"
  | 'no_actor' // nobody is signed in underneath
  | 'unavailable' // this server has no key to open sessions with
  | 'not_found' // no live session for this actor and secret (ended, expired, revoked, someone else's)
  | 'session_lost' // the target's session no longer works
  | 'mismatch'; // the stored session belongs to someone other than the target

export type ActAsOverlay =
  | {
      kind: 'active';
      sessionId: string;
      actorId: string;
      targetUser: User;
      /** Bound to the target's session; use it for the rest of the request. */
      targetClient: SupabaseClient;
      /** The target's session, sealed, for the ACT_AS_SESSION_HEADER. */
      sealedSession: string;
    }
  | { kind: 'ended'; reason: ActAsEndReason };

export interface ResolveActAsOptions {
  /** Raw value of the `sw-act-as` cookie. */
  cookieValue: string | null | undefined;
  /** The signed-in staff member (the browser's own session), if any. */
  actor: { id: string } | null | undefined;
  /** Supabase client bound to the staff member's session. */
  actorClient: Pick<SupabaseClient, 'rpc'>;
  /** Builds a Supabase client whose cookie store is the jar. */
  makeJarClient?: (jar: SessionCookieJar) => SupabaseClient;
  /** Server-only half of the sealing key (see sealSession). */
  serverSecret?: string;
  now?: () => number;
}

/** A Supabase server client whose "cookies" are the in-memory jar. */
export function createJarClient(jar: SessionCookieJar): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error('Supabase URL and anon key are required');
  return createServerClient(url, anonKey, {
    global: { fetch: jarFetch },
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (updates) => jar.apply(updates),
    },
  });
}

export async function resolveActAsOverlay({
  cookieValue,
  actor,
  actorClient,
  makeJarClient = createJarClient,
  serverSecret = process.env.SUPABASE_SERVICE_ROLE_KEY,
  now = Date.now,
}: ResolveActAsOptions): Promise<ActAsOverlay> {
  const parsed = parseActAsCookie(cookieValue);
  if (!parsed) return { kind: 'ended', reason: 'malformed' };
  if (!actor) return { kind: 'ended', reason: 'no_actor' };
  if (!serverSecret) return { kind: 'ended', reason: 'unavailable' };

  // The database releases the target's (sealed) session only to this
  // session's own actor, with the right secret, while the session is
  // live and the actor is still allowed to act as the target.
  const { data: row, error } = await actorClient.rpc('act_as_resolve', {
    p_id: parsed.id,
    p_secret: parsed.secret,
  });
  const resolved = (!error && row && typeof row === 'object' ? row : null) as
    | { target_id?: unknown; session_cookies?: unknown }
    | null;
  if (!resolved || typeof resolved.target_id !== 'string') {
    return { kind: 'ended', reason: 'not_found' };
  }

  const end = async (reason: 'session_lost' | 'mismatch'): Promise<ActAsOverlay> => {
    await actorClient.rpc('act_as_end', {
      p_id: parsed.id,
      p_secret: parsed.secret,
      p_reason: reason,
    });
    return { kind: 'ended', reason };
  };

  // Stored as a one-element array holding the sealed string. Only this
  // server can open it: that takes the cookie's secret and the server
  // key together.
  const stored = Array.isArray(resolved.session_cookies) ? resolved.session_cookies[0] : null;
  const jar = await openSession(stored, parsed.secret, serverSecret);
  if (!jar) return end('session_lost');

  const targetClient = makeJarClient(jar);
  const { data: sessionData } = await targetClient.auth.getSession();
  const expiresAt = sessionData.session?.expires_at;
  if (!sessionData.session || typeof expiresAt !== 'number') return end('session_lost');
  if (expiresAt * 1000 - now() < REFRESH_MARGIN_MS) {
    const { error: refreshError } = await targetClient.auth.refreshSession();
    if (refreshError) return end('session_lost');
  }

  // getUser() checks the token with the auth server; getSession() only
  // reads what is stored.
  const { data: userData, error: userError } = await targetClient.auth.getUser();
  const targetUser = userData?.user ?? null;
  if (userError || !targetUser) return end('session_lost');
  if (targetUser.id !== resolved.target_id) return end('mismatch');

  let sealedSession = stored as string;
  if (jar.dirty) {
    // The token was refreshed: seal and save the new cookies for the
    // next request.
    sealedSession = await sealSession(jar.toJSON(), parsed.secret, serverSecret);
    await actorClient.rpc('act_as_store', {
      p_id: parsed.id,
      p_secret: parsed.secret,
      p_session_cookies: [sealedSession],
    });
  }

  return {
    kind: 'active',
    sessionId: parsed.id,
    actorId: actor.id,
    targetUser,
    targetClient,
    sealedSession,
  };
}

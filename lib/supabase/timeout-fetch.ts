// A fetch for server-side Supabase clients that cannot hang.
//
// Why: supabase-js puts no time limit on its HTTP requests. The
// database caps a query at 8s (the `authenticated` / `authenticator`
// role statement_timeout), but nothing caps the request itself, so a
// stalled connection waited until Vercel killed the function at 300s.
// On 2026-12-07 a run of page loads (/dashboard, /learn, /tutor/roster,
// …) did exactly that while Supabase logged no errors at all.
//
// What this does, per request:
//   - Time limit. Each attempt is aborted after `timeoutMs` (10s by
//     default, just over the 8s statement timeout; storage gets 60s
//     because uploads move real bytes). A caller that passes its own
//     signal (`.abortSignal(...)`) sets its own limit and this one
//     steps aside.
//   - One retry, reads only. GET and HEAD are retried once, after a
//     short pause, when the attempt timed out, failed on the network,
//     or got a gateway error (502/503/504). Writes, `rpc()` calls
//     (POST) and auth token refreshes are never retried: a refresh
//     sent twice can burn the refresh token and sign the user out.
//   - PostgREST already retries its own reads on network errors and on
//     503/520 (postgrest-js, DEFAULT_MAX_RETRIES). To keep the two from
//     multiplying, this layer leaves those cases to it on /rest/v1/,
//     and reports a timeout as an AbortError, which postgrest-js does
//     not retry. Worst case for a read is two attempts: about 20s.
//   - Every timeout, retry and give-up is logged as one structured
//     line (`supabase_fetch`), so the next incident can be traced.
//
// Used by every server-side client: lib/supabase/server.ts (both
// factories), the proxy's session client, and the sign-in-as client.

import { logger } from '../api/logger.js';

/** Default per-attempt limit for server-side Supabase requests. */
export const DEFAULT_TIMEOUT_MS = 10_000;
/** The proxy runs before every page: fail fast there. */
export const PROXY_TIMEOUT_MS = 5_000;
/** Storage uploads and downloads carry file bodies. */
export const STORAGE_TIMEOUT_MS = 60_000;
/** Pause before the one retry of a read. */
export const RETRY_DELAY_MS = 250;

const RETRY_STATUSES = new Set([502, 503, 504]);

type FetchFn = typeof fetch;

export interface TimeoutFetchOptions {
  /** Per-attempt limit in ms. Storage paths get at least STORAGE_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Which client this is, for the log line ('server', 'service', 'proxy', …). */
  label?: string;
  /** Underlying fetch. Defaults to the global fetch, read at call time. */
  fetchImpl?: FetchFn;
  /** Pause between attempts (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
  /** Log sink (tests capture it). */
  log?: (fields: Record<string, unknown>) => void;
}

/** Thrown when an attempt runs out of time. Named AbortError on purpose: see above. */
export class SupabaseTimeoutError extends Error {
  readonly code = 'SUPABASE_TIMEOUT';
  readonly timeoutMs: number;
  constructor(method: string, path: string, timeoutMs: number) {
    super(`Supabase request timed out after ${timeoutMs}ms: ${method} ${path}`);
    this.name = 'AbortError';
    this.timeoutMs = timeoutMs;
  }
}

export function isSupabaseTimeout(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'SUPABASE_TIMEOUT';
}

function requestPath(input: RequestInfo | URL): string {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  const method = init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET');
  return method.toUpperCase();
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function defaultLog(fields: Record<string, unknown>) {
  logger.warn({ event: 'supabase_fetch', ...fields }, 'supabase_fetch');
}

export function createTimeoutFetch(options: TimeoutFetchOptions = {}): FetchFn {
  const label = options.label ?? 'server';
  const sleep = options.sleep ?? defaultSleep;
  const log = options.log ?? defaultLog;

  return async function timeoutFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const doFetch = options.fetchImpl ?? globalThis.fetch;
    const method = requestMethod(input, init);
    const path = requestPath(input);
    const isRest = path.startsWith('/rest/v1/');
    const isStorage = path.startsWith('/storage/v1/');
    const timeoutMs = isStorage
      ? Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, STORAGE_TIMEOUT_MS)
      : options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const isRead = method === 'GET' || method === 'HEAD';
    const callerSignal = init?.signal ?? undefined;

    for (let attempt = 1; ; attempt++) {
      const canRetry = isRead && attempt === 1;
      // A caller's own signal sets its own limit (and its own cancel).
      const timeoutSignal = callerSignal ? null : AbortSignal.timeout(timeoutMs);
      const started = Date.now();
      try {
        const response = await doFetch(input, { ...init, signal: callerSignal ?? timeoutSignal });
        const leaveToPostgrest = isRest && response.status === 503;
        if (canRetry && RETRY_STATUSES.has(response.status) && !leaveToPostgrest) {
          log({ label, method, path, attempt, outcome: 'retry', status: response.status, ms: Date.now() - started });
          await response.body?.cancel().catch(() => {});
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        return response;
      } catch (error) {
        // The caller cancelled: not ours to retry or relabel.
        if (callerSignal?.aborted) throw error;
        const timedOut = timeoutSignal?.aborted === true;
        // PostgREST retries its own reads on network errors.
        const retry = canRetry && (timedOut || !isRest);
        log({
          label,
          method,
          path,
          attempt,
          outcome: retry ? 'retry' : 'gave_up',
          reason: timedOut ? 'timeout' : 'network',
          ms: Date.now() - started,
          ...(timedOut ? { timeout_ms: timeoutMs } : { error: String((error as Error)?.message ?? error) }),
        });
        if (retry) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        if (timedOut) throw new SupabaseTimeoutError(method, path, timeoutMs);
        throw error;
      }
    }
  };
}

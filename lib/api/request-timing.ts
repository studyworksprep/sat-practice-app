// One log line per server request saying how much of it was spent
// talking to Supabase: how many calls, their summed time, and the
// slowest one. Added 2026-12 with the tutor-portal performance work,
// when a single query turned out to cost 850 ms of a 1 s page and
// nothing in the logs said so.
//
//   {"event":"request_timing","path":"/tutor/assignments","queries":7,
//    "db_ms":212,"slowest_ms":61,"slowest":"GET /rest/v1/assignments_v2",
//    "total_ms":240}
//
// `db_ms` adds up every call, so calls that ran side by side count
// once each: it can exceed `total_ms`. `total_ms` runs from the first
// Supabase client of the request to the end of the response.
//
// The counter lives in React's per-request cache(), the same scope
// lib/api/auth.ts uses to share one profile read between a layout and
// its page. Outside a React render (route handlers, scripts, tests)
// cache() hands back a fresh counter on every call; those requests are
// counted per client, which is still one line per request for the
// usual one-client route.

import { cache } from 'react';
import { after } from 'next/server';
import { logger } from './logger.js';

export interface RequestTiming {
  startedAt: number;
  queries: number;
  dbMs: number;
  slowestMs: number;
  slowest: string | null;
  scheduled: boolean;
}

export const getRequestTiming = cache((): RequestTiming => ({
  startedAt: Date.now(),
  queries: 0,
  dbMs: 0,
  slowestMs: 0,
  slowest: null,
  scheduled: false,
}));

function describe(input: RequestInfo | URL, init?: RequestInit): string {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
  try {
    return `${method} ${new URL(url).pathname}`;
  } catch {
    return method;
  }
}

/** Wrap a fetch so each call it makes is added to `timing`. */
export function countingFetch(base: typeof fetch, timing: RequestTiming): typeof fetch {
  return async (input, init) => {
    const started = Date.now();
    try {
      return await base(input, init);
    } finally {
      const ms = Date.now() - started;
      timing.queries += 1;
      timing.dbMs += ms;
      if (ms >= timing.slowestMs) {
        timing.slowestMs = ms;
        timing.slowest = describe(input, init);
      }
    }
  };
}

/** Log `timing` once, when the response has been sent. */
export function logRequestTimingOnce(timing: RequestTiming, path: string | null): void {
  if (timing.scheduled) return;
  timing.scheduled = true;
  try {
    after(() => {
      logger.info(
        {
          event: 'request_timing',
          path,
          queries: timing.queries,
          db_ms: timing.dbMs,
          slowest_ms: timing.slowestMs,
          slowest: timing.slowest,
          total_ms: Date.now() - timing.startedAt,
        },
        'request_timing',
      );
    });
  } catch {
    // Not inside a request (a script or a test): nothing to report.
  }
}

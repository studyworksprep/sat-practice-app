import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import {
  STORAGE_TIMEOUT_MS,
  createTimeoutFetch,
  isSupabaseTimeout,
} from './timeout-fetch.ts';

const BASE = 'https://timeout-test.supabase.co';

// AbortSignal.timeout's timer doesn't hold the event loop open, and the
// fake 'hang' below has no socket that would: keep the loop alive.
const keepAlive = setInterval(() => {}, 1000);
test.after(() => clearInterval(keepAlive));

// A fake fetch that answers from a script, one entry per call:
// a number is a status, 'hang' never answers (until aborted), 'network'
// rejects like undici does.
function scripted(steps) {
  const calls = [];
  const fetchImpl = (input, init = {}) => {
    const step = steps[calls.length] ?? steps[steps.length - 1];
    calls.push({ url: String(input), method: init.method ?? 'GET', signal: init.signal });
    if (step === 'network') return Promise.reject(new TypeError('fetch failed'));
    if (step === 'hang') {
      return new Promise((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal.reason));
      });
    }
    return Promise.resolve(new Response(step === 200 ? '[]' : 'gateway', { status: step }));
  };
  return { fetchImpl, calls };
}

function make(steps, extra = {}) {
  const { fetchImpl, calls } = scripted(steps);
  const logs = [];
  const fetch = createTimeoutFetch({
    timeoutMs: 30,
    fetchImpl,
    sleep: async () => {},
    log: (fields) => logs.push(fields),
    ...extra,
  });
  return { fetch, calls, logs };
}

test('a request that answers in time passes straight through', async () => {
  const { fetch, calls, logs } = make([200]);
  const res = await fetch(`${BASE}/rest/v1/profiles`);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(logs.length, 0);
});

test('a hanging read is cut off, retried once, then fails as a timeout', async () => {
  const { fetch, calls, logs } = make(['hang']);
  await assert.rejects(fetch(`${BASE}/rest/v1/profiles`), (error) => {
    assert.ok(isSupabaseTimeout(error));
    // postgrest-js does not retry an AbortError, so retries don't multiply.
    assert.equal(error.name, 'AbortError');
    return true;
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(logs.map((l) => [l.outcome, l.reason]), [['retry', 'timeout'], ['gave_up', 'timeout']]);
});

test('a read that hangs once and then answers succeeds', async () => {
  const { fetch, calls } = make(['hang', 200]);
  const res = await fetch(`${BASE}/auth/v1/user`);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
});

test('writes and rpc calls are never retried', async () => {
  for (const [path, method] of [
    ['/rest/v1/attempts', 'POST'],
    ['/rest/v1/attempts', 'PATCH'],
    ['/rest/v1/rpc/has_plan', 'POST'],
    ['/auth/v1/token?grant_type=refresh_token', 'POST'],
  ]) {
    const { fetch, calls } = make(['hang']);
    await assert.rejects(fetch(`${BASE}${path}`, { method }), (e) => isSupabaseTimeout(e));
    assert.equal(calls.length, 1, `${method} ${path}`);
  }
  const { fetch, calls } = make([504]);
  const res = await fetch(`${BASE}/rest/v1/attempts`, { method: 'POST' });
  assert.equal(res.status, 504);
  assert.equal(calls.length, 1);
});

test('gateway errors on reads are retried once', async () => {
  const { fetch, calls } = make([502, 200]);
  assert.equal((await fetch(`${BASE}/rest/v1/profiles`)).status, 200);
  assert.equal(calls.length, 2);

  const again = make([504]);
  assert.equal((await again.fetch(`${BASE}/auth/v1/user`)).status, 504);
  assert.equal(again.calls.length, 2);
});

test('PostgREST keeps its own retries: 503 and network errors on /rest/v1/ are passed up', async () => {
  const unavailable = make([503]);
  assert.equal((await unavailable.fetch(`${BASE}/rest/v1/profiles`)).status, 503);
  assert.equal(unavailable.calls.length, 1);

  const network = make(['network']);
  await assert.rejects(network.fetch(`${BASE}/rest/v1/profiles`), /fetch failed/);
  assert.equal(network.calls.length, 1);

  // Elsewhere there is no other layer, so this one retries.
  const auth = make(['network', 200]);
  assert.equal((await auth.fetch(`${BASE}/auth/v1/user`)).status, 200);
  assert.equal(auth.calls.length, 2);
});

test("a caller's own signal replaces the time limit and is never retried", async () => {
  const { fetch, calls } = make(['hang']);
  const controller = new AbortController();
  const pending = fetch(`${BASE}/rest/v1/profiles`, { signal: controller.signal });
  // Longer than the 30ms limit: the caller's signal is in charge.
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].signal, controller.signal);
  controller.abort();
  await assert.rejects(pending, (e) => !isSupabaseTimeout(e));
  assert.equal(calls.length, 1);
});

test('storage requests get the longer storage limit', async () => {
  const { fetch, calls } = make([200]);
  await fetch(`${BASE}/storage/v1/object/question-figures/a.png`, { method: 'POST' });
  await fetch(`${BASE}/rest/v1/profiles`);
  // Can't wait 60s in a test; check the signals differ in kind instead:
  // the storage one must still be live after the 30ms limit.
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(calls[1].signal.aborted, true);
  assert.ok(STORAGE_TIMEOUT_MS >= 60_000);
});

test('through supabase-js, a stalled read comes back as an error, not a hang', async () => {
  const { fetch, calls } = make(['hang']);
  const supabase = createClient(BASE, 'test-key', {
    global: { fetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const started = Date.now();
  const { data, error, status } = await supabase.from('profiles').select('id').limit(1);
  assert.equal(data, null);
  assert.equal(status, 0);
  assert.match(error.hint, /aborted/);
  // Two attempts of 30ms, no postgrest-js backoff on top (that would be 1s+).
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - started < 900, `took ${Date.now() - started}ms`);
});

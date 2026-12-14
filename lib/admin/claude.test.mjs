import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchClaudeMessages } from './claude.js';

// No external calls. Exercise both places a retry can outlive the caller.
function stubMessages(t, handler) {
  const key = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'unit-test';
  t.after(() => {
    if (key === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = key;
  });
  return t.mock.method(globalThis, 'fetch', handler);
}

test('a cancelled model request is not retried', async (t) => {
  const controller = new AbortController();
  const mock = stubMessages(t, async (_url, { signal }) => {
    assert.equal(signal, controller.signal);
    controller.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(fetchClaudeMessages({}, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(mock.mock.callCount(), 1);
});

test('the caller deadline also interrupts backoff before a retry', async (t) => {
  const controller = new AbortController();
  const mock = stubMessages(t, async () => {
    setImmediate(() => controller.abort(new DOMException('Timed out', 'TimeoutError')));
    return Response.json({}, { status: 503 });
  });
  await assert.rejects(fetchClaudeMessages({}, { signal: controller.signal }), { name: 'TimeoutError' });
  assert.equal(mock.mock.callCount(), 1);
});

test('admin callers without a deadline can still read a normal response', async (t) => {
  const mock = stubMessages(t, async () => Response.json({ content: [] }));
  assert.deepEqual(await fetchClaudeMessages({}), { content: [] });
  assert.equal(mock.mock.callCount(), 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createGatePasses } from './gate-passes.ts';

test('a pass lasts for its time and no longer, per user and per gate', () => {
  let t = 1_000;
  const passes = createGatePasses({ ttlMs: 30_000, now: () => t });
  assert.equal(passes.has('a', 'role'), false);
  passes.grant('a', 'role');
  assert.equal(passes.has('a', 'role'), true);
  assert.equal(passes.has('a', 'subscription'), false);
  assert.equal(passes.has('b', 'role'), false);
  t += 29_999;
  assert.equal(passes.has('a', 'role'), true);
  t += 1;
  assert.equal(passes.has('a', 'role'), false);
});

test('granting again extends the pass', () => {
  let t = 0;
  const passes = createGatePasses({ ttlMs: 10, now: () => t });
  passes.grant('a', 'subscription');
  t = 8;
  passes.grant('a', 'subscription');
  t = 15;
  assert.equal(passes.has('a', 'subscription'), true);
});

test('at the cap the oldest passes go first', () => {
  const passes = createGatePasses({ maxEntries: 2, now: () => 0 });
  passes.grant('a', 'role');
  passes.grant('b', 'role');
  passes.grant('a', 'role'); // a is now the newest
  passes.grant('c', 'role');
  assert.equal(passes.has('b', 'role'), false);
  assert.equal(passes.has('a', 'role'), true);
  assert.equal(passes.has('c', 'role'), true);
});

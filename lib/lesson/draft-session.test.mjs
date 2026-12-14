import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftSession, hasCompleteDraftBlocks } from './draft-session.ts';

const first = '2026-12-12T08:00:01.123456+00:00';
const second = '2026-12-12T08:00:01.123457+00:00';

function blocksForm(blocks) {
  const fd = new FormData();
  fd.set('blocks', JSON.stringify(blocks));
  return fd;
}

test('only a complete read can open the draft editor, including genuine empty drafts', () => {
  assert.equal(hasCompleteDraftBlocks(null, 0), false);
  assert.equal(hasCompleteDraftBlocks([], null), false);
  assert.equal(hasCompleteDraftBlocks([], 1), false);
  assert.equal(hasCompleteDraftBlocks([{}], 2), false);
  assert.equal(hasCompleteDraftBlocks([{}], 1), true);
  assert.equal(hasCompleteDraftBlocks([], 0), true);
});

test('versions stay local to one tab and retain database precision across separate forms', async () => {
  const tab = createDraftSession(first, 2);
  const otherTab = createDraftSession(first, 2);
  const updateMetadata = tab(async (_, fd) => {
    assert.equal(fd.get('expected_updated_at'), first);
    return { ok: true, data: { updatedAt: second } };
  });
  const currentVersion = async (_, fd) => fd.get('expected_updated_at');
  await updateMetadata(null, new FormData());
  assert.equal(await tab(currentVersion)(null, new FormData()), second);
  assert.equal(await otherTab(currentVersion)(null, new FormData()), first);
  await otherTab(async () => ({ ok: false, data: { updatedAt: second } }))(null, new FormData());
  assert.equal(await otherTab(currentVersion)(null, new FormData()), first);
});

test('clearing the last saved block needs confirmation, while an empty draft can be renamed', async () => {
  const tab = createDraftSession(first, 1);
  const calls = [];
  const save = async (_, fd) => {
    calls.push([fd.get('expected_updated_at'), fd.get('confirm_clear')]);
    return { ok: true, data: { updatedAt: second, blockCount: 0 } };
  };
  const cancelled = await tab(save, async () => false)(null, blocksForm([]));
  assert.equal(cancelled.ok, false);
  assert.deepEqual(calls, []);
  await tab(save, async () => true)(null, blocksForm([]));
  await tab(save, async () => assert.fail('Already empty'))(null, blocksForm([]));
  assert.deepEqual(calls, [[first, 'yes'], [second, null]]);
});

test('a tag edit that did not advance the version cannot bless stale block data', async () => {
  const tab = createDraftSession(first, 0);
  await tab(async () => ({ ok: true, data: { savedAt: 34 } }))(null, new FormData());
  const save = tab(async (_, fd) => {
    assert.equal(fd.get('expected_updated_at'), first);
    assert.equal(fd.has('confirm_clear'), false);
    return { ok: true, data: { updatedAt: second, blockCount: 1 } };
  }, async () => assert.fail('Not clearing'));
  await save(null, blocksForm([{ id: 'new-block' }]));
  const cancelled = await tab(async () => assert.fail('Canceled'), async () => false)(null, blocksForm([]));
  assert.equal(cancelled.ok, false);
});

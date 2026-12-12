import { skippedBlockIdsForForwardJump } from './runtime-progress.mjs';

function clampIndex(index, total) {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(index, total - 1));
}

// The identity a block is navigated by. Branch fields
// (on_correct_block_id, etc.) reference the author-facing content id,
// which is preserved verbatim through the save→reload cycle — whereas
// block.id is a fresh database row id assigned on insert. So resolve
// navigation by content.id when present, falling back to block.id for
// blocks that have no content id.
function navId(block) {
  const cid = block?.content?.id;
  if (cid != null && String(cid) !== '') return String(cid);
  return block?.id != null ? String(block.id) : '';
}

// A completed answer can be saved before Continue records the jump. Restore
// the same feedback and rejoin as a live answer. An unchosen feedback slide
// may already be in completed_blocks because forward jumps mark skips.
export function resolveResumeNavigation({
  blocks = [],
  completedBlockIds = [],
  checkAnswers = {},
  isComplete = false,
} = {}) {
  const start = { currentIndex: 0, activeBranchState: null, skippedBlockIds: [] };
  if (isComplete || !blocks.length || !completedBlockIds?.length) return start;

  const done = new Set(completedBlockIds.map(String));
  const completed = (block) => block?.id != null && done.has(String(block.id));
  const furthest = blocks.findLastIndex(completed);
  if (furthest < 0) return start;
  const linear = { ...start, currentIndex: clampIndex(furthest + 1, blocks.length) };

  // Only a finalized check can choose a path. In particular, a miss on a
  // retry check without a completion stamp must leave the retry gate intact.
  const source = blocks.findLastIndex((block) =>
    completed(block) && typeof checkAnswers?.[block.id]?.correct === 'boolean');
  if (source < 0) return linear;
  const block = blocks[source];
  const blockIndexById = buildBlockIndexMap(blocks);
  const branch = resolveAnswerNavigation({
    block, isCorrect: checkAnswers[block.id].correct, currentIndex: source,
    totalBlocks: blocks.length, blockIndexById,
  });
  if (!branch.targetResolved || branch.nextIndex <= source) return linear;

  const target = branch.nextIndex;
  let currentIndex = target;
  let activeBranchState = branch.activeBranchState;
  if (target <= furthest) {
    // Feedback can complete on a reading timer, before its Continue button
    // has skipped the other path. Never drag a learner back from later work.
    if (!completed(blocks[target])) return linear;
    const after = resolveContinueNavigation({
      blocks, currentIndex: target, activeBranchState, blockIndexById,
    });
    if (after.nextIndex <= furthest) return linear;
    currentIndex = after.nextIndex;
    activeBranchState = null;
  }

  const skippedBlockIds = skippedBlockIdsForForwardJump(blocks, source, currentIndex)
    .filter((id) => !done.has(String(id)));
  return { currentIndex, activeBranchState, skippedBlockIds };
}

export function resolveResumeIndex(options) {
  return resolveResumeNavigation(options).currentIndex;
}

export function buildBlockIndexMap(blocks = []) {
  const map = new Map();
  // Index content ids first (the stable branch-target identity), then
  // fill in block ids for anything without a content id. A content id
  // wins on collision because that's what branch fields point at.
  blocks.forEach((block, index) => {
    const cid = block?.content?.id;
    if (cid != null && String(cid) !== '' && !map.has(String(cid))) {
      map.set(String(cid), index);
    }
  });
  blocks.forEach((block, index) => {
    if (block?.id != null && !map.has(String(block.id))) {
      map.set(String(block.id), index);
    }
  });
  return map;
}

export function resolveAnswerNavigation({
  block,
  isCorrect,
  currentIndex = 0,
  totalBlocks = 0,
  blockIndexById = new Map(),
}) {
  const content = block?.content || {};
  const targetId = isCorrect ? content.on_correct_block_id : content.on_incorrect_block_id;
  const linearNextIndex = clampIndex(currentIndex + 1, totalBlocks);
  const targetIndex = targetId != null ? blockIndexById.get(String(targetId)) : null;

  if (Number.isInteger(targetIndex)) {
    return {
      nextIndex: targetIndex,
      activeBranchState: {
        sourceBlockId: navId(block) || null,
        chosenBlockId: String(targetId),
        rejoinBlockId: content.rejoin_at_block_id != null ? String(content.rejoin_at_block_id) : null,
      },
      targetResolved: true,
    };
  }

  return {
    nextIndex: linearNextIndex,
    activeBranchState: null,
    targetResolved: false,
  };
}

export function resolveContinueNavigation({
  blocks = [],
  currentIndex = 0,
  activeBranchState = null,
  blockIndexById = new Map(),
  reviewMode = false,
}) {
  const totalBlocks = blocks.length;
  if (totalBlocks === 0) {
    return { nextIndex: 0, activeBranchState: null };
  }

  const current = blocks[currentIndex] || null;
  const currentId = navId(current);
  const linearNextIndex = clampIndex(currentIndex + 1, totalBlocks);
  // Staff review includes both feedback branches, in authored order.
  if (reviewMode) return { nextIndex: linearNextIndex, activeBranchState: null };
  let nextIndex = linearNextIndex;
  let nextBranchState = activeBranchState;

  const blockRejoinId = current?.content?.rejoin_at_block_id != null
    ? String(current.content.rejoin_at_block_id)
    : null;

  if (
    nextBranchState?.sourceBlockId
    && currentId
    && currentId === String(nextBranchState.chosenBlockId)
    && nextBranchState.rejoinBlockId
    && String(nextBranchState.rejoinBlockId) !== currentId
  ) {
    const rejoinIdx = blockIndexById.get(String(nextBranchState.rejoinBlockId));
    if (Number.isInteger(rejoinIdx)) {
      nextIndex = rejoinIdx;
    }
  } else if (blockRejoinId && currentId && blockRejoinId !== currentId) {
    const rejoinIdx = blockIndexById.get(blockRejoinId);
    if (Number.isInteger(rejoinIdx)) {
      nextIndex = rejoinIdx;
    }
  }

  if (nextBranchState?.rejoinBlockId && currentId && currentId === String(nextBranchState.rejoinBlockId)) {
    nextBranchState = null;
  }

  return { nextIndex, activeBranchState: nextBranchState };
}

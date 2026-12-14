import { buildBlockIndexMap } from './runtime-navigation.mjs';

export const BRANCH_FIELDS = [
  ['on_correct_block_id', 'If the answer is correct'],
  ['on_incorrect_block_id', 'If the answer is incorrect'],
  ['rejoin_at_block_id', 'Rejoin both paths at'],
];

/** Assign a persistent navigation id to older slides before they can be targeted. */
export function withTutorNavigationId(content, id) {
  return content.id != null && String(content.id).trim() ? content : { ...content, id };
}

export function tutorBranchOptions(blocks, sourceIndex, indexById = buildBlockIndexMap(blocks)) {
  return blocks.slice(sourceIndex + 1).flatMap((block, offset) => {
    const index = sourceIndex + offset + 1;
    const id = String(block.content?.id ?? '');
    // An ambiguous legacy id must not send the student to a different slide.
    return id && indexById.get(id) === index ? [{ block, id, index }] : [];
  });
}

export function tutorBranchProblems(block, index, indexById, blocks) {
  if (block.block_type !== 'check' && block.block_type !== 'desmos_interactive') return [];
  const targets = new Map();
  const problems = [];
  for (const [field, label] of BRANCH_FIELDS) {
    const id = block.content?.[field];
    if (!id) continue;
    const target = indexById.get(String(id));
    if (target == null || target <= index) {
      problems.push(`${label}: choose a slide later in the lesson or clear this setting.`);
    } else {
      targets.set(field, target);
    }
  }
  const rejoin = targets.get('rejoin_at_block_id');
  if (rejoin != null && ['on_correct_block_id', 'on_incorrect_block_id'].some(
    (field) => (targets.get(field) ?? -1) >= rejoin,
  )) {
    problems.push('Rejoin at a slide after both answer destinations.');
  }
  // With a rejoin, each path is one feedback slide. A terminal or a nested
  // check cannot return via the feedback slide’s normal Continue behavior.
  if (rejoin != null && blocks) {
    for (const [field, label] of BRANCH_FIELDS.slice(0, 2)) {
      const target = targets.get(field);
      if (target != null && !['text', 'video', 'question_link'].includes(blocks[target].block_type)) {
        problems.push(`${label}: use an explanation, video, or linked practice question before rejoining.`);
      }
    }
  }
  return problems;
}

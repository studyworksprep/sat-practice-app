'use client';

import { BRANCH_FIELDS, tutorBranchOptions } from '@/lib/lesson/tutor-branching.mjs';
import { kindFor, summarize, type Block, type Content } from './block-kinds';
import s from './LessonBuilder.module.css';

export function BranchingFields({ block, blocks, index, onChange }: {
  block: Block;
  blocks: Block[];
  index: number;
  onChange: (content: Content) => void;
}) {
  const options: Array<{ block: Block; id: string; index: number }> = tutorBranchOptions(blocks, index);
  const hasBranch = BRANCH_FIELDS.some(([field]) => Boolean(block.content[field]));
  if (!options.length && !hasBranch) return null;
  return (
    <details className={s.extraControls}>
      <summary>What happens after students answer?</summary>
      <div className={s.extraFields}>
        <p className={s.hint}>
          Leave both outcomes on the next slide for a straight path. For two separate feedback slides, choose
          both destinations and a later slide where everyone comes back together.
          If retries are on, branching happens after the final answer.
        </p>
        {BRANCH_FIELDS.map(([field, label]) => {
          const current = String(block.content[field] ?? '');
          const alias = options.find(({ block: target }) => target.id === current)?.id;
          const value = options.some(({ id }) => id === current) ? current : alias ?? current;
          return (
            <label className={s.field} key={field}>
              <span className={s.fieldLabel}>{label}</span>
              <select className={s.select} value={value} onChange={(e) => {
                const next = { ...block.content };
                if (e.target.value) next[field] = e.target.value;
                else delete next[field];
                onChange(next);
              }}>
                <option value="">{field === 'rejoin_at_block_id' ? 'No shared return slide' : 'Next slide in order'}</option>
                {value && !options.some(({ id }) => id === value) &&
                  <option value={value}>Current destination is unavailable</option>}
                {options.map(({ block: target, id, index: targetIndex }) => (
                  <option key={id} value={id}>
                    {targetIndex + 1}. {kindFor(target.block_type).label}{summarize(target, 52) ? ': ' + summarize(target, 52) : ''}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
    </details>
  );
}

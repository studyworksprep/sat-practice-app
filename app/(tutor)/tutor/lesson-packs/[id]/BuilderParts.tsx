// Presentational pieces of the lesson-pack builder: question rows, the
// full-question preview, and the concept-tag picker. State lives in
// <LessonPackBuilder>; everything here renders props.

'use client';

import { useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { QuestionRenderer } from '@/lib/ui/QuestionRenderer';
import {
  LEVEL_NAME,
  levelBucket,
  type PackQuestion,
  type PackTestType,
  type QuestionPreview,
} from '../pack-shared';
import s from './LessonPackBuilder.module.css';

export type ConceptTag = { id: string; name: string };
export type PreviewState =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: QuestionPreview };

// ──────────────────────────────────────────────────────────
// Rows
// ──────────────────────────────────────────────────────────

export function RowBody({
  q,
  testType,
  expanded,
  onToggle,
}: {
  q: PackQuestion;
  testType: PackTestType;
  expanded: boolean;
  onToggle: () => void;
}) {
  const bucket = levelBucket(testType, q.level);
  return (
    <button
      type="button"
      onClick={onToggle}
      className={s.rowMeta}
      aria-expanded={expanded}
      title={expanded ? 'Hide the full question' : 'Show the full question, answer and explanation'}
    >
      <span className={s.rowTopLine}>
        <span className={s.disclosure} aria-hidden="true">{expanded ? '▾' : '▸'}</span>
        <span className={s.code}>{q.code}</span>
        {testType === 'sat' && q.questionType === 'spr' && <span className={s.typeBadge}>Typed answer</span>}
        {q.hasPassage && <span className={s.typeBadge}>Passage</span>}
        {bucket && (
          <span className={`${s.bandBadge} ${s[`bandBadge_${bucket}`]}`}>
            {LEVEL_NAME[testType]} {q.level}
          </span>
        )}
        {!q.available && <span className={s.unavailableBadge}>No longer available</span>}
      </span>
      <span className={s.rowSubLine}>
        {[q.source, q.group, q.topic, q.subtopic].filter(Boolean).join(' · ') || 'Uncategorized'}
      </span>
      <span className={s.rowSnippet}>{q.snippet || 'No question text on file.'}</span>
    </button>
  );
}

export function PackRow({
  q,
  index,
  count,
  testType,
  expanded,
  onToggle,
  onRemove,
  onMove,
  busy,
  preview,
}: {
  q: PackQuestion;
  index: number;
  count: number;
  testType: PackTestType;
  expanded: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
  busy: boolean;
  preview: PreviewState | undefined;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: q.id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };
  return (
    <li ref={setNodeRef} style={style} className={s.row} data-unavailable={!q.available || undefined}>
      <div className={s.rowMain}>
        <button
          type="button"
          className={s.dragHandle}
          aria-label={`Drag to reorder ${q.code}`}
          {...attributes}
          {...listeners}
        >
          ⋮⋮
        </button>
        <span className={s.posBadge}>{index + 1}</span>
        <RowBody q={q} testType={testType} expanded={expanded} onToggle={onToggle} />
        <div className={s.rowActions}>
          <button
            type="button"
            onClick={() => onMove(-1)}
            disabled={index === 0}
            className={s.moveBtn}
            aria-label={`Move ${q.code} up`}
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => onMove(1)}
            disabled={index === count - 1}
            className={s.moveBtn}
            aria-label={`Move ${q.code} down`}
          >
            ↓
          </button>
          <button
            type="button"
            onClick={onRemove}
            disabled={busy}
            className={s.removeBtn}
            aria-label={`Remove ${q.code} from pack`}
          >
            Remove
          </button>
        </div>
      </div>
      {expanded && <PreviewPanel state={preview} />}
    </li>
  );
}

// ──────────────────────────────────────────────────────────
// Full-question preview. QuestionRenderer in review mode draws the
// passage, stem and choices exactly as a student sees them; passing
// `result` reveals the correct answer and explanation.
// ──────────────────────────────────────────────────────────

export function PreviewPanel({ state }: { state: PreviewState | undefined }) {
  const [showAnswer, setShowAnswer] = useState(true);
  if (!state || state.status === 'loading') {
    return <div className={s.previewEmpty}>Loading question…</div>;
  }
  if (state.status === 'error') {
    return <div className={s.previewEmpty}>{state.error}</div>;
  }
  const { question, result, reviewHref } = state.data;
  return (
    <div className={s.preview}>
      <div className={s.previewBar}>
        <label className={s.checkPill}>
          <input type="checkbox" checked={showAnswer} onChange={(e) => setShowAnswer(e.target.checked)} />
          Show answer and explanation
        </label>
        {reviewHref && (
          <a href={reviewHref} target="_blank" rel="noreferrer" className={s.linkBtn}>
            Open full page ↗
          </a>
        )}
      </div>
      <QuestionRenderer
        key={`${question.questionId}-${showAnswer ? 'a' : 'q'}`}
        mode="review"
        layout="single"
        question={question}
        result={showAnswer ? result : null}
      />
    </div>
  );
}

// ──────────────────────────────────────────────────────────
// Concept tags (SAT; managers and admins)
// ──────────────────────────────────────────────────────────

export function TagPicker({
  allTags,
  selectedIds,
  onToggle,
  query,
  onQueryChange,
}: {
  allTags: ConceptTag[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  query: string;
  onQueryChange: (q: string) => void;
}) {
  const selected = new Set(selectedIds);
  const needle = query.trim().toLowerCase();
  const visible = needle ? allTags.filter((t) => t.name.toLowerCase().includes(needle)) : allTags;
  return (
    <div className={s.tagPicker}>
      <input
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Filter tags…"
        className={s.tagPickerSearch}
        aria-label="Filter tag list"
      />
      <div className={s.tagPickerList}>
        {visible.length === 0 ? (
          <span className={s.tagPickerEmpty}>No tags match.</span>
        ) : (
          visible.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onToggle(t.id)}
              className={`${s.tagChip} ${selected.has(t.id) ? s.tagChipOn : ''}`}
              aria-pressed={selected.has(t.id)}
            >
              {t.name}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export function SelectedTagChips({
  allTags,
  selectedIds,
  onRemove,
}: {
  allTags: ConceptTag[];
  selectedIds: string[];
  onRemove: (id: string) => void;
}) {
  const byId = new Map(allTags.map((t) => [t.id, t.name]));
  return (
    <div className={s.selectedTags}>
      {selectedIds.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onRemove(id)}
          className={`${s.tagChip} ${s.tagChipOn}`}
          aria-label={`Remove tag ${byId.get(id) ?? id}`}
        >
          {byId.get(id) ?? id} ×
        </button>
      ))}
    </div>
  );
}

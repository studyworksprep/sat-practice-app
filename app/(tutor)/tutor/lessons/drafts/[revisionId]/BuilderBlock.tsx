// One block in the lesson builder: a row that names the block in plain
// words, and, when open, its form plus the AI assist box.

'use client';

import { useState } from 'react';
import { IconTile } from '@/lib/ui/IconTile';
import { Button } from '@/lib/ui/Button';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CopyIcon,
  SparklesIcon,
  TrashIcon,
} from '@/lib/ui/icons';
import { mergeAssistedContent } from '@/lib/lesson/blockAssist';
import { BlockPreview } from '@/app/(admin)/admin/lessons/[lessonId]/BlockPreview';
import { BlockForm } from './BlockForms';
import { kindFor, summarize, type Block, type Content } from './block-kinds';
import s from './LessonBuilder.module.css';

export type AssistContext = { title: string; description: string; outline: string[] };

type AssistState =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'done'; previous: Content }
  | { status: 'error'; message: string };

export function BuilderBlock({
  block,
  index,
  count,
  open,
  problems,
  assistContext,
  onToggle,
  onChange,
  onMove,
  onDuplicate,
  onDelete,
}: {
  block: Block;
  index: number;
  count: number;
  open: boolean;
  problems: string[];
  assistContext: () => AssistContext;
  onToggle: () => void;
  onChange: (next: Content) => void;
  onMove: (direction: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const kind = kindFor(block.block_type);
  const isFinish = block.block_type === 'lesson_complete';
  const summary = summarize(block);
  // Bumped whenever the content is replaced wholesale, so the rich text
  // boxes (which only read their starting text once) pick up the change.
  const [revision, setRevision] = useState(0);
  const [request, setRequest] = useState('');
  const [assist, setAssist] = useState<AssistState>({ status: 'idle' });
  const [confirmDelete, setConfirmDelete] = useState(false);

  function replaceContent(next: Content) {
    onChange(next);
    setRevision((n) => n + 1);
  }

  async function runAssist() {
    setAssist({ status: 'working' });
    const previous = block.content;
    try {
      const res = await fetch('/api/teacher/lessons/block-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          blockType: block.block_type,
          content: previous,
          request,
          lesson: assistContext(),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok || !body.data?.content) {
        setAssist({
          status: 'error',
          message: body?.error ?? 'AI assist is unavailable right now. Your block was not changed.',
        });
        return;
      }
      replaceContent(mergeAssistedContent(previous, body.data.content));
      setRequest('');
      setAssist({ status: 'done', previous });
    } catch {
      setAssist({ status: 'error', message: 'AI assist is unavailable right now. Your block was not changed.' });
    }
  }

  function undoAssist() {
    if (assist.status !== 'done') return;
    replaceContent(assist.previous);
    setAssist({ status: 'idle' });
  }

  return (
    <article className={`${s.block} ${open ? s.blockOpen : ''} ${s[`edge_${kind.palette}`] ?? ''}`}>
      <header className={s.blockHead}>
        <button type="button" className={s.blockToggle} onClick={onToggle} aria-expanded={open}>
          <span className={s.blockNumber}>{index + 1}</span>
          <IconTile icon={kind.icon} palette={kind.palette} size="md" />
          <span className={s.blockTitle}>
            <span className={s.blockKind}>
              {kind.label}
              {problems.length > 0 && <span className={s.attention}>Needs attention</span>}
            </span>
            {!open && <span className={s.blockSummary}>{summary || 'Nothing here yet. Open to fill it in.'}</span>}
          </span>
          <ChevronRightIcon size={16} className={`${s.chevron} ${open ? s.chevronOpen : ''}`} />
        </button>
        <div className={s.blockTools}>
          <button
            type="button"
            className={s.iconBtn}
            onClick={() => onMove(-1)}
            disabled={index === 0 || isFinish}
            aria-label={`Move block ${index + 1} up`}
            title="Move up"
          >
            <ArrowUpIcon size={16} />
          </button>
          <button
            type="button"
            className={s.iconBtn}
            onClick={() => onMove(1)}
            disabled={index >= count - 1 || isFinish}
            aria-label={`Move block ${index + 1} down`}
            title="Move down"
          >
            <ArrowDownIcon size={16} />
          </button>
          <button
            type="button"
            className={s.iconBtn}
            onClick={onDuplicate}
            disabled={isFinish}
            aria-label={`Make a copy of block ${index + 1}`}
            title="Make a copy"
          >
            <CopyIcon size={16} />
          </button>
          <button
            type="button"
            className={`${s.iconBtn} ${s.iconBtnDanger}`}
            onClick={() => setConfirmDelete(true)}
            aria-label={`Remove block ${index + 1}`}
            title="Remove"
          >
            <TrashIcon size={16} />
          </button>
        </div>
      </header>

      {confirmDelete && (
        <div className={s.confirmRow} role="alert">
          <span>Remove this {kind.label.toLowerCase()} block?</span>
          <Button type="button" size="sm" variant="remove" onClick={onDelete}>
            Remove
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
            Keep it
          </Button>
        </div>
      )}

      {open && (
        <div className={s.blockBody}>
          <div className={s.form}>
            <BlockForm block={block} revision={revision} onChange={onChange} />
            {(block.block_type === 'check' || block.block_type === 'video') && (
              <div className={s.seen}>
                <span className={s.seenLabel}>What students see</span>
                <BlockPreview block={block} />
              </div>
            )}
            {problems.length > 0 && (
              <ul className={s.problems}>
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            )}
          </div>

          {kind.assistPrompt && (
            <aside className={s.assist} aria-label="AI assist">
              <div className={s.assistHead}>
                <IconTile icon={SparklesIcon} palette="violet" size="sm" />
                <strong>AI assist</strong>
              </div>
              <p className={s.assistText}>
                {block.block_type === 'question_link'
                  ? 'Say what kind of question you want and the AI will pick one from the question bank.'
                  : 'Type what you have, even rough notes. The AI reads this block and finishes it for you.'}
              </p>
              <textarea
                className={s.assistInput}
                rows={2}
                value={request}
                placeholder={kind.assistPrompt}
                aria-label="Instructions for the AI"
                disabled={assist.status === 'working'}
                onChange={(e) => setRequest(e.target.value)}
              />
              <div className={s.assistActions}>
                <button type="button" className={s.assistBtn} onClick={runAssist} disabled={assist.status === 'working'}>
                  <SparklesIcon size={16} />
                  {assist.status === 'working'
                    ? 'Working on it…'
                    : block.block_type === 'question_link'
                      ? 'Find a question'
                      : 'Finish this block'}
                </button>
                {assist.status === 'done' && (
                  <button type="button" className={s.linkBtn} onClick={undoAssist}>
                    Undo AI changes
                  </button>
                )}
              </div>
              <div aria-live="polite">
                {assist.status === 'working' && <p className={s.assistNote}>This usually takes under a minute.</p>}
                {assist.status === 'done' && (
                  <p className={s.assistNote}>Updated. Read it over, and check the answer before you save.</p>
                )}
                {assist.status === 'error' && <p className={s.assistError}>{assist.message}</p>}
              </div>
            </aside>
          )}
        </div>
      )}
    </article>
  );
}

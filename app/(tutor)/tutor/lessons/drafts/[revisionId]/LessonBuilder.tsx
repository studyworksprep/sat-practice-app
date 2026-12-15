// The tutor lesson builder: one page to name a lesson, say what it
// covers, and stack up its blocks.
//
// It edits the same draft (lesson_revisions + lesson_revision_blocks)
// as the advanced editor that admins and managers use, but shows none
// of the machinery: block kinds have everyday names (block-kinds.ts),
// each has a short form (BlockForms.tsx), there is one Save button, and
// every block has an AI assist box (BuilderBlock.tsx) that turns rough
// notes into a finished block. Content the forms don't show is carried
// through untouched.

'use client';

import { useActionState, useEffect, useMemo, useState } from 'react';
import { Button } from '@/lib/ui/Button';
import { IconTile } from '@/lib/ui/IconTile';
import { EyeIcon, LayersIcon, PencilIcon, PlusIcon, TargetIcon, ClipboardCheckIcon } from '@/lib/ui/icons';
import { LessonSlideshow } from '@/lib/ui/LessonSlideshow';
import { describeLessonTopicRows, untaggedLessonTagOptions } from '@/lib/lesson/catalog';
import {
  createStarterBlock, duplicateBlock, indexSharedPrompts, recomputeSortOrders, removeBlockAt, setSharedPromptOnBlocks,
} from '@/lib/lesson/editor-utils.mjs';
import { SharedPromptEditor, type SharedPrompt } from '@/app/(admin)/admin/lessons/[lessonId]/SharedPromptEditor';
import { buildBlockIndexMap } from '@/lib/lesson/runtime-navigation.mjs';
import { tutorBranchProblems, withTutorNavigationId } from '@/lib/lesson/tutor-branching.mjs';
import { validateLessonBlocks } from '@/lib/lesson/lesson-validation.mjs';
import { importSpecIntoBlocks, type ImportMode } from '@/lib/lesson/builder-import';
import { BuilderBlock, type AssistContext } from './BuilderBlock';
import {
  ADDABLE_TYPES,
  BLOCK_KINDS,
  blockProblems,
  kindFor,
  summarize,
  type Block,
  type BlockType,
  type Content,
} from './block-kinds';
import s from './LessonBuilder.module.css';

type ActionState = { ok?: boolean; error?: string; data?: { savedAt?: number } } | null;
type FormAction = (prev: unknown, formData: FormData) => Promise<unknown>;

type TopicRow = {
  id: string;
  source_topic_id?: string | null;
  section: string | null;
  domain_name: string | null;
  skill_code: string | null;
};
type Technique = { technique_id: string; name: string };
type CatalogTechnique = { id: string; name: string; description: string; section: string | null };

export type LessonBuilderProps = {
  revision: {
    id: string;
    title: string;
    description: string | null;
    change_summary: string | null;
  };
  initialBlocks: Array<Partial<Block> & { content?: unknown }>;
  topics: TopicRow[];
  techniques: Technique[];
  techniqueCatalog: CatalogTechnique[];
  actions: {
    saveDraft: FormAction;
    submit: FormAction;
    deleteDraft: FormAction;
    addTopic: FormAction;
    removeTopic: FormAction;
    addTechnique: FormAction;
    removeTechnique: FormAction;
  };
};

// LessonSlideshow is untyped JS; alias it with the props passed here.
const Slideshow = LessonSlideshow as unknown as (props: {
  blocks: Block[];
  questionLinkHref: string | null;
  showCompleteButton?: boolean;
}) => React.ReactElement;

let keyCounter = 0;
function withIds(blocks: LessonBuilderProps['initialBlocks']): Block[] {
  return (blocks ?? []).map((b, i) => {
    const content = (b.content && typeof b.content === 'object' ? b.content : {}) as Content;
    const contentId = typeof content.id === 'string' ? content.id : undefined;
    const id = b.id ?? contentId ?? `block_${Date.now()}_${keyCounter++}_${i}`;
    return {
      ...b,
      id,
      block_type: b.block_type ?? 'text',
      sort_order: i,
      content: withTutorNavigationId(content, b.source_block_id ?? id),
    };
  });
}

// A new block starts with empty boxes and placeholders, not filler text
// the tutor has to delete. The graphing activity is the exception: it
// needs working instructions and an expression to be valid, so it opens
// with a small example to edit.
function newBlock(type: BlockType, index: number): Block {
  const starter = createStarterBlock(type, index) as Block;
  const c = starter.content;
  if (type === 'text') return { ...starter, content: { ...c, html: '' } };
  if (type === 'check') return { ...starter, content: { ...c, prompt: '', choices: ['', '', '', ''], correct_index: 0 } };
  if (type === 'desmos_interactive') {
    return {
      ...starter,
      content: {
        ...c,
        title: 'Graph the line',
        instructions_html: '<p>Type <strong>y=x</strong> into the calculator.</p>',
        caption_html: '',
        feedback: {
          ...((c.feedback ?? {}) as Content),
          reveal_solution_after_attempts: 3,
          solution_html: '<p>Type <strong>y=x</strong> into the calculator.</p>',
        },
      },
    };
  }
  return starter;
}

// The finish screen ends the lesson, so it stays last however blocks
// are added or moved.
function finishLast(list: Block[]): Block[] {
  const idx = list.findIndex((b) => b.block_type === 'lesson_complete');
  if (idx < 0 || idx === list.length - 1) return list;
  const copy = [...list];
  const [finish] = copy.splice(idx, 1);
  copy.push(finish);
  return copy;
}

export function LessonBuilder({
  revision,
  initialBlocks,
  topics,
  techniques,
  techniqueCatalog,
  actions,
}: LessonBuilderProps) {
  const [title, setTitle] = useState(revision.title ?? '');
  const [description, setDescription] = useState(revision.description ?? '');
  const [blocks, setBlocks] = useState<Block[]>(() => withIds(initialBlocks));
  const [openId, setOpenId] = useState<string | null>(null);
  // Where the "what kind of block?" menu is showing: the position a new
  // block would take, or null when it is closed.
  const [addAt, setAddAt] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [activePromptId, setActivePromptId] = useState<string | null>();
  const editingPrompt = activePromptId !== undefined;
  const sharedPrompts = useMemo(() => indexSharedPrompts(blocks), [blocks]);

  const snapshot = (t: string, d: string, b: Block[]) => JSON.stringify({ t, d, b });
  // Starts equal to what was loaded (ids included), so the page does not
  // open "unsaved".
  const [saved, setSaved] = useState(() => snapshot(title, description, blocks));
  const [saveState, saveAction, saving] = useActionState(actions.saveDraft as never, null) as [
    ActionState,
    (formData: FormData) => void,
    boolean,
  ];

  const current = snapshot(title, description, blocks);
  const dirty = current !== saved;

  // When a save lands, what was sent becomes the saved copy; anything
  // typed while it was in flight stays unsaved.
  const [sent, setSent] = useState(saved);
  const [appliedSavedAt, setAppliedSavedAt] = useState<number | undefined>(undefined);
  const savedAt = saveState?.ok ? saveState.data?.savedAt : undefined;
  if (savedAt && savedAt !== appliedSavedAt) {
    setAppliedSavedAt(savedAt);
    setSaved(sent);
  }

  // Leaving with unsaved work loses it: the save replaces every block.
  useEffect(() => {
    if (!dirty && !editingPrompt) return undefined;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty, editingPrompt]);

  // The same check the server runs before it saves. Its messages are
  // written for the advanced editor, so the page shows the plain ones
  // from blockProblems and a general line for anything they don't cover.
  const validation = useMemo(() => validateLessonBlocks(blocks), [blocks]);
  const problemsById = useMemo(() => {
    const map: Record<string, string[]> = {};
    const indexById = buildBlockIndexMap(blocks);
    blocks.forEach((block, index) => {
      map[block.id] = [...blockProblems(block), ...tutorBranchProblems(block, index, indexById, blocks)];
    });
    for (const issue of validation.errors as Array<{ blockId?: string | null; code: string; message: string }>) {
      const id = issue.blockId ?? '';
      if (map[id] && ['desmos_schema_invalid', 'compare_missing_test_values'].includes(issue.code)) {
        map[id].push(`Calculator setup: ${issue.message.replace(/^desmos_interactive\./, '')}`);
      } else if (map[id] && map[id].length === 0) {
        map[id] = ['Something in this block isn’t set up right. Try AI assist, or remove the block and add it again.'];
      }
    }
    return map;
  }, [blocks, validation]);
  const blocksWithProblems = blocks.filter((b) => problemsById[b.id]?.length > 0);
  const hasFinish = blocks.some((b) => b.block_type === 'lesson_complete');

  function commit(next: Block[]) {
    setBlocks(recomputeSortOrders(finishLast(next)) as Block[]);
  }

  function addBlock(type: BlockType) {
    if (type === 'lesson_complete' && hasFinish) return;
    const at = addAt ?? blocks.length;
    const block = newBlock(type, at);
    const next = [...blocks];
    next.splice(at, 0, block);
    commit(next);
    setOpenId(block.id);
    setAddAt(null);
  }

  function updateContent(id: string, content: Content) {
    setBlocks((list) => list.map((b) => (b.id === id ? { ...b, content } : b)));
  }

  function move(index: number, direction: -1 | 1) {
    const to = index + direction;
    if (to < 0 || to >= blocks.length) return;
    if (blocks[to].block_type === 'lesson_complete') return;
    const next = [...blocks];
    [next[index], next[to]] = [next[to], next[index]];
    commit(next);
  }

  function duplicate(index: number) {
    const copy = duplicateBlock(blocks[index], index + 1) as Block;
    const next = [...blocks];
    next.splice(index + 1, 0, copy);
    commit(next);
    setOpenId(copy.id);
  }

  function remove(index: number) {
    const removed = blocks[index];
    commit(removeBlockAt(blocks, index) as Block[]);
    if (openId === removed.id) setOpenId(null);
  }

  // What the AI is told about the rest of the lesson when it helps
  // with one block.
  const assistContext = (): AssistContext => ({
    title,
    description,
    outline: blocks.map((b, i) => `${i + 1}. ${kindFor(b.block_type).label}: ${summarize(b, 120) || '(empty)'}`),
  });

  // Blocks from pasted JSON join the page like any other edit: nothing
  // is stored until Save draft, and reloading the page brings back the
  // last saved version.
  function importBlocks(imported: Block[], meta: { title?: string; description?: string }, replace: boolean) {
    commit(withIds(imported));
    if (replace) {
      if (meta.title) setTitle(meta.title);
      if (meta.description) setDescription(meta.description);
    }
    setOpenId(null);
    setAddAt(null);
  }

  function applySharedPrompt(prompt: SharedPrompt, selectedIds: Set<string>) {
    setBlocks((previous) => setSharedPromptOnBlocks(previous, prompt, selectedIds) as Block[]);
    setActivePromptId(undefined);
  }

  const cannotSave = editingPrompt
    ? 'Apply or cancel the open shared prompt before saving.'
    : !title.trim()
      ? 'Give the lesson a name to save it.'
      : !validation.ok || blocksWithProblems.length > 0
        ? `Finish block ${blocksWithProblems.map((b) => blocks.indexOf(b) + 1).join(', ') || '(see above)'} to save.`
        : null;

  return (
    <div className={s.builder}>
      <section className={s.section}>
        <SectionHead icon={PencilIcon} palette="gold" title="About this lesson" />
        <label className={s.field}>
          <span className={s.fieldLabel}>Lesson name</span>
          <input
            className={`${s.input} ${s.inputTitle}`}
            type="text"
            value={title}
            placeholder="Solving systems by graphing"
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className={s.field}>
          <span className={s.fieldLabel}>
            What will students learn? <span className={s.optional}>optional</span>
          </span>
          <input
            className={s.input}
            type="text"
            value={description}
            placeholder="One or two lines students see before they open the lesson"
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
      </section>

      <section className={s.section}>
        <SectionHead
          icon={LayersIcon}
          palette="navy"
          title="Lesson blocks"
          count={blocks.length}
          sub="Students see slides in order unless you set a different path after an answer."
          action={
            blocks.length > 0 ? (
              <Button type="button" variant="secondary" size="sm" disabled={editingPrompt} onClick={() => setPreview((v) => !v)}>
                <EyeIcon size={15} /> {preview ? 'Back to editing' : 'Preview as a student'}
              </Button>
            ) : undefined
          }
        />

        {preview ? (
          <div className={s.preview}>
            <Slideshow blocks={blocks} questionLinkHref={null} showCompleteButton={false} />
          </div>
        ) : (
          <div className={s.blocks}>
            <SharedPromptEditor
              blocks={blocks}
              prompts={sharedPrompts}
              activeId={activePromptId}
              onOpen={setActivePromptId}
              onClose={() => setActivePromptId(undefined)}
              onApply={applySharedPrompt}
              visualOnly
            />
            {blocks.length === 0 && addAt === null && (
              <div className={s.empty}>
                <IconTile icon={LayersIcon} palette="navy" size="lg" />
                <strong>Start with your first block</strong>
                <span>A lesson is a stack of blocks: explanations, questions, videos and activities.</span>
              </div>
            )}

            {blocks.map((block, i) => (
              <div key={block.id}>
                {addAt === i ? (
                  <AddMenu hasFinish={hasFinish} onPick={addBlock} onClose={() => setAddAt(null)} />
                ) : (
                  i > 0 && (
                    <button type="button" className={s.inserter} onClick={() => setAddAt(i)} aria-label={`Add a block before block ${i + 1}`}>
                      <span><PlusIcon size={12} /> Add here</span>
                    </button>
                  )
                )}
                <BuilderBlock
                  block={block}
                  blocks={blocks}
                  index={i}
                  count={blocks.length}
                  open={openId === block.id}
                  problems={problemsById[block.id] ?? []}
                  assistContext={assistContext}
                  onToggle={() => setOpenId((cur) => (cur === block.id ? null : block.id))}
                  onChange={(content) => updateContent(block.id, content)}
                  onMove={(direction) => move(i, direction)}
                  onDuplicate={() => duplicate(i)}
                  onDelete={() => remove(i)}
                />
              </div>
            ))}

            {addAt === blocks.length ? (
              <AddMenu hasFinish={hasFinish} onPick={addBlock} onClose={() => setAddAt(null)} />
            ) : (
              <button type="button" className={s.addBlock} onClick={() => setAddAt(blocks.length)}>
                <span className={s.addBlockPlus}><PlusIcon size={20} /></span>
                Add a block
              </button>
            )}
            <ImportFromJson blocks={blocks} disabled={editingPrompt} onImport={importBlocks} />
          </div>
        )}
      </section>

      <CoverageSection
        revisionId={revision.id}
        topics={topics}
        techniques={techniques}
        techniqueCatalog={techniqueCatalog}
        actions={actions}
      />

      <form action={saveAction} onSubmit={() => setSent(current)} className={s.saveBar}>
        <input type="hidden" name="lesson_id" value={revision.id} />
        <input type="hidden" name="title" value={title} />
        <input type="hidden" name="description" value={description} />
        <input type="hidden" name="blocks" value={JSON.stringify(blocks)} />
        <Button type="submit" variant="primary" disabled={saving || !dirty || cannotSave !== null}>
          {saving ? 'Saving…' : 'Save draft'}
        </Button>
        <span className={s.saveStatus} aria-live="polite">
          {saveState?.ok === false && !saving ? (
            <span className={s.saveError}>{plainSaveError(saveState.error)}</span>
          ) : dirty || editingPrompt ? (
            cannotSave ?? 'You have unsaved changes.'
          ) : (
            'All changes saved.'
          )}
        </span>
      </form>

      <SubmitSection
        revisionId={revision.id}
        summary={revision.change_summary ?? ''}
        action={actions.submit}
        blocked={
          editingPrompt
            ? 'Apply or cancel the open shared prompt first.'
            : dirty
              ? 'Save your draft first.'
              : blocks.length === 0
                ? 'Add at least one block first.'
                : blocksWithProblems.length > 0
                  ? `Finish the ${blocksWithProblems.length === 1 ? 'block' : 'blocks'} marked “Needs attention” first.`
                  : null
        }
      />

      <DeleteDraft revisionId={revision.id} action={actions.deleteDraft} />
    </div>
  );
}

// Server messages name internal fields; the page says what to do instead.
function plainSaveError(error: string | undefined): string {
  if (!error) return 'The draft could not be saved. Try again.';
  if (error.startsWith('Validation failed')) return 'A block isn’t finished yet. Check the ones marked “Needs attention”.';
  if (error.includes('not editable')) return 'This draft can no longer be edited.';
  if (error.startsWith('Give the lesson') || error.startsWith('This draft has changed')
    || error.startsWith('Removal canceled') || error.startsWith('Reload this draft')) return error;
  return 'The draft could not be saved. Try again.';
}

function SectionHead({
  icon,
  palette,
  title,
  sub,
  count,
  action,
}: {
  icon: React.ComponentProps<typeof IconTile>['icon'];
  palette: React.ComponentProps<typeof IconTile>['palette'];
  title: string;
  sub?: string;
  count?: number;
  action?: React.ReactNode;
}) {
  return (
    <div className={s.sectionHead}>
      <div>
        <h2>
          <IconTile icon={icon} palette={palette} size="md" />
          {title}
          {count != null && count > 0 && <span className={s.count}>{count}</span>}
        </h2>
        {sub && <p>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

function AddMenu({
  hasFinish,
  onPick,
  onClose,
}: {
  hasFinish: boolean;
  onPick: (type: BlockType) => void;
  onClose: () => void;
}) {
  return (
    <div className={s.addMenu}>
      <div className={s.addMenuHead}>
        <strong>What do you want to add?</strong>
        <button type="button" className={s.linkBtn} onClick={onClose}>
          Cancel
        </button>
      </div>
      <div className={s.addGrid}>
        {ADDABLE_TYPES.map((type) => {
          const kind = BLOCK_KINDS[type];
          const used = type === 'lesson_complete' && hasFinish;
          return (
            <button
              key={type}
              type="button"
              className={`${s.addTile} ${s[`tint_${kind.palette}`] ?? ''}`}
              disabled={used}
              onClick={() => onPick(type)}
            >
              <IconTile icon={kind.icon} palette={kind.palette} size="md" />
              <span className={s.addTileText}>
                <strong>{kind.label}</strong>
                <span>{used ? 'This lesson already has one.' : kind.blurb}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Paste a lesson spec (the format in docs/lesson-json-authoring-guide.md,
// which is also what the admin import page and the AI generator use) and
// turn it into blocks on this page.
function ImportFromJson({
  blocks,
  disabled,
  onImport,
}: {
  blocks: Block[];
  disabled: boolean;
  onImport: (blocks: Block[], meta: { title?: string; description?: string }, replace: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [mode, setMode] = useState<ImportMode>(blocks.length === 0 ? 'replace' : 'append');
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const result = useMemo(() => (text.trim() ? importSpecIntoBlocks(text, blocks, mode) : null), [text, blocks, mode]);
  const replacing = mode === 'replace' && blocks.length > 0;

  function run() {
    if (!result?.ok) return;
    onImport(result.blocks as Block[], { title: result.title, description: result.description }, mode === 'replace');
    setDone(`Added ${result.added} ${result.added === 1 ? 'block' : 'blocks'}. Check them, then save the draft.`);
    setText('');
    setConfirming(false);
  }

  return (
    <details className={s.extraControls}>
      <summary>Import blocks from JSON</summary>
      <div className={s.extraFields}>
        <p className={s.hint}>
          Paste a lesson written in the Studyworks lesson JSON format. Nothing is saved until you choose Save draft,
          and reloading the page brings back your last saved version.
        </p>
        <label className={s.field}>
          <span className={s.fieldLabel}>Lesson JSON</span>
          <textarea
            className={`${s.input} ${s.jsonInput}`}
            rows={10}
            spellCheck={false}
            value={text}
            placeholder={'{ "title": "…", "blocks": [ … ] }'}
            onChange={(e) => { setText(e.target.value); setDone(null); setConfirming(false); }}
          />
        </label>
        <div className={s.field}>
          <span className={s.fieldLabel}>Where do the new blocks go?</span>
          <div className={s.segmented} role="radiogroup" aria-label="Where do the new blocks go?">
            {([['append', 'Add after my blocks'], ['replace', 'Replace all my blocks']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                className={`${s.segment} ${mode === value ? s.segmentOn : ''}`}
                onClick={() => { setMode(value); setConfirming(false); }}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === 'replace' && <span className={s.hint}>Replacing also uses the lesson name and summary from the JSON, if it has them.</span>}
        </div>
        <div aria-live="polite">
          {result && !result.ok && (
            <ul className={s.problems}>
              {result.errors.slice(0, 8).map((error) => <li key={error}>{error}</li>)}
              {result.errors.length > 8 && <li>And {result.errors.length - 8} more.</li>}
            </ul>
          )}
          {result?.ok && (
            <p className={s.note}>
              Ready: {result.added} {result.added === 1 ? 'block' : 'blocks'}.
              {result.warnings.length > 0 && ` ${result.warnings.length} ${result.warnings.length === 1 ? 'note' : 'notes'}: ${result.warnings.slice(0, 3).join(' ')}`}
            </p>
          )}
          {done && <p className={s.note}>{done}</p>}
        </div>
        {confirming ? (
          <div className={s.confirmRow} role="alert">
            <span>Replace all {blocks.length} blocks on this page with the imported ones?</span>
            <Button type="button" size="sm" variant="remove" onClick={run}>Replace blocks</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setConfirming(false)}>Keep mine</Button>
          </div>
        ) : (
          <div className={s.assistActions}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled || !result?.ok}
              onClick={() => (replacing ? setConfirming(true) : run())}
            >
              {mode === 'replace' ? 'Replace with these blocks' : 'Add these blocks'}
            </Button>
            {disabled && <span className={s.hint}>Apply or cancel the open shared prompt first.</span>}
          </div>
        )}
      </div>
    </details>
  );
}

const TECHNIQUE_GROUPS: Array<[string | null, string]> = [
  ['math', 'Math'],
  ['reading_writing', 'Reading & Writing'],
  [null, 'Both sections'],
];

// Skills and strategies save on their own (they are separate rows on
// the draft), so they are not part of the Save draft button.
function CoverageSection({
  revisionId,
  topics,
  techniques,
  techniqueCatalog,
  actions,
}: {
  revisionId: string;
  topics: TopicRow[];
  techniques: Technique[];
  techniqueCatalog: CatalogTechnique[];
  actions: LessonBuilderProps['actions'];
}) {
  const [addTopicState, addTopic, addingTopic] = useActionState(actions.addTopic as never, null) as [ActionState, (fd: FormData) => void, boolean];
  const [, removeTopic, removingTopic] = useActionState(actions.removeTopic as never, null) as [ActionState, (fd: FormData) => void, boolean];
  const [addTechState, addTechnique, addingTech] = useActionState(actions.addTechnique as never, null) as [ActionState, (fd: FormData) => void, boolean];
  const [, removeTechnique, removingTech] = useActionState(actions.removeTechnique as never, null) as [ActionState, (fd: FormData) => void, boolean];
  const [skillChoice, setSkillChoice] = useState('');
  const [techChoice, setTechChoice] = useState('');

  const chips = describeLessonTopicRows(topics);
  const menu = untaggedLessonTagOptions(topics);
  const offered = new Set([
    ...menu.sections.map((sec) => `section:${sec.value}`),
    ...menu.domains.flatMap((d) => d.skills.map((skill) => `skill:${d.name}|${skill.code}`)),
  ]);
  const choice = offered.has(skillChoice) ? skillChoice : '';
  const [grain, rest] = choice ? choice.split(/:(.*)/s) : ['', ''];
  const [domain, skill] = grain === 'skill' ? rest.split('|') : ['', ''];

  const linked = new Set(techniques.map((t) => t.technique_id));
  const addable = techniqueCatalog.filter((t) => !linked.has(t.id));
  const techValue = addable.some((t) => t.id === techChoice) ? techChoice : '';

  return (
    <section className={s.section}>
      <SectionHead
        icon={TargetIcon}
        palette="cyan"
        title="What it covers"
        sub="This is how the lesson shows up under the right skill for students and tutors."
      />

      <div className={s.coverRow}>
        <span className={s.fieldLabel}>Skills</span>
        <div className={s.chips}>
          {chips.length === 0 && <span className={s.hint}>No skills yet.</span>}
          {chips.map((chip) => (
            <form key={chip.id} action={removeTopic} className={s.chip}>
              <input type="hidden" name="lesson_id" value={revisionId} />
              <input type="hidden" name="topic_id" value={chip.id} />
              <span title={chip.title}>{chip.label}</span>
              <button type="submit" disabled={removingTopic} aria-label={`Remove ${chip.label}`}>×</button>
            </form>
          ))}
        </div>
        <form action={addTopic} className={s.addRow}>
          <input type="hidden" name="lesson_id" value={revisionId} />
          {grain === 'section' && <input type="hidden" name="section" value={rest} />}
          {grain === 'skill' && (
            <>
              <input type="hidden" name="domain_name" value={domain} />
              <input type="hidden" name="skill_code" value={skill} />
            </>
          )}
          <select className={s.select} value={choice} onChange={(e) => setSkillChoice(e.target.value)} aria-label="Add a skill">
            <option value="">Add a skill…</option>
            {menu.domains.map((d) => (
              <optgroup key={d.code} label={d.name}>
                {d.skills.map((sk) => (
                  <option key={sk.code} value={`skill:${d.name}|${sk.code}`}>{sk.name}</option>
                ))}
              </optgroup>
            ))}
            {menu.sections.length > 0 && (
              <optgroup label="A whole section">
                {menu.sections.map((sec) => (
                  <option key={sec.value} value={`section:${sec.value}`}>All of {sec.label}</option>
                ))}
              </optgroup>
            )}
          </select>
          <Button type="submit" variant="secondary" size="sm" disabled={addingTopic || !choice}>
            {addingTopic ? 'Adding…' : 'Add'}
          </Button>
          {addTopicState?.ok === false && !addingTopic && <span className={s.saveError}>That skill could not be added.</span>}
        </form>
      </div>

      <div className={s.coverRow}>
        <span className={s.fieldLabel}>Strategies it teaches <span className={s.optional}>optional</span></span>
        <div className={s.chips}>
          {techniques.length === 0 && <span className={s.hint}>None yet.</span>}
          {techniques.map((t) => (
            <form key={t.technique_id} action={removeTechnique} className={s.chip}>
              <input type="hidden" name="lesson_id" value={revisionId} />
              <input type="hidden" name="technique_id" value={t.technique_id} />
              <span>{t.name}</span>
              <button type="submit" disabled={removingTech} aria-label={`Remove ${t.name}`}>×</button>
            </form>
          ))}
        </div>
        {techniqueCatalog.length > 0 && (
          <form action={addTechnique} className={s.addRow}>
            <input type="hidden" name="lesson_id" value={revisionId} />
            <input type="hidden" name="technique_id" value={techValue} />
            <select className={s.select} value={techValue} onChange={(e) => setTechChoice(e.target.value)} aria-label="Add a strategy">
              <option value="">Add a strategy…</option>
              {TECHNIQUE_GROUPS.map(([section, label]) => {
                const items = addable.filter((t) => (t.section ?? null) === section);
                if (items.length === 0) return null;
                return (
                  <optgroup key={label} label={label}>
                    {items.map((t) => (
                      <option key={t.id} value={t.id} title={t.description}>{t.name}</option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
            <Button type="submit" variant="secondary" size="sm" disabled={addingTech || !techValue}>
              {addingTech ? 'Adding…' : 'Add'}
            </Button>
            {addTechState?.ok === false && !addingTech && <span className={s.saveError}>That strategy could not be added.</span>}
          </form>
        )}
      </div>
    </section>
  );
}

export function SubmitSection({
  revisionId,
  summary,
  action,
  blocked,
  advanced = false,
}: {
  advanced?: boolean;
  revisionId: string;
  summary: string;
  action: FormAction;
  blocked: string | null;
}) {
  const [state, formAction, pending] = useActionState(action as never, null) as [ActionState, (fd: FormData) => void, boolean];
  return (
    <section className={`${s.section} ${s.submit}`}>
      <SectionHead
        icon={ClipboardCheckIcon}
        palette="success"
        title="Send for review"
        sub={advanced
          ? 'Save metadata and blocks first. Submission locks the draft while an admin reviews it.'
          : 'An admin checks the lesson before students see it. You can’t edit it while it’s being reviewed.'}
      />
      <form action={formAction} className={s.submitForm}>
        <input type="hidden" name="revision_id" value={revisionId} />
        <label className={s.field}>
          <span className={s.fieldLabel}>Note for the reviewer</span>
          <textarea
            name="change_summary"
            className={s.input}
            rows={3}
            defaultValue={summary}
            placeholder="What did you make or change, and is there anything the reviewer should look at closely?"
            required
            minLength={10}
          />
        </label>
        <div className={s.submitRow}>
          <Button type="submit" disabled={pending || blocked !== null}>
            {pending ? 'Sending…' : 'Send for review'}
          </Button>
          {blocked && <span className={s.hint}>{blocked}</span>}
          {state?.ok === false && !pending && <span className={s.saveError}>{state.error}</span>}
        </div>
      </form>
    </section>
  );
}

function DeleteDraft({ revisionId, action }: { revisionId: string; action: FormAction }) {
  const [state, formAction, pending] = useActionState(action as never, null) as [ActionState, (fd: FormData) => void, boolean];
  const [confirming, setConfirming] = useState(false);
  return (
    <div className={s.deleteRow}>
      {confirming ? (
        <form action={formAction} className={s.confirmRow}>
          <input type="hidden" name="lesson_id" value={revisionId} />
          <input type="hidden" name="confirm" value="DELETE" />
          <span>Delete this draft for good? Published lessons are not affected.</span>
          <Button type="submit" size="sm" variant="remove" disabled={pending}>
            {pending ? 'Deleting…' : 'Delete draft'}
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => setConfirming(false)}>
            Keep it
          </Button>
          {state?.ok === false && !pending && <span className={s.saveError}>{state.error ?? 'The draft could not be deleted.'}</span>}
        </form>
      ) : (
        <button type="button" className={s.deleteLink} onClick={() => setConfirming(true)}>
          Delete this draft
        </button>
      )}
    </div>
  );
}

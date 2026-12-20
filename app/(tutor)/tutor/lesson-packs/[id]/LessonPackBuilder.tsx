// Client island for the lesson-pack builder. Two panes:
//
//   left  — the question library for the pack's test (SAT or ACT):
//           search, filters, paging, add one or add the whole page.
//   right — the pack: drag to reorder (or the arrow buttons / the
//           Arrange menu), remove with undo.
//
// Any row opens a full preview — passage, choices, correct answer and
// explanation — loaded on demand and cached for the session.
//
// How it stays quick:
//   - Every change is applied to the screen first and confirmed by the
//     server after; a failed write rolls back and says why.
//   - Writes run through one queue, in the order they were made, so a
//     fast add-then-drag can't reach the database out of order.
//   - Each write is a single request (adds and reorders go through
//     database functions), and none of them re-render the page.
//   - Search responses carry a sequence number; a slow, stale response
//     never overwrites a newer one. Text input is debounced.
//   - The library is never re-queried just because the pack changed:
//     rows already in the pack are marked on the client.

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  addQuestionsToPack,
  getQuestionPreview,
  removeQuestionsFromPack,
  renamePack,
  reorderPackQuestions,
  restoreQuestionsToPack,
  searchQuestions,
  setPackTestType,
} from '../actions';
import {
  EMPTY_FILTERS,
  LEVELS,
  LEVEL_NAME,
  MAX_QUESTIONS_PER_PACK,
  TEST_LABEL,
  hasActiveFilters,
  levelBucket,
  type LibraryFilters,
  type LibraryPage,
  type PackQuestion,
  type PackTaxonomy,
  type PackTestType,
} from '../pack-shared';
import {
  PackRow,
  PreviewPanel,
  RowBody,
  SelectedTagChips,
  TagPicker,
  type ConceptTag,
  type PreviewState,
} from './BuilderParts';
import s from './LessonPackBuilder.module.css';

type Notice = { text: string; undo?: () => void };
type ArrangeMode = 'easy' | 'hard' | 'topic';

const SEARCH_DEBOUNCE_MS = 250;

export function LessonPackBuilder({
  pack,
  initialQuestions,
  initialLibrary,
  initialTaxonomy,
  conceptTags,
  assignmentCount,
}: {
  pack: { id: string; name: string; description: string | null; testType: PackTestType };
  initialQuestions: PackQuestion[];
  initialLibrary: LibraryPage;
  initialTaxonomy: PackTaxonomy;
  conceptTags: ConceptTag[];
  assignmentCount: number;
}) {
  // ─── Pack details ────────────────────────────────────────
  const [name, setName] = useState(pack.name);
  const [description, setDescription] = useState(pack.description ?? '');
  const savedMeta = useRef({ name: pack.name, description: pack.description ?? '' });

  const [testType, setTestType] = useState<PackTestType>(pack.testType);
  const [taxonomy, setTaxonomy] = useState<PackTaxonomy>(initialTaxonomy);
  const [switchingTest, setSwitchingTest] = useState(false);

  // ─── Pack contents + library ─────────────────────────────
  const [packQuestions, setPackQuestions] = useState<PackQuestion[]>(initialQuestions);
  const [library, setLibrary] = useState<LibraryPage>(initialLibrary);
  const [filters, setFilters] = useState<LibraryFilters>(EMPTY_FILTERS);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [tagQuery, setTagQuery] = useState('');

  const [expanded, setExpanded] = useState<string | null>(null);
  const [previews, setPreviews] = useState<Record<string, PreviewState>>({});
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [savingCount, setSavingCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  // Latest pack contents for callbacks that run after an await.
  const packRef = useRef(packQuestions);
  useEffect(() => {
    packRef.current = packQuestions;
  }, [packQuestions]);

  const inPack = useMemo(() => new Set(packQuestions.map((q) => q.id)), [packQuestions]);
  const isFull = packQuestions.length >= MAX_QUESTIONS_PER_PACK;
  const canFilterByTags = testType === 'sat' && conceptTags.length > 0;

  // ─── Write queue ─────────────────────────────────────────
  // Writes are sent one at a time, in the order the tutor made them.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    setSavingCount((n) => n + 1);
    const run = queue.current.then(job, job);
    queue.current = run.catch(() => undefined);
    return run.finally(() => setSavingCount((n) => n - 1));
  }, []);

  const markPending = useCallback((ids: string[], on: boolean) => {
    setPendingIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  // A thrown server action (network drop, expired session) becomes
  // the same { ok: false } shape as a handled failure.
  async function safely<T>(call: () => Promise<T>): Promise<T | { ok: false; error: string }> {
    try {
      return await call();
    } catch {
      return { ok: false, error: 'Could not reach the server. Check your connection and try again.' };
    }
  }

  // ─── Search ──────────────────────────────────────────────
  const searchSeq = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runSearch = useCallback(
    async (nextFilters: LibraryFilters, page: number, forTest: PackTestType) => {
      const seq = ++searchSeq.current;
      setSearching(true);
      setSearchError(null);
      const res = await safely(() => searchQuestions({ testType: forTest, filters: nextFilters, page }));
      if (seq !== searchSeq.current) return; // a newer search is in flight
      setSearching(false);
      if (!res.ok) {
        setSearchError(res.error);
        return;
      }
      setLibrary(res.data);
    },
    [],
  );

  useEffect(() => () => {
    if (debounce.current) clearTimeout(debounce.current);
  }, []);

  function applyFilters(next: LibraryFilters, opts: { debounced?: boolean } = {}) {
    setFilters(next);
    if (debounce.current) clearTimeout(debounce.current);
    if (opts.debounced) {
      debounce.current = setTimeout(() => runSearch(next, 1, testType), SEARCH_DEBOUNCE_MS);
    } else {
      void runSearch(next, 1, testType);
    }
  }

  function updateFilter<K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K]) {
    const next = { ...filters, [key]: value };
    // A topic only makes sense inside its group.
    if (key === 'group' && next.topic) {
      const allowed = taxonomy.filter((t) => !next.group || t.group === next.group).flatMap((t) => t.topics);
      if (!allowed.includes(next.topic)) next.topic = '';
    }
    applyFilters(next, { debounced: key === 'q' });
  }

  function toggleLevel(level: number) {
    const has = filters.levels.includes(level);
    updateFilter('levels', has ? filters.levels.filter((x) => x !== level) : [...filters.levels, level].sort());
  }

  function toggleTag(tagId: string) {
    const has = filters.tagIds.includes(tagId);
    updateFilter('tagIds', has ? filters.tagIds.filter((x) => x !== tagId) : [...filters.tagIds, tagId]);
  }

  function clearFilters() {
    setTagQuery('');
    applyFilters(EMPTY_FILTERS);
  }

  const topicOptions = useMemo(() => {
    const src = filters.group ? taxonomy.filter((t) => t.group === filters.group) : taxonomy;
    return [...new Set(src.flatMap((t) => t.topics))].sort();
  }, [filters.group, taxonomy]);

  // ─── SAT ⇄ ACT ───────────────────────────────────────────
  async function switchTest(next: PackTestType) {
    if (next === testType || switchingTest || packQuestions.length > 0) return;
    setSwitchingTest(true);
    setError(null);
    const res = await enqueue(() => safely(() => setPackTestType(pack.id, next)));
    setSwitchingTest(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    searchSeq.current += 1; // drop any search still in flight for the old test
    setSearching(false);
    setTestType(next);
    setTaxonomy(res.data.taxonomy);
    setLibrary(res.data.library);
    setFilters(EMPTY_FILTERS);
    setTagPickerOpen(false);
    setExpanded(null);
  }

  // ─── Add ─────────────────────────────────────────────────
  async function addQuestions(rows: PackQuestion[]) {
    const room = MAX_QUESTIONS_PER_PACK - packRef.current.length;
    const fresh = rows.filter((q) => !inPack.has(q.id) && !pendingIds.has(q.id)).slice(0, Math.max(room, 0));
    if (fresh.length === 0) {
      if (room <= 0) setError(`A pack holds at most ${MAX_QUESTIONS_PER_PACK} questions.`);
      return;
    }
    const ids = fresh.map((q) => q.id);
    setError(null);
    setNotice(null);
    markPending(ids, true);
    setPackQuestions((cur) => [...cur, ...fresh.filter((q) => !cur.some((c) => c.id === q.id))]);

    const res = await enqueue(() => safely(() => addQuestionsToPack(pack.id, testType, ids)));
    markPending(ids, false);

    if (!res.ok) {
      setPackQuestions((cur) => cur.filter((q) => !ids.includes(q.id)));
      setError(res.error);
      return;
    }
    // The server skips anything it couldn't add (pack full, question
    // withdrawn since the list loaded); take those back off the screen.
    const added = new Set(res.data.addedIds);
    const skipped = ids.filter((id) => !added.has(id));
    if (skipped.length > 0) {
      setPackQuestions((cur) => cur.filter((q) => !skipped.includes(q.id)));
      setError(
        skipped.length === 1
          ? 'That question could not be added. It may no longer be available, or the pack is full.'
          : `${skipped.length} questions could not be added. They may no longer be available, or the pack is full.`,
      );
    } else if (fresh.length > 1) {
      setNotice({ text: `Added ${fresh.length} questions.` });
    }
  }

  // ─── Remove (with undo) ──────────────────────────────────
  async function removeQuestions(rows: PackQuestion[]) {
    const ids = rows.map((q) => q.id).filter((id) => !pendingIds.has(id));
    if (ids.length === 0) return;
    const before = packRef.current;
    const positions = new Map(before.map((q, i) => [q.id, i]));
    const removed = before.filter((q) => ids.includes(q.id));

    setError(null);
    markPending(ids, true);
    setPackQuestions((cur) => cur.filter((q) => !ids.includes(q.id)));
    if (expanded && ids.some((id) => expanded === `pack:${id}`)) setExpanded(null);

    const res = await enqueue(() => safely(() => removeQuestionsFromPack(pack.id, testType, ids)));
    markPending(ids, false);

    if (!res.ok) {
      setPackQuestions(before);
      setError(res.error);
      return;
    }
    setNotice({
      text: removed.length === 1 ? `Removed ${removed[0].code}.` : `Removed ${removed.length} questions.`,
      undo: () => void undoRemove(removed, positions),
    });
  }

  async function undoRemove(removed: PackQuestion[], positions: Map<string, number>) {
    setNotice(null);
    setError(null);
    // Put each question back where it was, relative to what is in
    // the pack now (it may have changed since the removal).
    const next = [...packRef.current.filter((q) => !removed.some((r) => r.id === q.id))];
    for (const q of [...removed].sort((a, b) => (positions.get(a.id) ?? 0) - (positions.get(b.id) ?? 0))) {
      next.splice(Math.min(positions.get(q.id) ?? next.length, next.length), 0, q);
    }
    const ids = removed.map((q) => q.id);
    markPending(ids, true);
    setPackQuestions(next);
    const res = await enqueue(() =>
      safely(() => restoreQuestionsToPack(pack.id, ids, next.map((q) => q.id))),
    );
    markPending(ids, false);
    if (!res.ok) setError(res.error);
  }

  // ─── Reorder ─────────────────────────────────────────────
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  async function saveOrder(next: PackQuestion[], previous: PackQuestion[]) {
    setError(null);
    setPackQuestions(next);
    const res = await enqueue(() => safely(() => reorderPackQuestions(pack.id, next.map((q) => q.id))));
    if (!res.ok) {
      setPackQuestions(previous);
      setError(res.error);
    }
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = packQuestions.findIndex((q) => q.id === active.id);
    const newIndex = packQuestions.findIndex((q) => q.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    void saveOrder(arrayMove(packQuestions, oldIndex, newIndex), packQuestions);
  }

  function moveBy(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= packQuestions.length) return;
    void saveOrder(arrayMove(packQuestions, index, target), packQuestions);
  }

  function arrange(mode: ArrangeMode) {
    const level = (q: PackQuestion) => q.level ?? (mode === 'hard' ? -1 : 99);
    const keyed = packQuestions.map((q, i) => ({ q, i }));
    keyed.sort((a, b) => {
      if (mode === 'topic') {
        const byTopic =
          (a.q.group ?? '').localeCompare(b.q.group ?? '') || (a.q.topic ?? '').localeCompare(b.q.topic ?? '');
        if (byTopic) return byTopic;
        return level(a.q) - level(b.q) || a.i - b.i;
      }
      const diff = mode === 'hard' ? level(b.q) - level(a.q) : level(a.q) - level(b.q);
      return diff || a.i - b.i;
    });
    const next = keyed.map((k) => k.q);
    if (next.every((q, i) => q.id === packQuestions[i].id)) return;
    void saveOrder(next, packQuestions);
  }

  // ─── Name / description ──────────────────────────────────
  async function saveMeta() {
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    if (trimmedName === savedMeta.current.name && trimmedDesc === savedMeta.current.description) return;
    if (!trimmedName) {
      setError('The pack needs a name.');
      setName(savedMeta.current.name);
      return;
    }
    setError(null);
    const res = await enqueue(() => safely(() => renamePack(pack.id, trimmedName, trimmedDesc || null)));
    if (!res.ok) {
      setError(res.error);
      return;
    }
    savedMeta.current = { name: trimmedName, description: trimmedDesc };
  }

  // ─── Preview ─────────────────────────────────────────────
  function togglePreview(key: string, questionId: string) {
    if (expanded === key) {
      setExpanded(null);
      return;
    }
    setExpanded(key);
    const cached = previews[questionId];
    if (cached && cached.status !== 'error') return;
    setPreviews((p) => ({ ...p, [questionId]: { status: 'loading' } }));
    void safely(() => getQuestionPreview(testType, questionId)).then((res) => {
      setPreviews((p) => ({
        ...p,
        [questionId]: res.ok ? { status: 'ready', data: res.data } : { status: 'error', error: res.error },
      }));
    });
  }

  // ─── Derived ─────────────────────────────────────────────
  const lastPage = Math.max(1, Math.ceil(library.total / library.pageSize));
  const addablePage = library.rows.filter((q) => !inPack.has(q.id));
  const unavailable = packQuestions.filter((q) => !q.available);
  const mix = useMemo(() => {
    const counts = { easy: 0, med: 0, hard: 0 };
    for (const q of packQuestions) {
      const bucket = levelBucket(testType, q.level);
      if (bucket) counts[bucket] += 1;
    }
    return counts;
  }, [packQuestions, testType]);
  const assignable = packQuestions.length - unavailable.length;
  const lockedTest = packQuestions.length > 0;

  return (
    <>
      <header className={s.header}>
        <div className={s.eyebrow}>Tutor · Lesson pack</div>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveMeta}
          maxLength={200}
          className={s.titleInput}
          aria-label="Pack name"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={saveMeta}
          maxLength={2000}
          rows={2}
          placeholder="Description (optional)…"
          className={s.descInput}
          aria-label="Pack description"
        />

        <div className={s.toolbar}>
          <div
            className={s.segmented}
            role="radiogroup"
            aria-label="Test"
            title={lockedTest ? 'A pack holds questions from one test. Remove its questions to switch.' : undefined}
          >
            {(['sat', 'act'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="radio"
                aria-checked={testType === t}
                disabled={switchingTest || (lockedTest && testType !== t)}
                onClick={() => switchTest(t)}
                className={testType === t ? s.segOn : undefined}
              >
                {TEST_LABEL[t]}
              </button>
            ))}
          </div>
          <span className={s.toolbarHint}>
            {lockedTest
              ? `${TEST_LABEL[testType]} pack. Remove its questions to switch tests.`
              : 'Choose the test this pack is for.'}
          </span>
          <span className={s.toolbarSpacer} />
          <span className={s.saveState} role="status" aria-live="polite">
            {savingCount > 0 ? 'Saving…' : 'All changes saved'}
          </span>
          {assignable > 0 ? (
            <Link href={`/tutor/assignments/new?pack=${pack.id}`} className={s.assignBtn}>
              Assign this pack
            </Link>
          ) : (
            <span className={`${s.assignBtn} ${s.assignBtnOff}`} aria-disabled="true">
              Assign this pack
            </span>
          )}
        </div>
        {assignmentCount > 0 && (
          <p className={s.assignedNote}>
            Assigned {assignmentCount} time{assignmentCount === 1 ? '' : 's'} so far. Changes here apply to
            future assignments only; students keep the questions they were given.
          </p>
        )}
        {error && (
          <div className={s.banner} data-tone="error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className={s.bannerBtn}>Dismiss</button>
          </div>
        )}
        {notice && (
          <div className={s.banner} role="status">
            <span>{notice.text}</span>
            {notice.undo && (
              <button type="button" onClick={notice.undo} className={s.bannerBtn}>Undo</button>
            )}
            <button type="button" onClick={() => setNotice(null)} className={s.bannerBtn}>Dismiss</button>
          </div>
        )}
      </header>

      <div className={s.panes}>
        {/* ─── Left pane: library ───────────────────────────── */}
        <section className={s.pane} aria-label="Question library">
          <div className={s.paneHead}>
            <h2 className={s.paneTitle}>{TEST_LABEL[testType]} question library</h2>
            <span className={s.paneCount} aria-live="polite">
              {searching ? 'Searching…' : `${library.total.toLocaleString('en-US')} match${library.total === 1 ? '' : 'es'}`}
            </span>
          </div>
          <div className={s.filterBar}>
            <input
              type="search"
              value={filters.q}
              onChange={(e) => updateFilter('q', e.target.value)}
              placeholder={testType === 'sat' ? 'Search by code (M-00512) or question text…' : 'Search by code (ACT-M-00001) or question text…'}
              className={s.searchInput}
              aria-label="Search questions"
            />
            <div className={s.filterRow}>
              <select
                value={filters.group}
                onChange={(e) => updateFilter('group', e.target.value)}
                className={s.select}
                aria-label={testType === 'sat' ? 'Domain' : 'Section'}
              >
                <option value="">{testType === 'sat' ? 'All domains' : 'All sections'}</option>
                {taxonomy.map((t) => (
                  <option key={t.group} value={t.group}>{t.label}</option>
                ))}
              </select>
              <select
                value={filters.topic}
                onChange={(e) => updateFilter('topic', e.target.value)}
                className={s.select}
                aria-label={testType === 'sat' ? 'Skill' : 'Category'}
              >
                <option value="">{testType === 'sat' ? 'All skills' : 'All categories'}</option>
                {topicOptions.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
              {testType === 'sat' && (
                <>
                  <select
                    value={filters.type}
                    onChange={(e) => updateFilter('type', e.target.value as LibraryFilters['type'])}
                    className={s.select}
                    aria-label="Question type"
                  >
                    <option value="">Any answer type</option>
                    <option value="mcq">Multiple choice</option>
                    <option value="spr">Student-produced response</option>
                  </select>
                  <select
                    value={filters.set}
                    onChange={(e) => updateFilter('set', e.target.value as LibraryFilters['set'])}
                    className={s.select}
                    aria-label="Question set"
                  >
                    <option value="main">Main question bank</option>
                    <option value="extra">Extra practice sets</option>
                    <option value="all">Main bank and extra sets</option>
                  </select>
                </>
              )}
            </div>
            <div className={s.filterRow}>
              <span className={s.filterLabel}>{testType === 'sat' ? 'Score band' : 'Difficulty'}</span>
              {LEVELS[testType].map((level) => {
                const active = filters.levels.includes(level);
                return (
                  <button
                    key={level}
                    type="button"
                    onClick={() => toggleLevel(level)}
                    className={`${s.bandChip} ${s[`bandChip_${levelBucket(testType, level)}`]} ${active ? s.bandChipOn : ''}`}
                    aria-pressed={active}
                    aria-label={`${LEVEL_NAME[testType]} ${level}`}
                  >
                    {level}
                  </button>
                );
              })}
              {canFilterByTags && (
                <button
                  type="button"
                  onClick={() => setTagPickerOpen((o) => !o)}
                  className={`${s.tagsBtn} ${filters.tagIds.length > 0 ? s.tagsBtnActive : ''}`}
                  aria-expanded={tagPickerOpen}
                >
                  Tags{filters.tagIds.length > 0 ? ` · ${filters.tagIds.length}` : ''}
                </button>
              )}
              <button type="button" onClick={clearFilters} className={s.clearBtn} disabled={!hasActiveFilters(filters)}>
                Clear filters
              </button>
            </div>
            {canFilterByTags && tagPickerOpen && (
              <TagPicker
                allTags={conceptTags}
                selectedIds={filters.tagIds}
                onToggle={toggleTag}
                query={tagQuery}
                onQueryChange={setTagQuery}
              />
            )}
            {canFilterByTags && filters.tagIds.length > 0 && !tagPickerOpen && (
              <SelectedTagChips allTags={conceptTags} selectedIds={filters.tagIds} onRemove={toggleTag} />
            )}
            {searchError && (
              <div className={s.statusError} role="alert">
                {searchError}{' '}
                <button type="button" className={s.linkBtn} onClick={() => runSearch(filters, library.page, testType)}>
                  Try again
                </button>
              </div>
            )}
          </div>

          <ul className={s.rowList} data-busy={searching || undefined}>
            {library.rows.length === 0 ? (
              <li className={s.emptyRow}>
                {searching ? 'Searching…' : hasActiveFilters(filters)
                  ? 'No questions match those filters.'
                  : `No ${TEST_LABEL[testType]} questions are available yet.`}
              </li>
            ) : (
              library.rows.map((q) => {
                const key = `lib:${q.id}`;
                const added = inPack.has(q.id);
                return (
                  <li key={q.id} className={s.row} data-added={added || undefined}>
                    <div className={s.rowMain}>
                      <RowBody
                        q={q}
                        testType={testType}
                        expanded={expanded === key}
                        onToggle={() => togglePreview(key, q.id)}
                      />
                      <div className={s.rowActions}>
                        {added ? (
                          <button
                            type="button"
                            onClick={() => removeQuestions([q])}
                            disabled={pendingIds.has(q.id)}
                            className={s.inPackBtn}
                            aria-label={`${q.code} is in the pack. Remove it`}
                            title="In this pack. Click to remove."
                          >
                            ✓ Added
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => addQuestions([q])}
                            disabled={isFull}
                            className={s.addBtn}
                            aria-label={`Add ${q.code} to pack`}
                          >
                            + Add
                          </button>
                        )}
                      </div>
                    </div>
                    {expanded === key && <PreviewPanel state={previews[q.id]} />}
                  </li>
                );
              })
            )}
          </ul>

          <div className={s.pagination}>
            <button
              type="button"
              disabled={addablePage.length === 0 || isFull}
              onClick={() => addQuestions(addablePage)}
              className={s.pagBtn}
            >
              {addablePage.length === 0 ? 'All on this page added' : `Add all ${addablePage.length} on this page`}
            </button>
            <span className={s.toolbarSpacer} />
            <button
              type="button"
              disabled={library.page <= 1 || searching}
              onClick={() => runSearch(filters, library.page - 1, testType)}
              className={s.pagBtn}
            >
              ← Prev
            </button>
            <span className={s.pagCurrent}>Page {library.page} of {lastPage}</span>
            <button
              type="button"
              disabled={library.page >= lastPage || searching}
              onClick={() => runSearch(filters, library.page + 1, testType)}
              className={s.pagBtn}
            >
              Next →
            </button>
          </div>
        </section>

        {/* ─── Right pane: pack contents ────────────────────── */}
        <section className={s.pane} aria-label="Pack contents">
          <div className={s.paneHead}>
            <h2 className={s.paneTitle}>In this pack</h2>
            <span className={s.paneCount}>
              {packQuestions.length} of {MAX_QUESTIONS_PER_PACK}
            </span>
          </div>
          {packQuestions.length > 0 && (
            <div className={s.packBar}>
              <span className={s.mix} aria-label="Difficulty mix">
                <span className={`${s.bandBadge} ${s.bandBadge_easy}`}>{mix.easy} easier</span>
                <span className={`${s.bandBadge} ${s.bandBadge_med}`}>{mix.med} medium</span>
                <span className={`${s.bandBadge} ${s.bandBadge_hard}`}>{mix.hard} harder</span>
              </span>
              <span className={s.toolbarSpacer} />
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) arrange(e.target.value as ArrangeMode);
                }}
                className={s.select}
                aria-label="Arrange questions"
                disabled={packQuestions.length < 2}
              >
                <option value="">Arrange…</option>
                <option value="easy">Easiest first</option>
                <option value="hard">Hardest first</option>
                <option value="topic">Group by topic</option>
              </select>
            </div>
          )}
          {unavailable.length > 0 && (
            <div className={s.banner} data-tone="warn">
              <span>
                {unavailable.length} question{unavailable.length === 1 ? ' is' : 's are'} no longer available
                and will be left out when you assign this pack.
              </span>
              <button type="button" onClick={() => removeQuestions(unavailable)} className={s.bannerBtn}>
                Remove {unavailable.length === 1 ? 'it' : 'them'}
              </button>
            </div>
          )}
          {packQuestions.length === 0 ? (
            <div className={s.emptyPack}>
              <div className={s.emptyPackTitle}>This pack is empty.</div>
              <div className={s.emptyPackBody}>
                Find questions in the library and press “+ Add”. Open any question to see its choices,
                answer and explanation first.
              </div>
            </div>
          ) : (
            <DndContext id="lesson-pack-order" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={packQuestions.map((q) => q.id)} strategy={verticalListSortingStrategy}>
                <ul className={s.rowList}>
                  {packQuestions.map((q, i) => {
                    const key = `pack:${q.id}`;
                    return (
                      <PackRow
                        key={q.id}
                        q={q}
                        index={i}
                        count={packQuestions.length}
                        testType={testType}
                        expanded={expanded === key}
                        onToggle={() => togglePreview(key, q.id)}
                        onRemove={() => removeQuestions([q])}
                        onMove={(delta) => moveBy(i, delta)}
                        busy={pendingIds.has(q.id)}
                        preview={previews[q.id]}
                      />
                    );
                  })}
                </ul>
              </SortableContext>
            </DndContext>
          )}
        </section>
      </div>
    </>
  );
}

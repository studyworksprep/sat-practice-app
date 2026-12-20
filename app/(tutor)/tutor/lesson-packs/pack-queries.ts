// Server-side reads for the lesson-pack builder: the library search,
// a pack's contents, the filter taxonomy and the full-question
// preview. Shared by the builder page (first paint) and the server
// actions (everything after), so both run the exact same queries.
//
// Every read forks once on the pack's test: SAT reads questions_v2,
// ACT reads act_questions. Both come back as the same PackQuestion
// shape (see pack-shared.ts).
//
// Kept cheap on purpose:
//   - list rows select only the stem (for a server-made snippet),
//     never options / rationale / passage; those load one question
//     at a time when the tutor opens a preview;
//   - filter options come from GROUP BY views, not from scanning
//     question rows;
//   - the library never receives a "not in (…200 ids)" exclusion
//     list; the client marks what is already in the pack.

import 'server-only';
import { actDisplayCode } from '@/lib/content/act-display-code';
import { searchActQuestions } from '@/lib/content/act-question-search';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { extractMcqCorrectId, formatSprCorrect } from '@/lib/practice/correct-answer';
import { actFormNamer, type ActFormNameRow } from '@/lib/practice/act-form-names';
import { ACT_SECTIONS, isActSection, sectionLabel } from '@/lib/practice/act-taxonomy';
import { intersectTaggedQuestionIds, normalizeTagIds } from '@/lib/practice/tag-question-ids';
import {
  LIBRARY_PAGE_SIZE,
  stemSnippet,
  type LibraryFilters,
  type LibraryPage,
  type PackQuestion,
  type PackTaxonomy,
  type PackTestType,
  type QuestionPreview,
} from './pack-shared';

type SB = TypedSupabaseClient;

const SAT_LIST_COLUMNS =
  'id, display_code, question_type, domain_name, skill_name, score_band, stem_html, stimulus_html, is_published, is_broken, deleted_at';
const ACT_LIST_COLUMNS =
  'id, display_code, external_id, question_type, section, category, subcategory, difficulty, source_test, source_ordinal, stem_html, stimulus_html, is_broken, deleted_at';

type SatListRow = {
  id: string;
  display_code: string | null;
  question_type: string;
  domain_name: string | null;
  skill_name: string | null;
  score_band: number | null;
  stem_html: string | null;
  stimulus_html: string | null;
  is_published: boolean;
  is_broken: boolean;
  deleted_at: string | null;
};

type ActListRow = {
  id: string;
  display_code: string | null;
  external_id: string | null;
  question_type: string;
  section: string;
  category: string | null;
  subcategory: string | null;
  difficulty: number | null;
  source_test: string | null;
  source_ordinal: number | null;
  stem_html: string | null;
  stimulus_html: string | null;
  is_broken: boolean;
  deleted_at: string | null;
};

function mapSat(r: SatListRow): PackQuestion {
  return {
    id: r.id,
    code: r.display_code ?? r.id.slice(0, 8),
    questionType: r.question_type,
    group: r.domain_name,
    topic: r.skill_name,
    subtopic: null,
    level: r.score_band,
    snippet: stemSnippet(r.stem_html),
    hasPassage: Boolean(r.stimulus_html && r.stimulus_html.trim()),
    available: r.is_published && !r.is_broken && r.deleted_at == null,
  };
}

function mapAct(r: ActListRow, nameForm: (sourceTest: string) => string): PackQuestion {
  const code = actDisplayCode(r);
  const source = r.source_test
    ? `${nameForm(r.source_test)} · Q${r.source_ordinal ?? '?'}`
    : null;
  return {
    id: r.id,
    code: code ?? source ?? r.id.slice(0, 8),
    source: code ? source : null,
    questionType: r.question_type,
    group: sectionLabel(r.section),
    topic: r.category,
    subtopic: r.subcategory,
    level: r.difficulty,
    snippet: stemSnippet(r.stem_html),
    hasPassage: Boolean(r.stimulus_html && r.stimulus_html.trim()),
    available: !r.is_broken && r.deleted_at == null,
  };
}

async function loadFormNamer(supabase: SB) {
  const { data } = await supabase.from('act_forms').select('source_test, display_name');
  return actFormNamer((data ?? []) as ActFormNameRow[]);
}

// ilike input is user-typed: escape the LIKE wildcards and the
// characters PostgREST's or() grammar treats as syntax.
function likeTerm(q: string): string {
  return q
    .replace(/[\\%_]/g, (c) => `\\${c}`)
    .replace(/[,()"]/g, ' ')
    .trim();
}

// "M-00512", "rw 1233", "00512": clearly a question code. Searching
// the code column alone skips an ilike over every stem in the bank.
const SAT_CODE_QUERY = /^([a-z]{1,3})?[-\s]?(\d{2,})$/i;

export type SearchResult =
  | { ok: true; page: LibraryPage }
  | { ok: false; error: string };

export async function searchLibrary(
  supabase: SB,
  testType: PackTestType,
  filters: LibraryFilters,
  pageNumber: number,
  opts: { canUseTags: boolean },
): Promise<SearchResult> {
  const page = Math.max(1, Math.floor(pageNumber || 1));
  const from = (page - 1) * LIBRARY_PAGE_SIZE;
  const to = from + LIBRARY_PAGE_SIZE - 1;
  const empty: SearchResult = {
    ok: true,
    page: { rows: [], total: 0, page, pageSize: LIBRARY_PAGE_SIZE },
  };

  if (testType === 'act') {
    // The dropdown carries the section code; anything else matches nothing.
    if (filters.group && !isActSection(filters.group)) return empty;

    let query = supabase
      .from('act_questions')
      .select(ACT_LIST_COLUMNS, { count: 'exact' })
      .eq('is_broken', false)
      .is('deleted_at', null);
    if (filters.group) query = query.eq('section', filters.group);
    if (filters.topic) query = query.eq('category', filters.topic);
    if (filters.levels.length > 0) query = query.in('difficulty', filters.levels);
    if (filters.type) query = query.eq('question_type', filters.type);
    query = searchActQuestions(query, filters.q ?? '');

    const [{ data, count, error }, nameForm] = await Promise.all([
      query
        .order('source_test', { ascending: true, nullsFirst: false })
        .order('section', { ascending: true })
        .order('source_ordinal', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true })
        .range(from, to),
      loadFormNamer(supabase),
    ]);
    if (error) return { ok: false, error: error.message };
    return {
      ok: true,
      page: {
        rows: ((data ?? []) as ActListRow[]).map((r) => mapAct(r, nameForm)),
        total: count ?? 0,
        page,
        pageSize: LIBRARY_PAGE_SIZE,
      },
    };
  }

  // Concept tags are SAT-keyed and staff-curated; resolve them to
  // ids first so an empty intersection skips the main query.
  let taggedIds: string[] | null = null;
  const tagIds = normalizeTagIds(filters.tagIds ?? []);
  if (tagIds.length > 0) {
    if (!opts.canUseTags) {
      return { ok: false, error: 'Concept-tag filtering is not available for your role.' };
    }
    const intersection = await intersectTaggedQuestionIds(supabase, tagIds);
    if (intersection == null) return { ok: false, error: 'Failed to resolve tag filter.' };
    if (intersection.size === 0) return empty;
    taggedIds = Array.from(intersection);
  }

  let query = supabase
    .from('questions_v2')
    .select(SAT_LIST_COLUMNS, { count: 'exact' })
    .eq('is_published', true)
    .eq('is_broken', false)
    .is('deleted_at', null);

  // Lesson drills belong to their lesson and are never offered here.
  // The main bank is the default; the opt-in import sets are a
  // deliberate choice (explicit by-id selection is how those sets
  // are meant to reach students — docs/database.md).
  if (filters.set === 'extra') query = query.eq('pool', 'opt_in');
  else if (filters.set === 'all') query = query.in('pool', ['standard', 'opt_in']);
  else query = query.eq('pool', 'standard');

  if (taggedIds) query = query.in('id', taggedIds);
  if (filters.group) query = query.eq('domain_name', filters.group);
  if (filters.topic) query = query.eq('skill_name', filters.topic);
  if (filters.levels.length > 0) query = query.in('score_band', filters.levels);
  if (filters.type) query = query.eq('question_type', filters.type);
  const term = likeTerm(filters.q ?? '');
  if (term) {
    const code = SAT_CODE_QUERY.exec(term);
    query = code
      ? query.ilike('display_code', code[1] ? `%${code[1]}%${code[2]}%` : `%${code[2]}%`)
      : query.or(`display_code.ilike.%${term}%,stem_html.ilike.%${term}%`);
  }

  const { data, count, error } = await query
    .order('display_code', { ascending: true, nullsFirst: false })
    .order('id', { ascending: true })
    .range(from, to);
  if (error) return { ok: false, error: error.message };
  return {
    ok: true,
    page: {
      rows: ((data ?? []) as SatListRow[]).map(mapSat),
      total: count ?? 0,
      page,
      pageSize: LIBRARY_PAGE_SIZE,
    },
  };
}

/** A pack's questions in order, including ones that are no longer
 *  available (flagged, not hidden — the tutor should see why a pack
 *  got shorter). */
export async function loadPackQuestions(
  supabase: SB,
  packId: string,
  testType: PackTestType,
): Promise<PackQuestion[]> {
  if (testType === 'act') {
    const [{ data }, nameForm] = await Promise.all([
      supabase
        .from('lesson_pack_act_questions')
        .select(`question_id, position, question:act_questions (${ACT_LIST_COLUMNS})`)
        .eq('pack_id', packId)
        .order('position', { ascending: true }),
      loadFormNamer(supabase),
    ]);
    return (data ?? [])
      .filter((r) => r.question)
      .map((r) => mapAct(r.question as unknown as ActListRow, nameForm));
  }
  const { data } = await supabase
    .from('lesson_pack_questions')
    .select(`question_id, position, question:questions_v2 (${SAT_LIST_COLUMNS})`)
    .eq('pack_id', packId)
    .order('position', { ascending: true });
  return (data ?? [])
    .filter((r) => r.question)
    .map((r) => mapSat(r.question as unknown as SatListRow));
}

/** Fetch specific questions as PackQuestion rows (used after a bulk
 *  add, to describe rows the client hasn't seen). Order follows `ids`. */
export async function loadQuestionsByIds(
  supabase: SB,
  testType: PackTestType,
  ids: string[],
): Promise<PackQuestion[]> {
  if (ids.length === 0) return [];
  let rows: PackQuestion[];
  if (testType === 'act') {
    const [{ data }, nameForm] = await Promise.all([
      supabase.from('act_questions').select(ACT_LIST_COLUMNS).in('id', ids),
      loadFormNamer(supabase),
    ]);
    rows = ((data ?? []) as ActListRow[]).map((r) => mapAct(r, nameForm));
  } else {
    const { data } = await supabase.from('questions_v2').select(SAT_LIST_COLUMNS).in('id', ids);
    rows = ((data ?? []) as SatListRow[]).map(mapSat);
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is PackQuestion => Boolean(r));
}

/** Filter-dropdown options, straight from the aggregate views
 *  (~30 rows SAT, ~40 ACT). */
export async function loadPackTaxonomy(supabase: SB, testType: PackTestType): Promise<PackTaxonomy> {
  const groups = new Map<string, { label: string; topics: Set<string> }>();
  if (testType === 'act') {
    const { data } = await supabase
      .from('act_practice_taxonomy')
      .select('section, category');
    for (const r of data ?? []) {
      if (!r.section) continue;
      const g = groups.get(r.section) ?? { label: sectionLabel(r.section), topics: new Set<string>() };
      if (r.category) g.topics.add(r.category);
      groups.set(r.section, g);
    }
    const order = (s: string) => {
      const i = (ACT_SECTIONS as readonly string[]).indexOf(s);
      return i < 0 ? ACT_SECTIONS.length : i;
    };
    return [...groups.entries()]
      .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
      .map(([group, g]) => ({ group, label: g.label, topics: [...g.topics].sort() }));
  }
  const { data } = await supabase
    .from('published_question_taxonomy')
    .select('domain_name, skill_name');
  for (const r of data ?? []) {
    if (!r.domain_name) continue;
    const g = groups.get(r.domain_name) ?? { label: r.domain_name, topics: new Set<string>() };
    if (r.skill_name) g.topics.add(r.skill_name);
    groups.set(r.domain_name, g);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([group, g]) => ({ group, label: g.label, topics: [...g.topics].sort() }));
}

/** The whole question — passage, stem, choices, answer, explanation —
 *  for the preview panel. One question per call, on demand. */
export async function loadQuestionPreview(
  supabase: SB,
  testType: PackTestType,
  questionId: string,
): Promise<QuestionPreview | null> {
  if (testType === 'act') {
    const [{ data: q }, { data: options }] = await Promise.all([
      supabase
        .from('act_questions')
        .select('id, section, question_type, stimulus_html, stem_html, rationale_html, source_ordinal')
        .eq('id', questionId)
        .maybeSingle(),
      supabase
        .from('act_answer_options')
        .select('id, label, content_html, is_correct')
        .eq('question_id', questionId)
        // By label, not ordinal: see lib/practice/load-act-question.ts.
        .order('label', { ascending: true }),
    ]);
    if (!q) return null;
    const opts = options ?? [];
    return {
      question: {
        questionId: q.id,
        questionType: q.question_type === 'spr' ? 'spr' : 'mcq',
        stimulusHtml: q.stimulus_html ?? undefined,
        stemHtml: q.stem_html,
        options: opts.map((o) => ({ id: o.id, label: o.label, content_html: o.content_html })),
        taxonomy: { domain_code: q.section },
        qrefOrdinal: q.source_ordinal,
      },
      result: {
        correctOptionId: opts.find((o) => o.is_correct)?.id ?? null,
        correctAnswerDisplay: null,
        rationaleHtml: q.rationale_html,
      },
      reviewHref: null,
    };
  }

  const { data: q } = await supabase
    .from('questions_v2')
    .select(
      'id, question_type, domain_code, stimulus_html, stem_html, options, correct_answer, rationale_html, stimulus_rendered, stem_rendered, options_rendered, rationale_rendered',
    )
    .eq('id', questionId)
    .maybeSingle();
  if (!q) return null;

  type Opt = { label?: string; id?: string; content_html?: string; content_html_rendered?: string; text?: string };
  const source = (Array.isArray(q.options_rendered)
    ? q.options_rendered
    : Array.isArray(q.options)
      ? q.options
      : []) as Opt[];
  const isSpr = q.question_type === 'spr';
  return {
    question: {
      questionId: q.id,
      questionType: isSpr ? 'spr' : 'mcq',
      stimulusHtml: q.stimulus_rendered ?? q.stimulus_html ?? undefined,
      stemHtml: q.stem_rendered ?? q.stem_html,
      options: source.map((opt, idx) => {
        const label = opt.label ?? opt.id ?? String.fromCharCode(65 + idx);
        return {
          id: label,
          label,
          content_html: opt.content_html_rendered ?? opt.content_html ?? opt.text ?? '',
        };
      }),
      taxonomy: { domain_code: q.domain_code },
      qrefOrdinal: null,
    },
    result: {
      correctOptionId: !isSpr ? extractMcqCorrectId(q.correct_answer) : null,
      correctAnswerDisplay: isSpr ? formatSprCorrect(q.correct_answer) : null,
      rationaleHtml: q.rationale_rendered ?? q.rationale_html,
    },
    reviewHref: `/tutor/review/${q.id}`,
  };
}

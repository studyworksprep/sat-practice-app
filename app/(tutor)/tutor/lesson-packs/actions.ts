// Server actions for the tutor's Lesson Packs feature.
//
// Auth: every action goes through requireRole (tutor roles only);
// writes also refuse read-only demo accounts. The supabase client is
// the caller's RLS-scoped one — lesson_packs RLS is owner-or-admin, so
// there is no service-role bypass anywhere here.
//
// Speed: each builder action is one database round trip where it
// can be. Adds and reorders go through the lesson_pack_add_questions /
// lesson_pack_set_order functions (migration 20261212150000) instead
// of a read followed by one UPDATE per question. Builder actions do
// not call revalidatePath: the builder keeps its own state, and a
// revalidation would re-render the whole page on every click. The
// list and builder pages are force-dynamic, so they read fresh data
// on the next visit anyway.

'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { assertWriter, requireRole, type AuthContext } from '@/lib/api/auth';
import { actionFail, actionOk, ApiError } from '@/lib/api/response';
import { rateLimit } from '@/lib/api/rateLimit';
import type { ActionResult, Fail } from '@/lib/types';
import {
  loadPackTaxonomy,
  loadQuestionPreview,
  loadQuestionsByIds,
  searchLibrary,
} from './pack-queries';
import {
  EMPTY_FILTERS,
  MAX_QUESTIONS_PER_PACK,
  isPackTestType,
  type LibraryFilters,
  type LibraryPage,
  type PackQuestion,
  type PackTaxonomy,
  type PackTestType,
  type QuestionPreview,
} from './pack-shared';

const TUTOR_ROLES = ['teacher', 'manager', 'admin'] as const;

// Concept tags are staff-curated and the rest of the app gates the
// surface to manager/admin (see lib/practice/question-search-actions).
const TAG_SEARCH_ROLES = new Set(['manager', 'admin']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function tutor(opts: { write: boolean }): Promise<AuthContext | Fail> {
  try {
    const ctx = await requireRole(TUTOR_ROLES);
    if (opts.write) assertWriter(ctx);
    return ctx;
  } catch (err) {
    if (err instanceof ApiError) {
      return err.status === 403 && !opts.write
        ? actionFail('Only tutors can use lesson packs.')
        : err.toActionResult();
    }
    return actionFail('Unexpected error loading user');
  }
}

function cleanIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id === 'string' && UUID.test(id)) seen.add(id);
  }
  return [...seen];
}

const junctionFor = (testType: PackTestType) =>
  testType === 'act' ? 'lesson_pack_act_questions' : 'lesson_pack_questions';

// ─── createPack ─────────────────────────────────────────────
// "New pack" form on the list page. Redirects into the builder.
export async function createPack(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult | null> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const rl = await rateLimit(`lesson-pack-create:${ctx.user.id}`, {
    limit: 20,
    windowMs: 60_000,
  });
  if (!rl.ok) return actionFail('Too many packs created in a short time.');

  const name = String(formData.get('name') || '').trim();
  const description = String(formData.get('description') || '').trim() || null;
  const rawType = String(formData.get('test_type') || 'sat');
  const testType: PackTestType = isPackTestType(rawType) ? rawType : 'sat';
  if (!name) return actionFail('Give the pack a name.');
  if (name.length > 200) return actionFail('Name is too long (max 200 chars).');
  if (description && description.length > 2000) {
    return actionFail('Description is too long (max 2000 chars).');
  }

  const { data, error } = await ctx.supabase
    .from('lesson_packs')
    .insert({ teacher_id: ctx.user.id, name, description, test_type: testType })
    .select('id')
    .single();

  if (error || !data) {
    return actionFail(`Failed to create pack: ${error?.message ?? 'unknown'}`);
  }

  revalidatePath('/tutor/lesson-packs');
  redirect(`/tutor/lesson-packs/${data.id}`);
}

// ─── renamePack ─────────────────────────────────────────────
// Name + description from the builder header.
export async function renamePack(
  packId: string,
  name: string,
  description: string | null,
): Promise<ActionResult> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const trimmedName = name.trim();
  if (!trimmedName) return actionFail('Name cannot be empty.');
  if (trimmedName.length > 200) return actionFail('Name is too long (max 200 chars).');

  const desc = description?.trim() || null;
  if (desc && desc.length > 2000) return actionFail('Description is too long (max 2000 chars).');

  const { error } = await ctx.supabase
    .from('lesson_packs')
    .update({ name: trimmedName, description: desc })
    .eq('id', packId);

  if (error) return actionFail(`Failed to rename: ${error.message}`);
  return actionOk();
}

// ─── deletePack ─────────────────────────────────────────────
// Hard delete; both junction tables cascade. Assignments already
// made from the pack keep their own question snapshot.
export async function deletePack(packId: string): Promise<ActionResult> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const { error } = await ctx.supabase.from('lesson_packs').delete().eq('id', packId);
  if (error) return actionFail(`Failed to delete: ${error.message}`);

  revalidatePath('/tutor/lesson-packs');
  return actionOk();
}

// ─── duplicatePack ──────────────────────────────────────────
// Copies a pack (name + " (copy)", description, test, questions in
// order) into a new pack owned by the caller.
export async function duplicatePack(
  packId: string,
): Promise<ActionResult<{ data: { id: string } }>> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const rl = await rateLimit(`lesson-pack-create:${ctx.user.id}`, {
    limit: 20,
    windowMs: 60_000,
  });
  if (!rl.ok) return actionFail('Too many packs created in a short time.');

  const { data: source } = await ctx.supabase
    .from('lesson_packs')
    .select('id, name, description, test_type')
    .eq('id', packId)
    .maybeSingle();
  if (!source) return actionFail('Lesson pack not found.');
  const testType: PackTestType = isPackTestType(source.test_type) ? source.test_type : 'sat';

  const { data: items, error: itemsErr } = await ctx.supabase
    .from(junctionFor(testType))
    .select('question_id')
    .eq('pack_id', packId)
    .order('position', { ascending: true });
  if (itemsErr) return actionFail(`Failed to read pack: ${itemsErr.message}`);

  const { data: created, error: createErr } = await ctx.supabase
    .from('lesson_packs')
    .insert({
      teacher_id: ctx.user.id,
      name: `${source.name} (copy)`.slice(0, 200),
      description: source.description,
      test_type: testType,
    })
    .select('id')
    .single();
  if (createErr || !created) {
    return actionFail(`Failed to copy pack: ${createErr?.message ?? 'unknown'}`);
  }

  const ids = (items ?? []).map((r) => r.question_id);
  if (ids.length > 0) {
    const { error: addErr } = await ctx.supabase.rpc('lesson_pack_add_questions', {
      p_pack_id: created.id,
      p_question_ids: ids,
    });
    if (addErr) {
      // Don't leave a half-copied pack behind.
      await ctx.supabase.from('lesson_packs').delete().eq('id', created.id);
      return actionFail(`Failed to copy questions: ${addErr.message}`);
    }
  }

  revalidatePath('/tutor/lesson-packs');
  return actionOk({ id: created.id });
}

// ─── setPackTestType ────────────────────────────────────────
// SAT ⇄ ACT. Only an empty pack can switch (the database enforces
// it); returns the other test's filter options and first library
// page so the builder swaps in one round trip.
export async function setPackTestType(
  packId: string,
  testType: PackTestType,
): Promise<ActionResult<{ data: { taxonomy: PackTaxonomy; library: LibraryPage } }>> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;
  if (!isPackTestType(testType)) return actionFail('Choose SAT or ACT.');

  const { data: updated, error } = await ctx.supabase
    .from('lesson_packs')
    .update({ test_type: testType })
    .eq('id', packId)
    .select('id')
    .maybeSingle();
  if (error) {
    return actionFail(
      error.code === '23514'
        ? 'Remove the questions from this pack before switching it between SAT and ACT.'
        : `Failed to switch: ${error.message}`,
    );
  }
  if (!updated) return actionFail('Lesson pack not found.');

  const [taxonomy, library] = await Promise.all([
    loadPackTaxonomy(ctx.supabase, testType),
    searchLibrary(ctx.supabase, testType, EMPTY_FILTERS, 1, { canUseTags: false }),
  ]);
  if (!library.ok) return actionFail(`Search failed: ${library.error}`);
  return actionOk({ taxonomy, library: library.page });
}

// ─── addQuestionsToPack ─────────────────────────────────────
// Appends one or many questions in a single database call. Returns
// the ids actually added (already-present, unavailable and over-cap
// ids are skipped) plus rows for them, so a bulk add can show
// questions the client never listed.
export async function addQuestionsToPack(
  packId: string,
  testType: PackTestType,
  questionIds: string[],
  opts: { includeRows?: boolean } = {},
): Promise<ActionResult<{ data: { addedIds: string[]; rows: PackQuestion[] } }>> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const ids = cleanIds(questionIds).slice(0, MAX_QUESTIONS_PER_PACK);
  if (ids.length === 0) return actionOk({ addedIds: [], rows: [] });

  const { data, error } = await ctx.supabase.rpc('lesson_pack_add_questions', {
    p_pack_id: packId,
    p_question_ids: ids,
  });
  if (error) return actionFail(`Failed to add: ${error.message}`);

  const addedIds = (data ?? []) as string[];
  const rows = opts.includeRows && isPackTestType(testType)
    ? await loadQuestionsByIds(ctx.supabase, testType, addedIds)
    : [];
  return actionOk({ addedIds, rows });
}

// ─── removeQuestionsFromPack ────────────────────────────────
// One DELETE. Positions are left with gaps: order is all that
// matters, and the next reorder rewrites them contiguously.
export async function removeQuestionsFromPack(
  packId: string,
  testType: PackTestType,
  questionIds: string[],
): Promise<ActionResult> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;
  if (!isPackTestType(testType)) return actionFail('Unknown test.');

  const ids = cleanIds(questionIds);
  if (ids.length === 0) return actionOk();

  const { error } = await ctx.supabase
    .from(junctionFor(testType))
    .delete()
    .eq('pack_id', packId)
    .in('question_id', ids);
  if (error) return actionFail(`Failed to remove: ${error.message}`);
  return actionOk();
}

// ─── reorderPackQuestions ───────────────────────────────────
// The full new order, written in one statement. The database
// rejects a list that doesn't match the pack's current contents
// (another tab changed it).
export async function reorderPackQuestions(
  packId: string,
  orderedQuestionIds: string[],
): Promise<ActionResult> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const ids = cleanIds(orderedQuestionIds);
  if (ids.length !== orderedQuestionIds.length) return actionFail('Invalid question list.');

  const { error } = await ctx.supabase.rpc('lesson_pack_set_order', {
    p_pack_id: packId,
    p_question_ids: ids,
  });
  if (error) {
    return actionFail(
      error.message.includes('pack_changed')
        ? 'This pack was changed in another tab. Reload and try again.'
        : `Failed to save the new order: ${error.message}`,
    );
  }
  return actionOk();
}

// ─── restoreQuestionsToPack ─────────────────────────────────
// Undo for a removal: put the questions back, then restore the order
// the tutor had before removing them.
export async function restoreQuestionsToPack(
  packId: string,
  questionIds: string[],
  orderedQuestionIds: string[],
): Promise<ActionResult> {
  const ctx = await tutor({ write: true });
  if ('ok' in ctx) return ctx;

  const { error: addErr } = await ctx.supabase.rpc('lesson_pack_add_questions', {
    p_pack_id: packId,
    p_question_ids: cleanIds(questionIds),
  });
  if (addErr) return actionFail(`Failed to restore: ${addErr.message}`);

  const { error: orderErr } = await ctx.supabase.rpc('lesson_pack_set_order', {
    p_pack_id: packId,
    p_question_ids: cleanIds(orderedQuestionIds),
  });
  // The questions are back either way; a failed reorder only means
  // they sit at the end, which the builder reflects after a reload.
  if (orderErr) return actionFail('Restored, but the original order could not be reapplied. Reload to see the current order.');
  return actionOk();
}

// ─── searchQuestions ────────────────────────────────────────
// Library pane: one page of matches plus the total.
export async function searchQuestions(input: {
  testType: PackTestType;
  filters: LibraryFilters;
  page?: number;
}): Promise<ActionResult<{ data: LibraryPage }>> {
  const ctx = await tutor({ write: false });
  if ('ok' in ctx) return ctx;
  if (!isPackTestType(input.testType)) return actionFail('Unknown test.');

  const f = input.filters ?? EMPTY_FILTERS;
  const filters: LibraryFilters = {
    q: String(f.q ?? '').slice(0, 200),
    group: String(f.group ?? ''),
    topic: String(f.topic ?? ''),
    levels: (Array.isArray(f.levels) ? f.levels : [])
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 7),
    type: f.type === 'mcq' || f.type === 'spr' ? f.type : '',
    tagIds: Array.isArray(f.tagIds) ? f.tagIds.map(String) : [],
    set: f.set === 'extra' || f.set === 'all' ? f.set : 'main',
  };

  const res = await searchLibrary(ctx.supabase, input.testType, filters, input.page ?? 1, {
    canUseTags: TAG_SEARCH_ROLES.has(ctx.profile.role),
  });
  if (!res.ok) return actionFail(`Search failed: ${res.error}`);
  return actionOk(res.page);
}

// ─── getQuestionPreview ─────────────────────────────────────
// The full question (passage, choices, answer, explanation) for the
// preview panel. Loaded per question, only when opened.
export async function getQuestionPreview(
  testType: PackTestType,
  questionId: string,
): Promise<ActionResult<{ data: QuestionPreview }>> {
  const ctx = await tutor({ write: false });
  if ('ok' in ctx) return ctx;
  if (!isPackTestType(testType) || !UUID.test(questionId)) return actionFail('Question not found.');

  const preview = await loadQuestionPreview(ctx.supabase, testType, questionId);
  if (!preview) return actionFail('Question not found.');
  return actionOk(preview);
}

import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { PAGE_SIZE, type AssignmentSummary, type SectionOptions } from './helpers.ts';

type Section = 'active' | 'reviewed' | 'archived';
type AssignmentPage = {
  view: { items: AssignmentSummary[]; page: number; totalPages: number; totalCount: number };
  counts: Record<Section, number>;
  totalAssignments: number;
  totalCompletions: number;
  overdueCount: number;
};

// Match isPastDueDate: a date is past due 24 hours after local midnight.
// Send the cutoff as a date so Postgres doesn't reinterpret it in its zone.
function lateThrough(nowMs: number) {
  const cutoff = new Date(nowMs - 86_400_000);
  return new Date(cutoff.getTime() - cutoff.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export async function loadAssignmentPage(
  supabase: TypedSupabaseClient, teacherId: string,
  { section, q, sort, page, nowMs }: SectionOptions & { section: Section; nowMs: number },
): Promise<AssignmentPage> {
  const { data, error } = await supabase.rpc('tutor_assignment_page', {
    p_teacher_id: teacherId,
    p_section: section,
    p_search: q?.trim() ?? '',
    p_sort: sort || 'newest',
    p_page: Math.max(1, Math.min(2_147_483_647, Math.trunc(page ?? 1) || 1)),
    p_as_of: lateThrough(nowMs),
  });
  if (error) throw error;
  if (!isPage(data)) throw new Error('Invalid assignment page returned by the database.');
  return data;
}

// The generated type for a JSONB result is Json. Check the contract before
// using these IDs and counts to plan any detail requests.
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function nullableText(value: unknown) {
  return value === null || typeof value === 'string';
}

function isSummary(value: unknown): value is AssignmentSummary {
  if (!record(value) || !count(value.studentCount)) return false;
  const single = value.single;
  return typeof value.id === 'string' && typeof value.created_at === 'string'
    && nullableText(value.archived_at) && nullableText(value.due_date) && nullableText(value.title)
    && typeof value.assignment_type === 'string' && typeof value.test_type === 'string'
    && Array.isArray(value.studentNames) && value.studentNames.length === value.studentCount
    && value.studentNames.every(name => typeof name === 'string')
    && count(value.completedCount) && count(value.reviewedCount)
    && typeof value.reviewedUnfinished === 'boolean' && typeof value.overdue === 'boolean'
    && (value.studentCount === 1
      ? record(single) && typeof single.studentId === 'string' && typeof single.studentName === 'string'
        && typeof single.assignedAt === 'string' && nullableText(single.completedAt)
      : single === null);
}

function isPage(value: unknown): value is AssignmentPage {
  if (!record(value) || !record(value.view) || !record(value.counts)) return false;
  const { view, counts } = value;
  return count(view.totalCount) && count(view.totalPages) && count(view.page)
    && view.page >= 1 && view.page <= view.totalPages
    && Array.isArray(view.items) && view.items.length <= PAGE_SIZE && view.items.every(isSummary)
    && count(counts.active) && count(counts.reviewed) && count(counts.archived)
    && count(value.totalAssignments) && count(value.totalCompletions) && count(value.overdueCount);
}

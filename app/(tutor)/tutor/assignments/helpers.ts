import type { Tables } from '@/lib/types/database';

export type SectionOptions = { q?: string; sort?: string; page?: number };

export type AssignmentSummary = Pick<Tables<'assignments_v2'>,
  'id' | 'title' | 'created_at' | 'archived_at' | 'due_date' | 'assignment_type' | 'test_type'> & {
  studentNames: string[];
  studentCount: number;
  completedCount: number;
  reviewedCount: number;
  /** Some student's copy is marked reviewed but was never finished. */
  reviewedUnfinished: boolean;
  overdue: boolean;
  single: { studentId: string; studentName: string; assignedAt: string; completedAt: string | null } | null;
};

export const PAGE_SIZE = 12;

export function filterAndSort(rows: AssignmentSummary[], { q, sort }: SectionOptions) {
  const needle = (q ?? '').trim().toLowerCase();
  let filtered = rows;
  if (needle) {
    filtered = rows.filter((r) => matchesSearch(r, needle));
  }
  return [...filtered].sort(comparatorFor(sort ?? 'newest'));
}

export function paginate<T>(rows: T[], page?: number) {
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const start = (safePage - 1) * PAGE_SIZE;
  return {
    items: rows.slice(start, start + PAGE_SIZE),
    page: safePage,
    totalPages,
    totalCount: total,
  };
}

// Match the needle against the displayable name of any student on
// the assignment. Searching titles + descriptions used to be in
// scope here, but the student name is what tutors actually use the
// box for — so it's now the only field considered.
function matchesSearch(row: AssignmentSummary, needle: string) {
  const names = Array.isArray(row.studentNames) ? row.studentNames : [];
  for (const n of names) {
    if (typeof n === 'string' && n.toLowerCase().includes(needle)) return true;
  }
  return false;
}

function comparatorFor(sort: string): (a: AssignmentSummary, b: AssignmentSummary) => number {
  switch (sort) {
    case 'oldest':
      return (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);
    case 'due-soonest':
      return (a, b) => dueRank(a, true) - dueRank(b, true);
    case 'due-latest':
      return (a, b) => dueRank(b, false) - dueRank(a, false);
    case 'least-progress':
      return (a, b) => progressPct(a) - progressPct(b);
    case 'most-progress':
      return (a, b) => progressPct(b) - progressPct(a);
    case 'title':
      return (a, b) => (a.title ?? '').localeCompare(b.title ?? '');
    case 'newest':
    default:
      return (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at);
  }
}

function dueRank(row: AssignmentSummary, ascending: boolean) {
  // Null due dates sort to the end regardless of direction so
  // they don't dominate the head of the list.
  if (!row.due_date) return ascending ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  return Date.parse(row.due_date);
}

function progressPct(row: AssignmentSummary) {
  if (!row.studentCount) return 0;
  return row.completedCount / row.studentCount;
}

/** Archive/restore changes the shared assignment, not one recipient's copy. */
export function assignmentArchiveCopy(studentCount: number, archived: boolean) {
  const group = studentCount > 1;
  const action = archived ? 'Restore' : 'Archive';
  return {
    accessibleLabel: group ? `${action} assignment for all ${studentCount} students` : `${action} assignment`,
    notice: group
      ? `${archived ? 'Restoring shows' : 'Archiving hides'} this assignment for all ${studentCount} assigned students.`
      : null,
  };
}

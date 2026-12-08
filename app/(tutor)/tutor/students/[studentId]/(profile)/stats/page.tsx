// Tutor → student → Statistics. Thin wrapper around the shared
// StudentStatsView server component, which does the data load and
// renders every view. The numbers match the student-facing
// /performance page (minus the Drill links, and SAT + ACT shown
// together) — see lib/practice/StudentStatsView.tsx. `embedded` drops
// the view's own page header: the student shell above already names
// the student.

import { StudentStatsView } from '@/lib/practice/StudentStatsView';
import { parseSkillSort, parseStatsRange, parseStatsTab } from '@/lib/practice/stats-view';
import { requireStudentPage } from '../../_load/student';
import { profileHref } from '@/lib/tutor/student-page-paths';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    range?: string | string[];
    sort?: string | string[];
  }>;
}

export default async function StudentStatsPage({ params, searchParams }: PageProps) {
  const { studentId } = await params;
  const { tab, range, sort } = await searchParams;
  const { student } = await requireStudentPage(studentId);

  return (
    <StudentStatsView
      userId={student.id}
      basePath={profileHref(student.id, 'stats')}
      tab={parseStatsTab(tab)}
      range={parseStatsRange(range)}
      sort={parseSkillSort(sort)}
      // The tutor sees SAT and ACT together and gets no Drill links.
      focus="both"
      embedded
    />
  );
}

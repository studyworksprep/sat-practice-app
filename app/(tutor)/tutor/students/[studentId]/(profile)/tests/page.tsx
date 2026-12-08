// Tutor → student → Tests & scores: score summary, practice tests,
// official scores and registrations, ACT history. `?scale=act` redraws
// the SAT vs ACT card on the ACT scale. A single test's report lives
// outside the tabs, at ../../tests/[attemptId]/results.

import { requireStudentPage } from '../../_load/student';
import { loadTestsTab } from '../../_load/tabs';
import { TestsTab } from '../../_tabs/TestsTab';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ scale?: string | string[] }>;
}

export default async function StudentTestsPage({ params, searchParams }: PageProps) {
  const { studentId } = await params;
  const sp = (await searchParams) ?? {};
  const { supabase, student } = await requireStudentPage(studentId);
  const d = await loadTestsTab(supabase, student);
  return <TestsTab d={d} scale={sp.scale === 'act' ? 'act' : 'sat'} />;
}

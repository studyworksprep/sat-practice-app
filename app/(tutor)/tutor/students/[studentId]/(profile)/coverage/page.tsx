// Tutor → student → Coverage: what the student has worked on so far,
// unit by unit, with mastery and the 4-week trend.

import { requireStudentPage } from '../../_load/student';
import { loadCoverageTab } from '../../_load/tabs';
import { CoverageTab } from '../../_tabs/CoverageTab';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
}

export default async function StudentCoveragePage({ params }: PageProps) {
  const { studentId } = await params;
  const { supabase, student } = await requireStudentPage(studentId);
  return <CoverageTab d={await loadCoverageTab(supabase, student.id)} />;
}

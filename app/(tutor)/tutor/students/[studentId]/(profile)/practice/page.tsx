// Tutor → student → Practice: the student's recent self-guided sets
// and drills.

import { requireStudentPage } from '../../_load/student';
import { loadPracticeSessions } from '../../_load/tabs';
import { PracticeTab } from '../../_tabs/WorkTabs';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
}

export default async function StudentPracticePage({ params }: PageProps) {
  const { studentId } = await params;
  const { supabase, student } = await requireStudentPage(studentId);
  const sessions = await loadPracticeSessions(supabase, student.id);
  return <PracticeTab studentId={student.id} sessions={sessions} />;
}

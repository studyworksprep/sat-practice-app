// Tutor → student → Assignments: finished work to go over, open work,
// then everything already reviewed.

import { loadStudentAssignments } from '../../_load/assignments';
import { requireStudentPage } from '../../_load/student';
import { AssignmentsTab } from '../../_tabs/WorkTabs';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
}

export default async function StudentAssignmentsPage({ params }: PageProps) {
  const { studentId } = await params;
  const { user, supabase, student } = await requireStudentPage(studentId);
  const work = await loadStudentAssignments(supabase, student.id);
  return <AssignmentsTab studentId={student.id} viewerId={user.id} work={work} />;
}

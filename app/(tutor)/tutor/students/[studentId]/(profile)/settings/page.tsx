// Tutor → student → Settings: goal and start date, the step-back
// switch and the standing extended-time accommodation. Reached from the
// header's Settings button rather than the tab bar: these are set once.

import { requireStudentPage } from '../../_load/student';
import { loadSettingsTab } from '../../_load/tabs';
import { SettingsTab } from '../../_tabs/SettingsTab';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
}

export default async function StudentSettingsPage({ params }: PageProps) {
  const { studentId } = await params;
  const { supabase, student } = await requireStudentPage(studentId);
  return <SettingsTab student={student} settings={await loadSettingsTab(supabase, student)} />;
}

// Tutor → student → Overview, the tab a student opens on: the five
// tiles, assignments (work to review, then open work), the score trend,
// skills at a glance and Foundations. Shell: ./layout.tsx.
// Data: ../_load/overview.ts (RLS-scoped; a student the caller can't
// see 404s).

import { redirect } from 'next/navigation';
import { loadOverview } from '../_load/overview';
import { requireStudentPage } from '../_load/student';
import { legacyTabHref } from '@/lib/tutor/student-page-paths';
import { OverviewTab } from '../_tabs/OverviewTab';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<{ tab?: string | string[]; scale?: string | string[] }>;
}

export default async function StudentOverviewPage({ params, searchParams }: PageProps) {
  const { studentId } = await params;
  // The tabs used to be `?tab=` views of this page; old links still land.
  const sp = (await searchParams) ?? {};
  const legacy = legacyTabHref(
    studentId,
    typeof sp.tab === 'string' ? sp.tab : undefined,
    typeof sp.scale === 'string' ? sp.scale : undefined,
  );
  if (legacy) redirect(legacy);

  const { user, supabase, student } = await requireStudentPage(studentId);
  return <OverviewTab d={await loadOverview(supabase, student, user.id)} />;
}

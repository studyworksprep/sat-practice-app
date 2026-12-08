// Tutor → individual student: the shell every tab shares.
//
//   ← Roster
//   Name · email · school · class        [Sign in as] [Settings] [Assign work]
//   Overview · Assignments · Tests & scores · Practice · Coverage ·
//   Statistics · Study plan
//   {the tab}
//
// Each tab is a route under this layout (lib/tutor/student-page-paths.ts)
// and loads only what it shows; ./loading.tsx is what the tutor sees
// under the tab bar while a tab loads. The layout itself waits on
// nothing: the header streams in behind its own Suspense boundary, so
// opening a student from the roster paints the shell at once.
//
// Layouts do not re-run when the tutor moves between tabs, so the role
// gate and the can-I-see-this-student check live in each tab's page
// (requireStudentPage), not only here. A practice-test report
// (../tests/[attemptId]/results) sits outside this group and keeps its
// own full-page layout.

import { Suspense } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { canActAs } from '@/lib/act-as/server';
import { PageHeader } from '@/lib/ui/PageHeader';
import sk from '@/lib/ui/PageSkeleton.module.css';
import { STAFF_ROLES, loadStudentProfile } from '../_load/student';
import { HeaderActions, ProfileTabs } from './ProfileNav';
import s from '../StudentDetail.module.css';

interface LayoutProps {
  children: ReactNode;
  params: Promise<{ studentId: string }>;
}

export default async function StudentProfileLayout({ children, params }: LayoutProps) {
  const { studentId } = await params;
  return (
    <main className={s.container}>
      <Link href="/tutor/roster" className={s.breadcrumb}>← Roster</Link>
      <Suspense fallback={<HeaderSkeleton />}>
        <StudentHeader studentId={studentId} />
      </Suspense>
      <ProfileTabs studentId={studentId} />
      {children}
    </main>
  );
}

async function StudentHeader({ studentId }: { studentId: string }) {
  const { supabase } = await requireRole(STAFF_ROLES);
  const [student, mayActAs] = await Promise.all([
    loadStudentProfile(studentId),
    // Sign in as: this tutor's own student, a manager's tutors'
    // students, or anyone for an admin (the database's can_act_as).
    canActAs(supabase, studentId),
  ]);
  if (!student) notFound();

  const description = [
    student.email,
    student.highSchool,
    student.graduationYear ? `class of ${student.graduationYear}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <PageHeader
      title={student.name}
      description={description || undefined}
      actions={
        <HeaderActions
          studentId={student.id}
          firstName={student.name.split(' ')[0] || 'student'}
          mayActAs={mayActAs}
        />
      }
    />
  );
}

function HeaderSkeleton() {
  return (
    <div className={s.headerSkeleton} aria-hidden="true">
      <div className={`${sk.shimmer} ${sk.h1}`} />
      <div className={`${sk.shimmer} ${sk.sub}`} />
    </div>
  );
}

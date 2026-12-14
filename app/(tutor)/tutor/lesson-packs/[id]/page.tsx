// Tutor → lesson-pack builder. Server Component: loads everything the
// first paint needs in one parallel wave, then hands off to the
// <LessonPackBuilder> island, which talks to the server actions.
//
//   1. The pack (owner-only via RLS; a miss is a 404).
//   2. Its questions, in order — SAT or ACT depending on the pack.
//   3. The first unfiltered library page for the pack's test.
//   4. Filter options, from the aggregate taxonomy views.
//   5. The concept-tag catalog (managers and admins only).
//
// The pack row is needed first (its test decides which tables the
// rest read); steps 2–5 then run together.

import { notFound, redirect } from 'next/navigation';
import { BackLink } from '@/lib/ui/ActionLink';
import { requireUserPage } from '@/lib/api/auth';
import { LessonPackBuilder } from './LessonPackBuilder';
import { loadPackQuestions, loadPackTaxonomy, searchLibrary } from '../pack-queries';
import { EMPTY_FILTERS, LIBRARY_PAGE_SIZE, isPackTestType, type PackTestType } from '../pack-shared';
import s from './LessonPackBuilder.module.css';

export const dynamic = 'force-dynamic';

export default async function LessonPackBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, profile, supabase } = await requireUserPage();
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  const { data: pack, error: packErr } = await supabase
    .from('lesson_packs')
    .select('id, name, description, test_type, teacher_id')
    .eq('id', id)
    .maybeSingle();

  if (packErr || !pack) notFound();
  // RLS already limits this to the owner or an admin; the explicit
  // check keeps a manager out of a pack they can't save to.
  if (pack.teacher_id !== user.id && profile.role !== 'admin') {
    notFound();
  }

  const testType: PackTestType = isPackTestType(pack.test_type) ? pack.test_type : 'sat';
  // Concept tags are keyed to SAT questions and curated by staff.
  const canSeeTags = ['manager', 'admin'].includes(profile.role);

  const [packQuestions, library, taxonomy, tagRes, assignedRes] = await Promise.all([
    loadPackQuestions(supabase, id, testType),
    searchLibrary(supabase, testType, EMPTY_FILTERS, 1, { canUseTags: canSeeTags }),
    loadPackTaxonomy(supabase, testType),
    canSeeTags
      ? supabase.from('concept_tags').select('id, name').order('name', { ascending: true })
      : Promise.resolve({ data: [] as Array<{ id: string; name: string }> }),
    supabase
      .from('assignments_v2')
      .select('id', { count: 'exact', head: true })
      .eq('lesson_pack_id', id)
      .is('deleted_at', null),
  ]);

  return (
    <main className={s.container}>
      <nav className={s.breadcrumb}>
        <BackLink href="/tutor/lesson-packs">Lesson packs</BackLink>
      </nav>

      <LessonPackBuilder
        pack={{ id: pack.id, name: pack.name, description: pack.description, testType }}
        initialQuestions={packQuestions}
        initialLibrary={
          library.ok
            ? library.page
            : { rows: [], total: 0, page: 1, pageSize: LIBRARY_PAGE_SIZE }
        }
        initialTaxonomy={taxonomy}
        conceptTags={tagRes.data ?? []}
        assignmentCount={assignedRes.count ?? 0}
      />
    </main>
  );
}

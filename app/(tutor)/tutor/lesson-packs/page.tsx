// Tutor → lesson packs list. Sibling to /tutor/assignments.
//
//   1. "New pack" form — name, SAT or ACT, optional description.
//      createPack() redirects into the builder.
//   2. The tutor's packs, most recently edited first. Each card
//      opens the builder; beside it sit Assign, Duplicate and Delete.
//
// One query: lesson_pack_overview (migration 20261212150000) returns
// each pack with its question counts and how often it has been
// assigned, so there is no junction scan to bucket here.

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireUserPage } from '@/lib/api/auth';
import { IconTile } from '@/lib/ui/IconTile';
import { InboxIcon } from '@/lib/ui/icons';
import { formatShortDate } from '@/lib/formatters';
import { PageHeader } from '@/lib/ui/PageHeader';
import { NewPackForm } from './NewPackForm';
import { PackRowActions } from './PackRowActions';
import { TEST_LABEL, isPackTestType } from './pack-shared';
import s from './LessonPacksList.module.css';

export const dynamic = 'force-dynamic';

export default async function TutorLessonPacksPage() {
  const { user, profile, supabase } = await requireUserPage();
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  // Admins can read every pack under RLS; this page is "your packs".
  const { data: packs } = await supabase
    .from('lesson_pack_overview')
    .select(
      'id, name, description, test_type, updated_at, question_count, available_count, assignment_count, last_assigned_at',
    )
    .eq('teacher_id', user.id)
    .order('updated_at', { ascending: false });

  const rows = (packs ?? []).flatMap((p) =>
    p.id && p.name
      ? [{
          id: p.id,
          name: p.name,
          description: p.description,
          testType: isPackTestType(p.test_type) ? p.test_type : ('sat' as const),
          updatedAt: p.updated_at,
          questionCount: p.question_count ?? 0,
          availableCount: p.available_count ?? 0,
          assignmentCount: p.assignment_count ?? 0,
          lastAssignedAt: p.last_assigned_at,
        }]
      : [],
  );

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Assign · Lesson packs"
        title="Your lesson packs"
        description="Hand-pick SAT or ACT questions into reusable sets for your lessons. Each pack is private to you."
      />

      <NewPackForm />

      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}>
            <IconTile icon={InboxIcon} palette="navy" size="md" />
            {rows.length === 0 ? 'No packs yet' : `${rows.length} pack${rows.length === 1 ? '' : 's'}`}
          </h2>
        </div>

        {rows.length === 0 ? (
          <div className={s.emptyCard}>
            <div className={s.emptyTitle}>Nothing here yet.</div>
            <div className={s.emptyBody}>
              Use the form above to create your first pack, then add questions to it.
            </div>
          </div>
        ) : (
          <ul className={s.cardList}>
            {rows.map((p) => {
              const unavailable = p.questionCount - p.availableCount;
              return (
                <li key={p.id} className={s.cardRow}>
                  <Link href={`/tutor/lesson-packs/${p.id}`} className={s.packCard} data-test={p.testType}>
                    <div className={s.packTop}>
                      <span className={s.testBadge} data-test={p.testType}>{TEST_LABEL[p.testType]}</span>
                      <div className={s.packTitle}>{p.name}</div>
                      <span className={s.packCount}>
                        {p.questionCount} question{p.questionCount === 1 ? '' : 's'}
                      </span>
                    </div>
                    {p.description && <div className={s.packSub}>{p.description}</div>}
                    <div className={s.packMeta}>
                      {p.updatedAt ? `Updated ${formatShortDate(p.updatedAt)}` : 'Not edited yet'}
                      {' · '}
                      {p.assignmentCount === 0
                        ? 'Not assigned yet'
                        : `Assigned ${p.assignmentCount} time${p.assignmentCount === 1 ? '' : 's'}${
                            p.lastAssignedAt ? `, last on ${formatShortDate(p.lastAssignedAt)}` : ''
                          }`}
                      {unavailable > 0 && (
                        <span className={s.packWarn}>
                          {' · '}{unavailable} question{unavailable === 1 ? ' is' : 's are'} no longer available
                        </span>
                      )}
                    </div>
                  </Link>
                  <PackRowActions packId={p.id} packName={p.name} canAssign={p.availableCount > 0} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </main>
  );
}

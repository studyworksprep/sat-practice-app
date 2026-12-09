// Tutor Study Plan page (§2.4). The first visible surface of the plan
// engine: a tutor picks a target + test date + weekly hours, generates a
// draft (generateStudyPlan §2.2), reviews the week-by-week schedule, and
// activates it as the student's one live plan (activatePlan §2.4).
//
// Server-Component-first (CLAUDE.md rule 2): this page reads the current
// draft / active plan and their tasks on the server and renders them. The
// client islands (StudyPlanInteractive) only own the intake inputs and the
// activate button; after either action writes, its route-local wrapper
// revalidates this path and the plan sections below re-render server-side.
//
// Scope + auth: the route lives under /tutor/students/[studentId], so a
// plan is always bound to a specific student. RLS (can_view) governs every
// read and every write the actions perform — an invisible student 404s.
//
// The page is the Study plan tab of the student shell (../layout.tsx),
// which carries the student's name and the way back; this renders the
// plan cards alone.

import { adherenceSummaryLine, ADHERENCE_LABELS } from '@/lib/plan/adherence';
import { loadStudentPlanState } from '@/lib/plan/load-plan-state';
import { resolveTestDate, soonestUpcoming } from '@/lib/practice/official-tests';
import { generatePlanAction, activatePlanAction } from './actions';
import { GeneratePlanForm, ActivatePlanButton } from './StudyPlanInteractive';
import { PlanSchedule } from './PlanSchedule';
import type { UnitOption } from './PlanEditor';
import styles from './StudyPlan.module.css';
import { InfoTip } from '@/lib/ui/InfoTip';

import { storedSectionFocus } from '@/lib/plan/section-focus';
import { requireStudentPage } from '../../_load/student';

export const dynamic = 'force-dynamic';

type PageProps = { params: Promise<{ studentId: string }> };

function num(obj: unknown, key: string): number | null {
  if (obj && typeof obj === 'object' && typeof (obj as Record<string, unknown>)[key] === 'number') {
    return (obj as Record<string, number>)[key];
  }
  return null;
}

export default async function StudentPlanPage({ params }: PageProps) {
  const { studentId } = await params;
  // RLS: a student this tutor can't see reads as absent → 404.
  const { supabase, student } = await requireStudentPage(studentId);

  const today = new Date().toISOString().slice(0, 10);
  const [{ draft, active, tasksByPlan, adherence }, { data: registrationRows }] = await Promise.all([
    loadStudentPlanState(supabase, studentId, today),
    // The soonest upcoming registration fills in when the student never
    // chose a date (lib/practice/official-tests.ts resolveTestDate).
    supabase
      .from('sat_test_registrations')
      .select('test_date')
      .eq('student_id', studentId)
      .gte('test_date', today),
  ]);

  // Unit options for the editor's skill selects (swap + manual drill/lesson).
  const { data: unitRows } = await supabase
    .from('curriculum_units')
    .select('domain_code, skill_code, title')
    .eq('test_type', 'sat')
    .order('sequence', { ascending: true });
  const units: UnitOption[] = (unitRows ?? []).map((u) => ({
    domainCode: u.domain_code,
    skillCode: u.skill_code,
    title: u.title,
  }));

  const defaults = {
    goalScore: (student.targetScore ?? draft?.goal_score ?? active?.goal_score ?? '') as number | '',
    // Main's order (draft, then live plan); with neither, the date the
    // student chose, else their soonest upcoming registration.
    testDate: (
      draft?.test_date
      ?? active?.test_date
      ?? resolveTestDate({
        profileDate: student.satTestDate,
        nextRegistration: soonestUpcoming((registrationRows ?? []).map((r) => r.test_date), today),
        today,
      })
      ?? ''
    ) as string,
    sectionFocus: storedSectionFocus((draft ?? active)?.config),
    weeklyHours: num(draft?.config, 'weekly_hours') ?? num(active?.config, 'weekly_hours') ?? 5,
  };

  return (
    <div className={styles.embedded}>
      <section className={styles.card}>
        <div className={styles.cardTitleRow}>
          <h2 className={styles.cardTitle}>{active || draft ? 'Build or regenerate a draft' : 'Create a plan'}</h2>
          <InfoTip label="building a plan">
            Start with a suggested schedule or build from scratch. Add, move, and remove units or
            individual tasks, then activate the draft when it is ready.
          </InfoTip>
        </div>
        <p className={styles.cardSub}>SAT study plan. Regeneration keeps your edits.</p>
        <GeneratePlanForm
          profileTarget={student.targetScore}
          studentId={studentId}
          action={generatePlanAction}
          defaults={defaults}
          hasActive={Boolean(active || draft)}
        />
      </section>

      {draft ? (
        <section className={`${styles.card} ${styles.draftCard}`}>
          <div className={styles.draftHead}>
            <div>
              <h2 className={styles.cardTitle}>Draft plan</h2>
              <p className={styles.cardSub}>
                {(tasksByPlan.get(draft.id) ?? []).length} tasks
                {draft.starting_score ? ` · from ${draft.starting_score}` : ''}
                {draft.goal_score ? ` toward ${draft.goal_score}` : ''}
                {draft.test_date ? ` · test ${draft.test_date}` : ''}
              </p>
            </div>
            <ActivatePlanButton planId={draft.id} studentId={studentId} action={activatePlanAction} />
          </div>
          <PlanSchedule plan={draft} tasks={tasksByPlan.get(draft.id) ?? []} studentId={studentId} units={units} />
        </section>
      ) : null}

      {active ? (
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Active plan</h2>
          <p className={styles.cardSub}>
            {(tasksByPlan.get(active.id) ?? []).length} tasks
            {active.goal_score ? ` · toward ${active.goal_score}` : ''}
            {active.test_date ? ` · test ${active.test_date}` : ''}
          </p>
          {adherence ? (
            <p className={styles.adherenceRow}>
              <span className={`${styles.adherenceChip} ${styles[`adherence_${adherence.status}`] ?? ''}`}>
                {ADHERENCE_LABELS[adherence.status]}
              </span>
              <span className={styles.adherenceDetail}>{adherenceSummaryLine(adherence)}</span>
            </p>
          ) : null}
          <PlanSchedule plan={active} tasks={tasksByPlan.get(active.id) ?? []} studentId={studentId} units={units} />
        </section>
      ) : null}

      {!draft && !active ? (
        <p className={styles.empty}>No plan yet — generate a starting schedule or create a blank draft above.</p>
      ) : null}
    </div>
  );
}

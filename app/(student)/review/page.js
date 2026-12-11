// Student → Review. Pre-test study surface.
//
// The Review tab is for the days leading up to the test: "I have
// ten days; what should I do?" The page is the gathering point
// for everything review-related — active drill tools and passive
// re-reading both live here.
//
// Active drills (top of page, highest-leverage):
//   1. Common errors — skills where the student has missed the
//      most questions, with a one-click drill per skill.
//   2. Weak questions drill — a mixed drill of the student's
//      weakest questions across every skill, picked by the Smart
//      Review priority formula (wrong now + historically bad +
//      stale + hard), ported to the v2 attempts table.
//
// Review materials (passive re-reading of saved notes):
//   3. Review notes      → /review/notes      (long-scroll reader)
//   4. Review error log  → /review/error-log  (entry beside question)
//   5. Review flashcards → /notes/flashcards  (set picker → flip flow)
//
// If the student has set a target SAT date on their profile
// (profiles.sat_test_date), a countdown banner pins to the top.
//
// The note-style cards link out to surfaces that live under either
// /review/* (study modes) or /notes/* (manage hubs); the cards
// surface the relevant counts so the student knows how much
// material is waiting.

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireUser } from '@/lib/api/auth';
import { PageHeader } from '@/lib/ui/PageHeader';
import { fetchAll } from '@/lib/supabase/fetchAll';
import {
  buildWeakQueue,
  commonErrorsFromAttempts,
  resolveQuestionV2Meta,
} from '@/lib/practice/weak-queue';
import {
  buildWeakQueueAct,
  commonErrorsFromActAttempts,
  resolveActQuestionMetaForReview,
} from '@/lib/practice/weak-queue-act';
import { StudyCountdown } from '@/lib/practice/StudyCountdown';
import { BookOpenIcon, LayersIcon, NotesIcon, ReviewIcon, SparklesIcon, TargetIcon } from '@/lib/ui/icons';
import { IconTile } from '@/lib/ui/IconTile';
import {
  getDueReviewItems,
  summarizeDue,
  syncDecayedSkillReviews,
} from '@/lib/review/queue';
import { recommendLessonsForSkills } from '@/lib/lesson/recommend';
import {
  createWeakQueueDrill, createSkillDrill,
  createActWeakQueueDrill, createActCategoryDrill,
} from './actions';
import { createDueReviewSession } from './queue-actions';
import { WeakQueueLauncher } from './WeakQueueLauncher';
import { DueReviewLauncher } from './DueReviewLauncher';
import { SkillDrillButton } from './SkillDrillButton';
import { HelpButton } from '@/app/(student)/help/HelpButton';
import { ActionLink } from '@/lib/ui/ActionLink';
import { InfoTip } from '@/lib/ui/InfoTip';
import s from './Review.module.css';

export const dynamic = 'force-dynamic';

// Top-N skills shown on the Common Errors card.
const COMMON_ERRORS_TOP_N = 3;

export default async function StudentReviewPage() {
  const { user, profile, supabase } = await requireUser();

  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
  if (profile.role === 'practice') redirect('/subscribe');

  // Spaced-repetition queue (§3.1). Reconcile decayed-skill items
  // against the coverage function before counting what's due — the
  // sync is best-effort (a failure just means the count leans on
  // question/flashcard items until the next visit).
  const nowIso = new Date().toISOString();
  const dueItemsPromise = (async () => {
    try {
      await syncDecayedSkillReviews(supabase, user.id);
    } catch { /* best-effort */ }
    return getDueReviewItems(supabase, user.id, nowIso);
  })();

  // Parallel: extended profile (for sat_test_date), SAT scored
  // weak queue + raw attempts + question meta, ACT versions of the
  // same, plus rollup counts for the three review-materials cards
  // (notes, error log, flashcards). Error-log count is now both
  // test types combined since the /review/error-log page shows
  // SAT + ACT entries on the same page.
  const [
    dueItems,
    { data: extendedProfile },
    weakQueue,
    attemptsRaw,
    weakQueueAct,
    actAttemptsRaw,
    { data: flashcardSets },
    { count: errorNotesCount },
    { count: studentNotesCount },
  ] = await Promise.all([
    dueItemsPromise,
    supabase
      .from('profiles')
      .select('sat_test_date')
      .eq('id', user.id)
      .maybeSingle(),
    buildWeakQueue(supabase, user.id),
    fetchAll((from, to) =>
      supabase
        .from('attempts')
        .select('question_id, is_correct, created_at')
        .eq('user_id', user.id)
        .range(from, to),
    ),
    buildWeakQueueAct(supabase, user.id),
    fetchAll((from, to) =>
      supabase
        .from('act_attempts')
        .select('question_id, is_correct, created_at')
        .eq('user_id', user.id)
        .range(from, to),
    ),
    supabase
      .from('flashcard_sets')
      .select('id, name, is_default')
      .eq('user_id', user.id)
      .order('name', { ascending: true }),
    // Cross-test error-log count — the /review/error-log page shows
    // both test types together (§3.4 unified review).
    supabase
      .from('question_error_notes')
      .select('question_id', { count: 'exact', head: true })
      .eq('user_id', user.id),
    // Student-notes count is cross-test by design (§3.4 single
    // notes inbox).
    supabase
      .from('student_notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id),
  ]);

  const dueSummary = summarizeDue(dueItems);

  // Common Errors aggregation: reuse the question meta we'd need
  // anyway by grabbing the distinct question ids out of attempts
  // and looking them up once. attempts is exclusively v2-keyed,
  // so this is a direct questions_v2 lookup.
  const attemptedQids = Array.from(
    new Set(attemptsRaw.map((a) => a.question_id)),
  );
  const actAttemptedQids = Array.from(new Set(actAttemptsRaw.map((a) => a.question_id)));
  const setIds = (flashcardSets ?? []).map((sOne) => sOne.id);
  const [metaById, actMetaById, { count: flashcardCount }] = await Promise.all([
    resolveQuestionV2Meta(
      supabase, attemptedQids,
      'id, skill_name, skill_code, domain_name, is_published, is_broken, deleted_at',
    ),
    resolveActQuestionMetaForReview(supabase, actAttemptedQids),
    setIds.length > 0
      ? supabase.from('flashcards').select('*', { count: 'exact', head: true }).in('set_id', setIds)
      : { count: 0 },
  ]);
  const flashcardTotal = flashcardCount ?? 0;

  const commonErrors = commonErrorsFromAttempts(attemptsRaw, metaById)
    .filter((row) => row.weak > 0)
    .slice(0, COMMON_ERRORS_TOP_N);

  // §3.3 "Learn it first": if a published lesson is tagged to a
  // common-error skill, offer it beside the drill button. Sparse
  // lesson_topics coverage just means rows render without a link.
  const lessonRecs = await recommendLessonsForSkills(
    supabase,
    commonErrors.map((row) => row.skill_code),
  );
  for (const row of commonErrors) {
    row.lesson = (row.skill_code && lessonRecs.get(row.skill_code)?.[0]) || null;
  }

  // ACT side — same shape (skill_name carries category, domain_name
  // carries section label) so the existing render markup is reused.
  const actCommonErrors = commonErrorsFromActAttempts(actAttemptsRaw, actMetaById)
    .filter((row) => row.weak > 0)
    .slice(0, COMMON_ERRORS_TOP_N);

  // Whether to show test-type headers. When the student only has
  // data for one test type the page reads cleanly without a header.
  // When both have data, headers disambiguate the two columns of
  // "Common errors" + "Weak questions" cards.
  const hasSatData = commonErrors.length > 0 || weakQueue.length > 0;
  const hasActData = actCommonErrors.length > 0 || weakQueueAct.length > 0;
  const showHeaders = hasSatData && hasActData;

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Study"
        title="Review"
        description="A focused study surface for the days before your test. Drill your weakest questions, fix your most common errors, and keep your flashcards fresh."
        actions={<HelpButton slug="review" />}
      />

      <StudyCountdown isoDate={extendedProfile?.sat_test_date ?? null} />

      {/* ---------- Due for review (§3.1 spaced repetition) ---------- */}
      {/* The SRS queue's daily surface: questions you missed coming
          back on schedule, micro-drills for skills the coverage model
          says are slipping, and (plan 5.3) a retrieval pass on lessons
          finished ~2 days ago. Flashcard dues are listed for
          awareness but reviewed in their own flip flow. */}
      <DueReviewCard summary={dueSummary} />

      {/* ---------- Review materials ---------- */}
      {/* Quick links into the three review surfaces — usually the
          first thing a student wants to do when they land here.
          The active drills (Common errors, Weak questions) live
          below for the days they want to grind new attempts. */}

      <section className={s.materialsSection}>
        <div className={s.materialsHeader}>
          <h2 className={s.materialsTitle}>
            <IconTile icon={ReviewIcon} palette="navy" size="sm" />Review materials
          </h2>
          <p className={s.materialsHint}>
            Re-read your saved notes, error log, and flashcards.
          </p>
        </div>
        <div className={s.materialsGrid}>
          <MaterialCard
            href="/review/notes"
            icon={BookOpenIcon}
            palette="cyan"
            title="Review notes"
            count={studentNotesCount ?? 0}
            countLabel={(studentNotesCount ?? 0) === 1 ? 'note' : 'notes'}
            hint="Scroll your saved notes, filtered by subject, domain, or skill."
            emptyHint="No notes yet. Start one from any question."
          />
          <MaterialCard
            href="/review/error-log"
            icon={NotesIcon}
            palette="amber"
            title="Review error log"
            count={errorNotesCount ?? 0}
            countLabel={(errorNotesCount ?? 0) === 1 ? 'entry' : 'entries'}
            hint="Each entry alongside the question you got wrong."
            emptyHint="No error log entries yet. Jot one in any session."
          />
          <MaterialCard
            href="/notes/flashcards"
            icon={LayersIcon}
            palette="violet"
            title="Review flashcards"
            count={flashcardTotal}
            countLabel={flashcardTotal === 1 ? 'card' : 'cards'}
            hint={
              (flashcardSets ?? []).length > 0
                ? `Across ${(flashcardSets ?? []).length} set${(flashcardSets ?? []).length === 1 ? '' : 's'}.`
                : 'Pick a set to start a flip-and-rate review.'
            }
            emptyHint="No flashcards yet. Create a set to get started."
          />
        </div>
      </section>

      {/* ---------- SAT review surfaces ---------- */}
      {hasSatData && (
        <>
          {showHeaders && (
            <div className={s.testTypeHeader}>
              <span className={s.testTypeLabel}>SAT</span>
            </div>
          )}
          <ReviewCommonErrors
            commonErrors={commonErrors}
            labelKind="skill"
            createAction={createSkillDrill}
          />
          <ReviewWeakQueue
            queueCount={weakQueue.length}
            createAction={createWeakQueueDrill}
          />
        </>
      )}

      {/* ---------- ACT review surfaces ----------
          Sibling block to the SAT one above. Renders only when the
          student has any ACT data (common errors or a non-empty
          weak queue). When both test types have data, simple test-
          type headers above each block disambiguate them; otherwise
          we hide the header and the surfaces read like the legacy
          single-test layout. */}
      {hasActData && (
        <>
          {showHeaders && (
            <div className={s.testTypeHeader}>
              <span className={s.testTypeLabel}>ACT</span>
            </div>
          )}
          <ReviewCommonErrors
            commonErrors={actCommonErrors}
            labelKind="category"
            createAction={createActCategoryDrill}
          />
          <ReviewWeakQueue
            queueCount={weakQueueAct.length}
            createAction={createActWeakQueueDrill}
          />
        </>
      )}

      {/* Empty state when the student has no review-eligible
          attempts on either test type. */}
      {!hasSatData && !hasActData && (
        <section className={s.card}>
          <div className={s.empty}>
            <div className={s.emptyTitle}>Nothing to review yet.</div>
            <div className={s.emptyBody}>
              As you answer questions across practice, assignments,
              and tests, the skills you stumble on and your weakest
              questions will surface here.
            </div>
          </div>
        </section>
      )}

    </main>
  );
}

// ──────────────────────────────────────────────────────────────

function DueReviewCard({ summary }) {
  // SAT items share one session (questions + skill / lesson
  // micro-drills); ACT items run as their own test_type='act'
  // session. Flashcards review in their own flip flow.
  const drillable = summary.questions + summary.skills + summary.lessons;
  const actDrillable = summary.actQuestions;
  const bothBanks = drillable > 0 && actDrillable > 0;
  const parts = [];
  if (summary.questions > 0) {
    parts.push(`${summary.questions} ${bothBanks || summary.actQuestions > 0 ? 'SAT ' : ''}question${summary.questions === 1 ? '' : 's'}`);
  }
  if (summary.actQuestions > 0) {
    parts.push(`${summary.actQuestions} ACT question${summary.actQuestions === 1 ? '' : 's'}`);
  }
  if (summary.skills > 0) {
    parts.push(`${summary.skills} slipping skill${summary.skills === 1 ? '' : 's'}`);
  }
  if (summary.lessons > 0) {
    parts.push(`${summary.lessons} finished lesson${summary.lessons === 1 ? '' : 's'}`);
  }
  if (summary.flashcards > 0) {
    parts.push(`${summary.flashcards} flashcard${summary.flashcards === 1 ? '' : 's'}`);
  }
  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <div>
          <div className={s.h2}>
            <IconTile icon={SparklesIcon} palette="violet" size="md" />
            <span>Due for review</span>
          </div>
          <div className={s.cardHint}>
            Spaced repetition: what you missed — and what you just
            learned — comes back right when you&apos;re about to forget
            it. Do today&apos;s reviews and they space further out.
          </div>
        </div>
        <span className={s.cardTag}>
          {summary.total.toLocaleString()} due
        </span>
      </div>
      {summary.total === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyTitle}>All caught up.</div>
          <div className={s.emptyBody}>
            Nothing is due right now. Missed questions, slipping
            skills, and lessons you just finished queue themselves up
            here automatically as you practice.
          </div>
        </div>
      ) : (
        <>
          <div className={s.cardHint}>{parts.join(' · ')} due today.</div>
          {drillable > 0 && (
            <DueReviewLauncher
              createAction={createDueReviewSession}
              testType="sat"
              label={bothBanks ? 'Start SAT reviews →' : 'Start reviews →'}
            />
          )}
          {actDrillable > 0 && (
            <DueReviewLauncher
              createAction={createDueReviewSession}
              testType="act"
              label={bothBanks ? 'Start ACT reviews →' : 'Start reviews →'}
            />
          )}
          {drillable === 0 && actDrillable === 0 && summary.flashcards > 0 && (
            <div className={s.cardHint}>
              Head to <Link href="/notes/flashcards">your flashcards</Link> to
              review the due cards.
            </div>
          )}
        </>
      )}
    </section>
  );
}

// ──────────────────────────────────────────────────────────────
// Shared sub-sections. SAT and ACT branches render the same shape;
// the only differences are the action they fire and the singular
// noun the empty-state copy uses ("skill" vs "category").
// ──────────────────────────────────────────────────────────────

function ReviewCommonErrors({ commonErrors, labelKind, createAction }) {
  const noun = labelKind === 'category' ? 'category' : 'skill';
  const pluralNoun = labelKind === 'category' ? 'categories' : 'skills';
  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <div>
          <div className={s.h2}>
            <IconTile icon={SparklesIcon} palette="amber" size="md" />
            <span>Common errors</span>
          </div>
          <div className={s.cardHint}>
            {pluralNoun.charAt(0).toUpperCase() + pluralNoun.slice(1)} with the most questions still tripping
            you up. Click one to drill that {noun} only.
          </div>
        </div>
        <span className={s.cardTag}>
          {commonErrors.length} {commonErrors.length === 1 ? noun : pluralNoun}
        </span>
      </div>
      {commonErrors.length === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyTitle}>No errors to review yet.</div>
          <div className={s.emptyBody}>
            As you answer questions, the {pluralNoun} where you slip
            up show up here.
          </div>
        </div>
      ) : (
        <ul className={s.skillList}>
          {commonErrors.map((row) => (
            <li key={row.skill_name} className={s.skillRow}>
              <div className={s.skillInfo}>
                <div className={s.skillName}>{row.skill_name}</div>
                <div className={s.skillMeta}>
                  {row.domain_name && (
                    <span className={s.skillDomain}>{row.domain_name}</span>
                  )}
                  <span className={s.skillStats}>
                    {row.weak} of {row.total} question{row.total === 1 ? '' : 's'} still weak ·{' '}
                    {Math.round(row.accuracy * 100)}% accuracy
                  </span>
                </div>
                <div className={s.skillBar}>
                  <div
                    className={s.skillBarFill}
                    style={{ width: `${Math.round(row.accuracy * 100)}%` }}
                  />
                </div>
              </div>
              <div className={s.skillActions}>
                <SkillDrillButton
                  skillName={row.skill_name}
                  createAction={createAction}
                />
                {row.lesson && (
                  <span title={row.lesson.title}>
                    <ActionLink href={`/learn/${row.lesson.lessonId}`} variant="outline">
                      Learn it first
                    </ActionLink>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ReviewWeakQueue({ queueCount, createAction }) {
  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <div>
          <div className={s.h2}>
            <IconTile icon={TargetIcon} palette="cyan" size="md" />
            <span>Weak questions drill</span>
            <InfoTip label="the weak questions drill">
              Your trickiest questions, ordered by how recently you
              missed them and how hard they are. Answers and rationales
              reveal at the end of each question.
            </InfoTip>
          </div>
          <div className={s.cardHint}>Questions you&apos;ve missed, worst first.</div>
        </div>
        <span className={s.cardTag}>
          {queueCount.toLocaleString()} in queue
        </span>
      </div>
      {queueCount === 0 ? (
        <div className={s.empty}>
          <div className={s.emptyTitle}>Nothing in your queue yet.</div>
          <div className={s.emptyBody}>
            Anything you get wrong across practice, assignments,
            and tests lands here automatically.
          </div>
        </div>
      ) : (
        <WeakQueueLauncher
          queueCount={queueCount}
          createAction={createAction}
        />
      )}
    </section>
  );
}

// ──────────────────────────────────────────────────────────────

function MaterialCard({ href, icon: Icon, palette, title, count, countLabel, hint, emptyHint }) {
  const isEmpty = count === 0;
  return (
    <Link href={href} className={s.materialCard}>
      <div className={s.materialCardTop}>
        <IconTile icon={Icon} palette={palette} size="md" />
        <span className={s.materialCardCount}>
          {count.toLocaleString()} {countLabel}
        </span>
      </div>
      <div className={s.materialCardTitle}>{title}</div>
      <div className={s.materialCardHint}>{isEmpty ? emptyHint : hint}</div>
      <div className={s.materialCardCta}>Open →</div>
    </Link>
  );
}


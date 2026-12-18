// Student · Lesson viewer. Server Component — loads lesson, blocks,
// and the student's progress row in parallel, then hands the runtime
// over to LessonViewerInteractive (the shared LessonSlideshow
// primitive wrapped with server-action callbacks).
//
// The lesson runs full screen, like the practice-set and test
// runners: the app shell is suppressed for /learn/[lessonId]
// (isShellSuppressedPath) and the slideshow's runner bar carries the
// title, progress, and Save & exit.
//
// Reads do not create progress. The first authenticated step / answer
// action inserts the row atomically through record_lesson_step.

import { createHash } from 'node:crypto';
import { reviewQuestions } from '@/lib/lesson/check-review.mjs';
import { recordLessonAnswer } from '@/lib/lesson/record-answer';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { estimateLessonMinutes, formatLessonDuration } from '@/lib/lesson/duration.mjs';
import { lessonHasPracticeQuestions } from '@/lib/lesson/practice-drill';
import { loadLessonEditions } from '@/lib/lesson/editions.server';
import { resolveLessonProgress } from '@/lib/lesson/progress-report.mjs';
import { parsePlanTaskId } from '@/lib/plan/student-task';
import { LessonLoadError, LessonSlideshow } from '@/lib/ui/LessonSlideshow';
import { LessonViewerInteractive } from './LessonViewerInteractive';

export const dynamic = 'force-dynamic';

export default async function StudentLessonViewerPage({ params, searchParams }) {
  const { lessonId } = await params;
  const sp = (await searchParams) ?? {};
  const debug =
    process.env.NODE_ENV !== 'production' && sp.debug === '1';

  const { user, profile, supabase } = await requireUser();

  // Defense-in-depth — the (student) layout already gates this,
  // but keep the page-level redirect so a direct hit stays safe
  // if the layout ever stops gating.
  if (profile.role === 'admin') redirect('/admin');
  if (profile.role === 'teacher' || profile.role === 'manager') {
    redirect('/tutor/dashboard');
  }
  if (profile.role === 'practice') redirect('/subscribe');

  const planTaskId = parsePlanTaskId(sp.planTask);
  const results = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title, status, visibility')
      .eq('id', lessonId)
      .maybeSingle(),
    supabase
      .from('lesson_blocks')
      .select('id, lesson_id, sort_order, block_type, content')
      .eq('lesson_id', lessonId)
      .order('sort_order'),
    supabase
      .from('lesson_progress')
      .select('*')
      .eq('lesson_id', lessonId)
      .eq('student_id', user.id)
      .maybeSingle(),
    lessonHasPracticeQuestions(supabase, lessonId).catch(() => false),
  ]).catch(() => null);

  // A failed progress read must not silently restart a lesson, and a
  // failed block read is distinct from a successful empty result.
  if (!results || results[0].error || results[1].error || results[2].error ||
      !Array.isArray(results[1].data)) {
    return <main><LessonLoadError exitHref={planTaskId ? '/plan' : '/learn'} /></main>;
  }
  const [{ data: lesson }, { data: liveBlocks }, { data: progress }, canPractice] = results;
  if (!lesson) notFound();
  const editionFor = await loadLessonEditions({
    lesson, blocks: liveBlocks, progressRows: [progress], profile,
  }).catch(() => null);
  const exitHref = planTaskId ? '/plan' : '/learn';
  if (!editionFor) return <main><LessonLoadError exitHref={exitHref} /></main>;
  const { blocks, title, historical } = editionFor(progress);

  // A completed learner can try the replacement without recording new
  // answers or changing their completion date, report or assignments.
  if (historical && progress.completed_at) {
    return <main><LessonSlideshow
      blocks={liveBlocks}
      calculatorStoragePrefix={`lesson-review:${lessonId}`}
      completionHref={`/learn/${lessonId}/report`}
      completionLabel="View original report"
      runner={{
        title: lesson.title, eyebrow: 'Optional review', exitHref,
        notice: 'You already completed this lesson. Trying the new version won’t change your report or save new answers.',
      }}
    /></main>;
  }
  const duration = formatLessonDuration(estimateLessonMinutes(blocks));

  // Only progress that points at blocks this lesson still has. Stale
  // ids (from a save that replaced the blocks) would otherwise inflate
  // the progress bar while marking no step as done.
  const resolvedProgress = resolveLessonProgress(blocks, progress);

  // Each action closes over the exact authored question this page delivered.
  // Unrelated slides and calculator state stay out of each submission.
  const submitByBlock = Object.fromEntries([...reviewQuestions(blocks)].map(([blockId, question]) => {
    const version = createHash('sha256').update(JSON.stringify(question)).digest('hex');
    async function submit(selected, correct, options) {
      'use server';
      await recordLessonAnswer(lessonId, blockId, question, version, selected, correct, options);
    }
    return [blockId, submit];
  }));

  const staleNotice = resolvedProgress.hasStale && !progress?.completed_at
    ? 'This lesson was updated since you last worked on it, so your earlier progress can’t be restored and it starts from the beginning.'
    : null;

  return (
    <main>
      <LessonViewerInteractive
        lessonId={lessonId}
        title={title}
        eyebrow={duration ? `Lesson · ${duration}` : 'Lesson'}
        notice={historical ? 'You’re continuing the version you started.' : staleNotice}
        submitByBlock={submitByBlock}
        planTaskId={planTaskId}
        blocks={blocks}
        initialCompletedBlockIds={resolvedProgress.completedBlockIds}
        initialCheckAnswers={resolvedProgress.checkAnswers}
        initialIsComplete={!!progress?.completed_at}
        canPractice={canPractice}
        debug={debug}
      />
    </main>
  );
}

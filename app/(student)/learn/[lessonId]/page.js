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
// First visit creates the progress row server-side so the
// slideshow renders against a real state row instead of nothing
// — the legacy viewer kicked off the create from a useEffect,
// which raced with the first markBlockComplete on fast clickers.

import { createHash } from 'node:crypto';
import { reviewQuestions } from '@/lib/lesson/check-review.mjs';
import { recordLessonAnswer } from '@/lib/lesson/record-answer';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { estimateLessonMinutes, formatLessonDuration } from '@/lib/lesson/duration.mjs';
import { lessonHasPracticeQuestions } from '@/lib/lesson/practice-drill';
import { resolveLessonProgress } from '@/lib/lesson/progress-report.mjs';
import { parsePlanTaskId } from '@/lib/plan/student-task';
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

  const [lessonResult, blocksResult, progressResult, canPractice] = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title')
      .eq('id', lessonId)
      .maybeSingle(),
    supabase
      .from('lesson_blocks')
      .select('id, sort_order, block_type, content')
      .eq('lesson_id', lessonId)
      .order('sort_order'),
    supabase
      .from('lesson_progress')
      .select('*')
      .eq('lesson_id', lessonId)
      .eq('student_id', user.id)
      .maybeSingle(),
    lessonHasPracticeQuestions(supabase, lessonId),
  ]);

  const lesson = lessonResult.data;
  if (!lesson) notFound();

  const blocks = blocksResult.data ?? [];
  const duration = formatLessonDuration(estimateLessonMinutes(blocks));

  let progress = progressResult.data ?? null;

  // First visit — create the row server-side so the runtime has a
  // stable identity to write to. Failures here are non-fatal: the
  // viewer still renders and the first write from the client will
  // try again via loadOrCreateProgress in actions.js.
  if (!progress) {
    const { data: created } = await supabase
      .from('lesson_progress')
      .insert({
        lesson_id: lessonId,
        student_id: user.id,
        completed_blocks: [],
        check_answers: {},
      })
      .select('*')
      .single();
    progress = created ?? null;
  }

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

  const planTaskId = parsePlanTaskId(sp.planTask);
  const staleNotice = resolvedProgress.hasStale && !progress?.completed_at
    ? 'This lesson was updated since you last worked on it, so your earlier progress can’t be restored and it starts from the beginning.'
    : null;

  return (
    <main>
      <LessonViewerInteractive
        lessonId={lessonId}
        title={lesson.title}
        eyebrow={duration ? `Lesson · ${duration}` : 'Lesson'}
        notice={staleNotice}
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

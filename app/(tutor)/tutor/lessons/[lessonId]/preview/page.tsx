import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import type { Json } from '@/lib/types';
import { LessonLoadError, LessonSlideshow } from '@/lib/ui/LessonSlideshow';

export const dynamic = 'force-dynamic';

type PreviewBlock = {
  id: string;
  sort_order: number;
  block_type: string;
  content: Json;
};

const Slideshow = LessonSlideshow as unknown as (props: {
  blocks: PreviewBlock[];
  questionLinkHref: string | null;
  showCompleteButton?: boolean;
  reviewMode?: boolean;
  calculatorStoragePrefix: string;
  runner?: { title: string; eyebrow?: string; exitHref: string; exitLabel?: string };
}) => React.ReactElement;

export default async function TutorLessonPreviewPage({
  params,
}: {
  params: Promise<{ lessonId: string }>;
}) {
  const { lessonId } = await params;
  const { profile, supabase } = await requireUser();
  if (profile.role === 'admin') redirect(`/admin/lessons/${lessonId}/preview`);
  if (!['teacher', 'manager'].includes(profile.role)) redirect('/dashboard');

  const results = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title')
      .eq('id', lessonId)
      .eq('status', 'published')
      .eq('visibility', 'shared')
      .maybeSingle(),
    supabase
      .from('lesson_blocks')
      .select('id, sort_order, block_type, content')
      .eq('lesson_id', lessonId)
      .order('sort_order'),
  ]).catch(() => null);
  if (!results || results[0].error || results[1].error || !Array.isArray(results[1].data)) {
    return <main><LessonLoadError exitHref="/tutor/lessons" exitLabel="Exit preview" /></main>;
  }
  const [{ data: lesson }, { data: blocks }] = results;
  if (!lesson) notFound();

  // Teachers preview a lesson exactly as their students take it:
  // answers hidden, retry and Desmos gates enforced, branches followed.
  // No progress callbacks are passed, so nothing is written to
  // lesson_progress. Managers keep review mode (free navigation, every
  // answer and branch visible) because they audit lesson content.
  const studentView = profile.role === 'teacher';

  // Both roles get the focused full-screen runner the student sees
  // (the route is in isShellSuppressedPath), so the preview frames the
  // lesson the same way the student runner does.
  return (
    <main>
      <Slideshow
        blocks={blocks}
        questionLinkHref={null}
        showCompleteButton={false}
        reviewMode={!studentView}
        calculatorStoragePrefix={`tutor-lesson-preview:${lessonId}`}
        runner={{
          title: lesson.title,
          eyebrow: studentView
            ? 'Student view · Nothing you answer is saved'
            : 'Tutor preview · Answers and feedback shown',
          exitHref: '/tutor/lessons',
          exitLabel: 'Exit preview',
        }}
      />
    </main>
  );
}

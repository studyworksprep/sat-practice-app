import { BackLink } from '@/lib/ui/ActionLink';
import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import type { Json } from '@/lib/types';
import { LessonSlideshow } from '@/lib/ui/LessonSlideshow';
import a from '@/app/(admin)/admin.module.css';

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

  const [{ data: lesson }, { data: blocks }] = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title, description')
      .eq('id', lessonId)
      .eq('status', 'published')
      .eq('visibility', 'shared')
      .maybeSingle(),
    supabase
      .from('lesson_blocks')
      .select('id, sort_order, block_type, content')
      .eq('lesson_id', lessonId)
      .order('sort_order'),
  ]);
  if (!lesson) notFound();

  // Teachers preview a lesson exactly as their students take it:
  // answers hidden, retry and Desmos gates enforced, branches followed.
  // No progress callbacks are passed, so nothing is written to
  // lesson_progress. Managers keep review mode (free navigation, every
  // answer and branch visible) because they audit lesson content.
  const studentView = profile.role === 'teacher';

  return (
    <main className={a.container}>
      <BackLink href="/tutor/lessons">Lesson library</BackLink>
      <header className={a.header}>
        <div className={a.eyebrow}>
          {studentView ? 'Student view' : 'Tutor preview'} · Published lesson
        </div>
        <h1 className={a.h1}>{lesson.title}</h1>
        <p className={a.sub}>
          {studentView
            ? 'Work through the lesson the way your students will. Nothing you answer here is saved.'
            : 'Browse every slide with answers and feedback shown. No answers required.'}
        </p>
      </header>
      <Slideshow
        blocks={blocks ?? []}
        questionLinkHref={null}
        showCompleteButton={false}
        reviewMode={!studentView}
        calculatorStoragePrefix={`tutor-lesson-preview:${lessonId}`}
      />
    </main>
  );
}

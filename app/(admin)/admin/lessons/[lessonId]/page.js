// Admin · Lesson editor — Server shell.
//
// Loads the lesson and its blocks server-side and hands them to
// EditorClient for the interactive editing experience. Admin-only.
//
// The legacy editor at app/admin/lessons/[lessonId]/editor/page.js
// covers the same surface but in a single ~1000-line client
// component with in-component fetch. This carve-out keeps the
// fetch on the server (one round-trip, cached profile reuse) and
// scopes mutations to colocated Server Actions.

import { notFound, redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { loadAllTechniques } from '@/lib/practice/load-question-techniques';
import { EditorClient } from './EditorClient';
import {
  saveLessonBlocks,
  updateLessonMetadata,
  deleteLesson,
  addLessonTopic,
  removeLessonTopic,
  addLessonTechnique,
  removeLessonTechnique,
} from './actions';
import a from '../../../admin.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';

export default async function AdminLessonEditPage({ params }) {
  const { lessonId } = await params;

  const { profile, supabase } = await requireUser();

  if (profile.role !== 'admin') {
    if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
    if (profile.role === 'student') redirect('/dashboard');
    redirect('/');
  }

  const [{ data: lesson }, { data: blocks }, { data: topics }, { data: techniqueRows }, techniqueCatalog] = await Promise.all([
    supabase
      .from('lessons')
      .select('id, title, description, status, visibility, kind, foundation_sequence, author_id, created_at, updated_at')
      .eq('id', lessonId)
      .maybeSingle(),
    supabase
      .from('lesson_blocks')
      .select('id, sort_order, block_type, content')
      .eq('lesson_id', lessonId)
      .order('sort_order'),
    supabase
      .from('lesson_topics')
      .select('id, section, domain_name, skill_code')
      .eq('lesson_id', lessonId),
    supabase
      .from('lesson_techniques')
      .select('technique_id, technique:techniques(name)')
      .eq('lesson_id', lessonId),
    loadAllTechniques(),
  ]);
  const techniques = (techniqueRows ?? []).map((r) => {
    const t = Array.isArray(r.technique) ? r.technique[0] : r.technique;
    return { technique_id: r.technique_id, name: t?.name ?? 'Technique' };
  });

  if (!lesson) notFound();

  return (
    <main className={a.container}>
      <nav className={a.breadcrumb} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <BackLink href="/admin/lessons">Lessons</BackLink>
        <a href={`/admin/lessons/${lesson.id}/preview`} className={a.link}>
          Preview ↗
        </a>
      </nav>

      <header className={a.header}>
        <div className={a.eyebrow}>Admin · Lesson</div>
        <h1 className={a.h1}>{lesson.title || 'Untitled lesson'}</h1>
        <p className={a.sub}>
          ID <code>{lesson.id}</code> · {(blocks ?? []).length} block(s) ·{' '}
          status {lesson.status} · visibility {lesson.visibility}
        </p>
      </header>

      <EditorClient
        lesson={lesson}
        initialBlocks={blocks ?? []}
        topics={topics ?? []}
        techniques={techniques}
        techniqueCatalog={techniqueCatalog}
        actions={{
          updateMetadata: updateLessonMetadata,
          saveBlocks: saveLessonBlocks,
          deleteLesson,
          addTopic: addLessonTopic,
          removeTopic: removeLessonTopic,
          addTechnique: addLessonTechnique,
          removeTechnique: removeLessonTechnique,
        }}
      />
    </main>
  );
}

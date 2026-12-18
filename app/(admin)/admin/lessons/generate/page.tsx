// Admin · Lessons · Generate with AI — server shell.
//
// Loads the shared prompt template (stored override in
// ai_prompt_templates, else the code-side default) and mounts the
// client component with the two input areas. Generation posts to
// /api/admin/lessons/generate, which returns the draft without
// persisting it; the client shows a read-only preview with a
// feedback→revise loop, and only "Continue to editor" saves the
// lesson and opens the existing block editor.

import { authoringGuide } from '@/lib/lesson/authoringGuide.server';
import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import {
  DEFAULT_LESSON_PROMPT_TEMPLATE,
  LESSON_GEN_TEMPLATE_NAME,
} from '@/lib/admin/lessonGenPrompt';
import { buildSkillBrief, buildTechniqueBrief } from '@/lib/admin/lessonBriefPrefill';
import { loadAllTechniques } from '@/lib/practice/load-question-techniques';
import { GenerateClient } from './GenerateClient';
import a from '../../../admin.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';

interface GeneratePageProps {
  searchParams: Promise<{ skill?: string; technique?: string }>;
}

export default async function AdminLessonsGeneratePage({ searchParams }: GeneratePageProps) {
  const { profile, supabase } = await requireUser();

  if (profile.role !== 'admin') {
    if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
    if (profile.role === 'student') redirect('/dashboard');
    redirect('/');
  }

  const sp = (await searchParams) ?? {};
  const skillCode = typeof sp.skill === 'string' ? sp.skill.trim() : '';
  const techniqueId = typeof sp.technique === 'string' ? sp.technique.trim() : '';

  const [{ data: stored }, initialBrief, techniques] = await Promise.all([
    supabase
      .from('ai_prompt_templates')
      .select('template')
      .eq('name', LESSON_GEN_TEMPLATE_NAME)
      .maybeSingle(),
    // Scope-aware prefill: ?technique= wins over ?skill=; unknown ids
    // fall back to an empty brief rather than erroring.
    techniqueId
      ? buildTechniqueBrief(supabase, techniqueId)
      : skillCode
        ? buildSkillBrief(supabase, skillCode)
        : Promise.resolve(null),
    loadAllTechniques(),
  ]);

  return (
    <main className={a.container}>
      <nav className={a.breadcrumb}>
        <BackLink href="/admin/lessons">Lessons</BackLink>
      </nav>

      <header className={a.header}>
        <div className={a.eyebrow}>Admin · Lessons</div>
        <h1 className={a.h1}>Generate lesson with AI</h1>
        <p className={a.sub}>
          Describe the lesson you want — topic, audience, objectives, length,
          source material — and Claude drafts it as text sections,
          comprehension checks, video placeholders, and practice-question
          links. You&rsquo;ll get a read-only preview first: send Claude
          feedback until the draft looks right, then continue to the block
          editor. Nothing is visible to students until you publish it.
        </p>
        <a download="Studyworks-AI-Lesson-Instructions.md"
          href={'data:text/markdown;charset=utf-8;base64,' + Buffer.from(authoringGuide).toString('base64')}>
          Download the AI lesson authoring guide
        </a>
      </header>

      <GenerateClient
        initialTemplate={stored?.template ?? DEFAULT_LESSON_PROMPT_TEMPLATE}
        isCustomized={Boolean(stored)}
        initialBrief={initialBrief ?? ''}
        techniques={techniques}
        initialTechniqueIds={techniqueId && initialBrief ? [techniqueId] : []}
        scope={
          techniqueId && initialBrief
            ? { grain: 'technique', techniqueId }
            : skillCode && initialBrief
              ? { grain: 'skill', skillCode }
              : null
        }
      />
    </main>
  );
}

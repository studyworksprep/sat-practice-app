import { withAuthoringGuide, addVoiceExamples } from '@/lib/lesson/authoringGuide.server';
import { apiRoute, ok, fail } from '@/lib/api/response';
import { assertStudyworksTool, assertWriter, requireRole } from '@/lib/api/auth';
import { rateLimit } from '@/lib/api/rateLimit';
import { fetchClaudeMessages, extractToolUse } from '@/lib/admin/claude';
import { SAT_TAXONOMY } from '@/lib/practice/sat-taxonomy';
import { sanitizeQuestionHtml } from '@/lib/sanitize';
import type { QuestionHint } from '@/lib/admin/lessonGenTypes';
import {
  BLOCK_ASSIST_BETAS,
  BLOCK_ASSIST_MODEL,
  RETURN_LESSON_BLOCK_TOOL,
  buildBlockAssistSystemPrompt,
  buildBlockAssistUserMessage,
  hasAssistMaterial,
  isAssistableBlockType,
  pickAssistedBlock,
  type CompiledBlock,
} from '@/lib/lesson/blockAssist';
// Shared .mjs (also run client-side); no type declarations.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { generatedSpecToBlocks } from '@/lib/lesson/generated-spec.mjs';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
import { validateLessonBlocks } from '@/lib/lesson/lesson-validation.mjs';

// ============================================================
// POST /api/teacher/lessons/block-assist
// ============================================================
// The "AI assist" button on one block of the tutor lesson builder.
// Body: { blockType, content, request?, lesson? } — the block the tutor
// is editing, what they typed in it, an optional instruction, and a
// little lesson context. The model returns that one block as a
// LessonTemplateSpec entry; it is compiled and sanitized by the same
// pipeline as the admin generator and Import from JSON, validated, and
// returned WITHOUT a database write. The builder swaps it into the
// block and the tutor saves (or undoes) like any other edit.
//
// A route rather than a Server Action so it can carry its own
// maxDuration.
export const maxDuration = 120;

const TAXONOMY_LINES = SAT_TAXONOMY.map(
  (d) => `- ${d.name}: ${d.skills.map((s) => s.name).join(' | ')}`,
).join('\n');
const SYSTEM_PROMPT = buildBlockAssistSystemPrompt(TAXONOMY_LINES);

interface AssistBody {
  blockType?: unknown;
  content?: unknown;
  request?: unknown;
  lesson?: unknown;
}

export const POST = apiRoute(async (request: Request) => {
  // Reserve time within the 120s route limit for a controlled response.
  // All model retries and question lookups share this one deadline.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(95_000)]);
  const cancelled = () => request.signal.aborted
    ? fail('AI assist was cancelled. Your block is unchanged.', 408)
    : fail('AI assist took too long. Try again. Your block is unchanged.', 504);

  // Lesson drafting is a Studyworks tool: the same gate as the draft
  // actions (tutor/lessons/drafts/[revisionId]/actions.ts), plus admins,
  // who reach the builder's blocks through the admin editor.
  const ctx = await requireRole(['teacher', 'manager', 'admin']);
  assertWriter(ctx);
  assertStudyworksTool(ctx);

  const rl = await rateLimit(`lesson-block-assist:${ctx.user.id}`, {
    limit: 30,
    windowMs: 10 * 60_000,
  });
  if (!rl.ok) return fail('You have used AI assist a lot in the last few minutes. Try again shortly.', 429);

  let body: AssistBody;
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  if (!isAssistableBlockType(body.blockType)) return fail('AI assist is not available for this block.', 400);
  const blockType = body.blockType;
  const content =
    body.content && typeof body.content === 'object' && !Array.isArray(body.content)
      ? (body.content as Record<string, unknown>)
      : {};
  const tutorRequest = typeof body.request === 'string' ? body.request : '';
  if (!hasAssistMaterial(blockType, content, tutorRequest)) {
    return fail('Type a few words in this block, or tell the AI what you want, and try again.', 400);
  }

  const lessonIn = (body.lesson && typeof body.lesson === 'object' ? body.lesson : {}) as Record<string, unknown>;
  const userMessage = buildBlockAssistUserMessage({
    blockType,
    content,
    request: tutorRequest,
    lesson: {
      title: typeof lessonIn.title === 'string' ? lessonIn.title : '',
      description: typeof lessonIn.description === 'string' ? lessonIn.description : '',
      outline: Array.isArray(lessonIn.outline)
        ? lessonIn.outline.filter((line): line is string => typeof line === 'string')
        : [],
    },
  });

  // Fable 5.2: thinking is always on (no thinking param), forced
  // tool_choice is rejected (auto + a firm "call the tool once"), and
  // depth is set by effort. One block is routine work, so medium.
  let response;
  try {
    if (signal.aborted) return cancelled();
    response = await fetchClaudeMessages(
      {
        model: BLOCK_ASSIST_MODEL,
        max_tokens: 16000,
        output_config: { effort: 'medium' },
        fallbacks: 'default',
        system: [{ type: 'text', text: withAuthoringGuide(SYSTEM_PROMPT, 'block'), cache_control: { type: 'ephemeral' } }],
        tools: [RETURN_LESSON_BLOCK_TOOL],
        tool_choice: { type: 'auto' },
        messages: [{ role: 'user', content: await addVoiceExamples(ctx.supabase, userMessage, [lessonIn.title, lessonIn.description, tutorRequest].join(' ')) }],
      },
      { betas: BLOCK_ASSIST_BETAS, signal },
    );
  } catch (e) {
    if (signal.aborted) return cancelled();
    console.error('lessons/block-assist Claude error:', e);
    return fail('AI assist is unavailable right now. Your block was not changed.', 502);
  }

  if (response?.stop_reason === 'refusal') {
    return fail('AI assist could not help with this block. Your block was not changed.', 422);
  }
  const spec = extractToolUse(response, RETURN_LESSON_BLOCK_TOOL.name) as Record<string, unknown> | null;
  if (!spec || typeof spec.kind !== 'string') {
    return fail('AI assist did not return a block. Try again.', 502);
  }

  // Prefer the difficulty the model asked for; fall back to any
  // difficulty for the skill. pool = 'standard' keeps opt-in import
  // batches out (docs/database.md "Question pools and import batches").
  const resolveQuestion = async (hint: QuestionHint): Promise<string | null> => {
    const run = async (withDifficulty: boolean) => {
      if (signal.aborted) return null;
      let query = ctx.supabase
        .from('questions_v2')
        .select('id')
        .eq('is_published', true)
        .eq('is_broken', false)
        .eq('pool', 'standard')
        .eq('domain_name', hint.domain_name)
        .eq('skill_name', hint.skill_name);
      if (withDifficulty && hint.difficulty != null) query = query.eq('difficulty', hint.difficulty);
      const { data, error } = await query.limit(20).abortSignal(signal);
      if (error || !data || data.length === 0) return null;
      return data[Math.floor(Math.random() * data.length)].id;
    };
    return (await run(true)) ?? (hint.difficulty != null ? run(false) : null);
  };

  const mapped = (await generatedSpecToBlocks(
    { title: 'Block assist', description: 'One block', blocks: [spec] },
    { resolveQuestion, sanitizeHtml: sanitizeQuestionHtml, appendCloser: false },
  )) as { blocks: CompiledBlock[]; warnings: string[] };

  if (signal.aborted) return cancelled();
  const block = pickAssistedBlock(mapped.blocks, blockType);
  if (!block || !block.content) {
    return fail(
      blockType === 'question_link'
        ? 'No practice question matched that. Try naming the topic and how hard it should be, or pick one from the list.'
        : 'AI assist could not build this block from what was typed. Add a little more detail and try again.',
      422,
    );
  }

  const validation = validateLessonBlocks([{ ...block, id: block.id ?? 'assist' }]);
  const blocking = (validation.errors ?? []).filter(
    // One block on its own always trips the lesson-level checks.
    (issue: { code?: string }) => !['dead_end_block', 'completion_block_not_last'].includes(issue.code ?? ''),
  );
  if (blocking.length > 0) {
    return fail('AI assist produced a block that did not pass our checks. Try again.', 422);
  }

  return ok({ blockType, content: block.content });
});

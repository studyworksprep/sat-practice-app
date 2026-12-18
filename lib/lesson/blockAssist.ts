// Per-block AI assist for the tutor lesson builder
// (app/api/teacher/lessons/block-assist).
//
// The tutor types rough content into one block and presses "AI assist";
// the model returns that ONE block as a LessonTemplateSpec entry — the
// same authoring format the admin generator and Import from JSON use
// (docs/lesson-json-authoring-guide.md) — and the route compiles it with
// the shared generatedSpecToBlocks pipeline, so the assist can only
// produce what the import compiler and validateLessonBlocks accept.
//
// This module is the pure half: the prompt, the tool schema, the user
// message, and the helpers that pick and merge the compiled block.

import { isNumericCheck, withEditedNumericAnswer } from './numeric-check.mjs';

export const BLOCK_ASSIST_MODEL = 'claude-fable-5-2';

// Fable-class models can decline a request (stop_reason "refusal");
// the server-side fallback re-runs it on another model in the same call.
export const BLOCK_ASSIST_BETAS = ['server-side-fallback-2026-07-01'];

export const ASSISTABLE_BLOCK_TYPES = [
  'text',
  'check',
  'question_link',
  'desmos_interactive',
  'lesson_complete',
] as const;

export type AssistableBlockType = (typeof ASSISTABLE_BLOCK_TYPES)[number];

export function isAssistableBlockType(value: unknown): value is AssistableBlockType {
  return typeof value === 'string' && (ASSISTABLE_BLOCK_TYPES as readonly string[]).includes(value);
}

// What the tutor is told each block is called. Kept in step with
// BLOCK_KINDS in the builder so the model's voice matches the page.
const TASK_BY_TYPE: Record<AssistableBlockType, string> = {
  text:
    'an EXPLANATION slide. Return kind "text" with html: one teaching idea, written to the student ("you"), in short paragraphs. Keep the tutor\'s examples and numbers.',
  check:
    'a QUICK QUESTION the student answers inside the lesson. Return kind "raw_block" with block_type "check". Multiple choice: content { prompt, choices (4 unless the tutor gave another count), correct_index, explanation }. If the answer is a single number the student should type, use the numeric variant instead: content { prompt, input: "numeric", answer, explanation } with no choices. Wrong choices are plausible student mistakes. If the tutor asked for another try after a miss, add allow_retry: true with a hint that points at one step without giving the answer away.',
  question_link:
    'a PRACTICE QUESTION pulled from the real question bank. Return kind "question_suggestion" with domain_name and skill_name copied exactly from the taxonomy, an optional difficulty (1 easy, 2 medium, 3 hard), and a short note. You cannot write the question yourself or choose a specific one; you choose the skill and difficulty that best match what the tutor asked for.',
  desmos_interactive:
    'a GRAPHING ACTIVITY in the Desmos calculator. Return kind "desmos_enter_expression" with a short action title, instructions_html that states the task and gives the input only when modeling it (leave it for the student when testing setup), expression (what the student should enter, plain Desmos syntax such as y=2x+1), and test_values (3 to 6 x-values that tell a right answer from a likely wrong one).',
  lesson_complete:
    'the FINISH SCREEN. Return kind "raw_block" with block_type "lesson_complete" and content { html, button_label }: two short lines that name what the student can now do and when to use it. No recap list.',
};

export function buildBlockAssistSystemPrompt(taxonomyLines: string): string {
  return `You help a tutor write one block of an SAT-prep lesson. The tutor is not technical: they type rough notes into a simple form, and you turn those notes into one finished block in the Studyworks LessonTemplateSpec format by calling the \`return_lesson_block\` tool exactly once. All output goes through that tool call.

What the tutor typed is the source of truth. Keep their meaning, their examples and their numbers; fix wording, structure and math formatting, and fill in what a finished block needs (for a question, the right answer and an explanation). If their notes are thin, write the most useful version of what they were plainly going for rather than something new. If the tutor gave an instruction for you, follow it.

Work every question yourself. For a numeric question, supply a whole number, decimal or a/b fraction as the answer. Omit choices and correct_index. For multiple choice, make sure exactly one choice is correct and correct_index points at it. Vary its position.

Writing rules:
- Speak to the student as "you", in plain words and short sentences, for a high-school reader.
- HTML is simple and semantic: <p>, <ul>/<ol>/<li>, <strong>, <em>, <h3>, <table>, and <blockquote> for the one detail a student must not miss (start it with a short bold label such as "Key idea:" or "Watch out:"). No class, style or id attributes, no scripts, no images, no links.
- Math is LaTeX inside \\( ... \\) for inline and \\[ ... \\] for display, never Unicode math characters. A bare number such as 7 or -2 stays plain text. Write a dollar amount in prose as \\$9.25.
- Desmos fields (expression, expected_expression, initial_expressions) use plain calculator syntax with no delimiters.
- prompt, choices, explanation and hint on a check are plain text with inline LaTeX, not HTML.

Taxonomy for question_suggestion (copy domain and skill names exactly):
${taxonomyLines}`;
}

export const RETURN_LESSON_BLOCK_TOOL = {
  name: 'return_lesson_block',
  description:
    'Return the finished block as one LessonTemplateSpec entry. Call exactly once. Strings may contain single-backslash LaTeX such as \\( x \\).',
  input_schema: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['text', 'raw_block', 'desmos_enter_expression', 'question_suggestion'],
      },
      html: { type: 'string', description: 'text: the slide body as clean HTML.' },
      block_type: {
        type: 'string',
        enum: ['check', 'lesson_complete'],
        description: 'raw_block: which block the content object is for.',
      },
      content: {
        type: 'object',
        description:
          'raw_block: check { prompt, choices, correct_index, explanation, allow_retry?, hint? } or numeric check { prompt, input: "numeric", answer, explanation }, or lesson_complete { html, button_label }.',
      },
      title: { type: 'string', description: 'desmos_enter_expression: short action title.' },
      instructions_html: {
        type: 'string',
        description: 'desmos_enter_expression: what to type and what to look at.',
      },
      expression: {
        type: 'string',
        description: 'desmos_enter_expression: what the student should enter, plain Desmos syntax.',
      },
      test_values: {
        type: 'array',
        items: { type: 'number' },
        description: 'desmos_enter_expression: 3-6 x-values used to check the entry.',
      },
      domain_name: { type: 'string', description: 'question_suggestion: exact taxonomy domain.' },
      skill_name: { type: 'string', description: 'question_suggestion: exact taxonomy skill.' },
      difficulty: { type: 'integer', description: 'question_suggestion: 1 easy, 2 medium, 3 hard.' },
      note: { type: 'string', description: 'question_suggestion: why this skill fits.' },
    },
    required: ['kind'],
  },
} as const;

type Json = Record<string, unknown>;

export interface AssistLessonContext {
  title?: string;
  description?: string;
  /** One line per neighbouring block, in lesson order. */
  outline?: string[];
}

// Reduce HTML to the words the tutor typed. The model does not need the
// tags to understand a draft, and stripping them keeps a pasted <script>
// out of the prompt.
export function plainText(value: unknown, max = 4000): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<\/(p|li|h[1-6]|div|tr|blockquote)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&rsquo;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

// The tutor's input for one block, as labelled lines the model can read.
export function describeTutorInput(blockType: AssistableBlockType, content: Json): string {
  const lines: string[] = [];
  const add = (label: string, value: unknown) => {
    const text = typeof value === 'number' ? String(value) : plainText(value);
    if (text) lines.push(`${label}: ${text}`);
  };

  if (blockType === 'text' || blockType === 'lesson_complete') {
    add(blockType === 'text' ? 'Slide text' : 'Closing message', content.html);
    if (blockType === 'lesson_complete') add('Button label', content.button_label);
  } else if (blockType === 'check') {
    add('Question', content.prompt);
    if (content.input === 'numeric') {
      lines.push('Answer type: the student types a number');
      add('Correct answer', content.answer);
    } else {
      const choices = Array.isArray(content.choices) ? content.choices : [];
      choices.forEach((choice, i) => {
        const marker = i === content.correct_index ? ' (marked correct)' : '';
        add(`Choice ${String.fromCharCode(65 + i)}${marker}`, choice);
      });
    }
    add('Explanation shown after answering', content.explanation);
    if (content.allow_retry) {
      lines.push('The student may try again after a wrong answer.');
      add('Hint after a wrong answer', content.hint);
    }
  } else if (blockType === 'desmos_interactive') {
    add('Activity title', content.title);
    add('Instructions', content.instructions_html);
    const validation = (content.validation ?? {}) as Json;
    const expected = Array.isArray(validation.expected) ? validation.expected[0] : undefined;
    add('What the student should type', expected);
  }
  return lines.join('\n');
}

export function buildBlockAssistUserMessage(input: {
  blockType: AssistableBlockType;
  content: Json;
  request?: string;
  lesson?: AssistLessonContext;
}): string {
  const typed = describeTutorInput(input.blockType, input.content);
  const request = plainText(input.request, 1500);
  const lesson = input.lesson ?? {};
  const outline = (lesson.outline ?? []).slice(0, 40).map((line) => `- ${plainText(line, 160)}`);

  return [
    `Write ${TASK_BY_TYPE[input.blockType]}`,
    '',
    `Lesson title: ${plainText(lesson.title, 200) || '(untitled)'}`,
    lesson.description ? `Lesson description: ${plainText(lesson.description, 400)}` : '',
    outline.length > 0 ? `Other blocks in this lesson, in order:\n${outline.join('\n')}` : '',
    '',
    typed ? `What the tutor typed in this block:\n${typed}` : 'The tutor has not typed anything in this block yet.',
    request ? `\nThe tutor's instruction to you:\n${request}` : '',
    '',
    'Call return_lesson_block once with the finished block.',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

// The tutor must give the model something to work from: words in the
// block, or an instruction.
export function hasAssistMaterial(blockType: AssistableBlockType, content: Json, request?: string): boolean {
  return Boolean(plainText(request) || describeTutorInput(blockType, withoutStarterText(blockType, content)));
}

// Starter text a new block arrives with ("New check question", "Choice
// A") is not something the tutor typed.
const STARTER_STRINGS = new Set([
  'New text block',
  'New check question',
  'Choice A',
  'Choice B',
  'New Desmos Interaction',
  'Type y=x into Desmos.',
  'y=x',
  'Complete Lesson',
  "You've completed the lesson. Great work!",
]);

function withoutStarterText(blockType: AssistableBlockType, content: Json): Json {
  const clean = (value: unknown) => (STARTER_STRINGS.has(plainText(value)) ? '' : value);
  const next: Json = { ...content };
  for (const key of ['html', 'prompt', 'title', 'instructions_html', 'button_label', 'explanation', 'hint']) {
    if (key in next) next[key] = clean(next[key]);
  }
  if (Array.isArray(next.choices)) next.choices = next.choices.map(clean);
  if (blockType === 'desmos_interactive' && next.validation && typeof next.validation === 'object') {
    const validation = next.validation as Json;
    next.validation = {
      ...validation,
      expected: Array.isArray(validation.expected) ? validation.expected.map(clean) : validation.expected,
    };
  }
  return next;
}

export interface CompiledBlock {
  id?: string;
  block_type?: string;
  content?: Json;
}

// One block of the type the tutor asked for, or null. A question
// suggestion that matched nothing in the bank compiles to a text note,
// which is not the block the tutor asked for.
export function pickAssistedBlock(blocks: CompiledBlock[], blockType: AssistableBlockType): CompiledBlock | null {
  return (blocks ?? []).find((block) => block?.block_type === blockType) ?? null;
}

// Settings the simple form does not show but a block may carry: its
// identity, a shared prompt, a calculator or figure, and where it sits
// in a branch or workflow. The assist rewrites the words, not these.
const KEPT_KEYS = [
  'id',
  'shared_prompt',
  'calculator',
  'figure',
  'on_correct_block_id',
  'on_incorrect_block_id',
  'rejoin_at_block_id',
  'workflow_id',
  'step_index',
  'total_steps',
  'inherit_from_previous_workflow_desmos',
];

export function mergeAssistedContent(previous: Json, assisted: Json): Json {
  // Hidden grading rules are authored in the advanced editor. Keep them
  // only when the model has retained the same numeric answer.
  const next: Json = isNumericCheck(assisted)
    ? withEditedNumericAnswer(assisted, assisted.answer, previous)
    : { ...assisted };
  for (const key of KEPT_KEYS) {
    if (previous[key] !== undefined) next[key] = previous[key];
    else delete next[key];
  }
  // A check that branches cannot also be a retry gate.
  if (next.on_correct_block_id || next.on_incorrect_block_id) {
    delete next.allow_retry;
    delete next.hint;
    delete next.solution;
  }
  return next;
}

// The builder replaces rather than mutates block content. Keep the exact
// snapshot a suggestion was based on and never apply it to newer edits.
export function applyBlockAssistSuggestion(current: Json, suggestion: { base: Json; suggested: Json }) {
  if (current !== suggestion.base) return null;
  return { previous: current, applied: suggestion.suggested };
}

export function undoBlockAssistSuggestion(current: Json, change: { previous: Json; applied: Json }) {
  return current === change.applied ? change.previous : null;
}

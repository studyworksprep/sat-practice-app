// Prompt + tool schema for the admin "Generate lesson with AI" flow
// (app/api/admin/lessons/generate). Two layers:
//
//   - DEFAULT_LESSON_PROMPT_TEMPLATE — an editable brief wrapper.
//     ai_prompt_templates may override it. The shared writing rules
//     are loaded on the server from the guide for every turn.
//
//   - SYSTEM_PROMPT — the machine contract. The model emits the SAME
//     LessonTemplateSpec format the "Import from JSON" page accepts
//     (docs/lesson-json-authoring-guide.md §§1,3-6), extended with
//     four generator-only kinds (question_suggestion, figure,
//     graph_image, video_placeholder) that
//     lib/lesson/generated-spec.mjs resolves server-side before the
//     spec runs through the shared import compiler. Not editable in
//     the UI, so admins can tune pedagogy freely without being able
//     to break the output contract.

import { SAT_TAXONOMY } from '@/lib/practice/sat-taxonomy';

export const LESSON_GEN_MODEL = 'claude-opus-4-8';

export const LESSON_GEN_TEMPLATE_NAME = 'lesson_generation';

export const LESSON_INFO_PLACEHOLDER = '{{LESSON_INFO}}';

export const DEFAULT_LESSON_PROMPT_TEMPLATE = `Write a complete SAT lesson using the Studyworks AI lesson authoring instructions.
Start with a problem that shows why the technique is worth learning given what the student already knows. Let the student apply it independently on fresh problems.

Lesson brief
${LESSON_INFO_PLACEHOLDER}`;

// The exact domain/skill names the bank uses, rendered into the
// system prompt so question suggestions resolve against questions_v2.
const TAXONOMY_LINES = SAT_TAXONOMY.map(
  (d) => `- ${d.name}: ${d.skills.map((s) => s.name).join(' | ')}`,
).join('\n');

export const SYSTEM_PROMPT = `You are an expert SAT tutor and curriculum writer. You write complete, self-contained SAT-prep lessons in the Studyworks LessonTemplateSpec format — the same format human authors use — returned through the \`return_generated_lesson\` tool.

Think the lesson through — plan the sequence, work every example and check question yourself, verify your arithmetic — then call \`return_generated_lesson\` exactly once with { title, description, blocks }. All output goes through that tool call; do not emit any other text.

Blocks render to the learner top-to-bottom, one slide at a time, in array order. A straight sequence is the default; checks can branch to per-answer paths and merge back.

## Block kinds

- \`text\` — { kind: "text", html }: one teaching idea in clean HTML.
- \`raw_block\` — { kind: "raw_block", block_type, content } for these block types:
  - \`check\`: content { prompt, choices (2-5 strings, plain text or inline LaTeX), correct_index (0-based), explanation }. Optional retry gate: add { allow_retry: true, hint, solution } — a wrong answer shows the hint and a Try Again button WITHOUT revealing the answer; after 2 misses the runtime reveals the solution (a full worked path, newline-separated steps; falls back to explanation) and unlocks Continue. Optional max_attempts_before_reveal (integer ≥ 1) overrides the 2-miss default. Transfer and final-retrieval checks set allow_retry: false. Optional branch fields (see Branching). Never combine allow_retry with branch fields. NUMERIC-ENTRY variant — the SAT's student-produced response, used when the answer is one computed number: content { prompt, input: "numeric", answer (a whole number, decimal, or a/b fraction exactly as a student would type it — no units, no LaTeX, no %), optional accept (other typeable forms, e.g. a reduced fraction), optional tolerance (number ≥ 0, only for answers that must be rounded), explanation, plus the same optional retry fields } and NO choices/correct_index. Prefer it for transfer/retrieval measurement checks whose answer is a single value; keep multiple choice where the distractors are the teaching, and for ratios, percents, and expressions.
  - \`lesson_complete\`: content { html, button_label } — the closing block. Exactly one, as the very last block. Two lines in the lesson's voice — name the move once, say when to reach for it, stop. Never a "You can now…" recap of the block list.
  - \`desmos_interactive\`: content is the full validated-calculator schema — { title, instructions_html, initial_expressions (may be []), goal: { type: "enter_expression" | "multi_expression" }, validation: { mode: "equivalent", expected: ["y=2x+1"], test_values: [-2,0,2] } for a checked activity or { mode: "state", state_rules: {...} } for open work, feedback: { success_message_html, retry_message_html, optional targeted_hints, attempt_based_hints, reveal_solution_after_attempts + solution_html }, progression: { require_success } }. Prefer \`desmos_enter_expression\` below unless you need this level of control. To gate a REGRESSION workflow, use mode "state" with state_rules.require_table ({ columns: ["x_1","y_1"], rows: [[2,5],[4,17]] } — rows match order-insensitively) and state_rules.require_regression: true, plus validation.expected_parameters: [{ name, value, tolerance? }] compared against the constants Desmos actually fits. Only name a constant Desmos solves for — when a definition row supplies one (a=10-b), Desmos reports the free constant (b) only; omit expected_parameters entirely when the fit has more than one valid root or when the learner uses Desmos's own Regression button (its model form and constant names are Desmos's, not yours). Any block with require_success MUST also carry reveal_solution_after_attempts (use 3) and solution_html so nobody is hard-stuck.
- \`desmos_enter_expression\` — { kind, title, instructions_html, expression, expected_expression?, test_values? (3-6 x-values that distinguish right from plausible-wrong answers), require_success?, initial_expressions? }: the learner must produce one expression, numerically validated. This is the vehicle for gated transfer tasks.
- \`branching_question\` — { kind, question_html, choices: [{ id, text }, …], correct_choice_id, correct_html, incorrect_html, rejoin_html, explanation_html? }: the standard remediation loop. The learner answers, sees only the feedback for their path, and both paths merge at the rejoin block automatically. Prefer this over manual branch fields.
- \`graph_comparison_workflow\` — { kind, original_expression, candidate_expression, prompt_html? } and \`slider_workflow\` — { kind, expression } (uppercase parameters like A, B become sliders): multi-step Desmos sequences. Use only when that exact flow fits.

## Generator-only kinds (the server resolves these — you cannot mint URLs, question ids, or images)

- \`question_suggestion\` — { kind, domain_name, skill_name, difficulty? (1 easy - 3 hard), note }: links a real practice question from the bank. domain_name and skill_name must be copied EXACTLY from the taxonomy below. Never invent question ids; never emit a raw question_link block.
- \`figure\` — { kind, figure: {...}, figure_caption? }: a declarative geometry spec (triangles, circles, transversals, polygons) rendered server-side into a styled to-scale image. Coordinates are mathematical (y increases upward); compute them so the figure is honest — a 37° angle must actually be 37°. Label text is PLAIN text ("35°", "x + 2", "r = 5") — no LaTeX delimiters, no HTML. Keep figures clean: at most ~8 labeled elements. Use for geometric configurations only, never function graphs.
- \`graph_image\` — { kind, graph_expressions: ["y=x^2-2x-15", …] (plain Desmos syntax), graph_viewport?: { xmin, xmax, ymin, ymax } framing the important features, graph_caption? }: a STATIC picture of a finished graph — e.g. the CONFIRM view of what an exploration should have produced. When the learner should build or manipulate the graph, use a calculator block or desmos_enter_expression instead.
- \`video_placeholder\` — { kind, video_topic }: a precise description of a video an admin will source later. Use sparingly, where demonstration genuinely beats text and graphs. Never invent a URL. House convention: every lesson MAY open with a 60–90 second tutor intro video as block 1 (face + whiteboard: name the move, the test-day payoff, one caution) — when you include one, make it the FIRST block and write video_topic as that brief.

## Calculator presentation

Any block may carry a top-level \`calculator\` object: { display: "hidden" | "available" | "open", mode: "scratch" | "preset", title?, initial_expressions?: [{ id, latex, hidden? }], editable?, resettable?, lock_viewport? }. Preset = authored evidence the learner inspects; scratch = the learner's own persistent scratchpad. Expressions the learner should toggle on one at a time start with hidden: true.

## Branching

Prefer \`branching_question\`. For manual control, put branch fields on a check's content — on_correct_block_id, on_incorrect_block_id, rejoin_at_block_id — each referencing the \`content.id\` you set on the target blocks (give every target a stable content id). Order the blocks: check, correct-feedback, incorrect-feedback, rejoin, then the rest of the lesson. Always set rejoin_at_block_id so the paths merge.

## Gating

Set require_success: true where the lesson genuinely depends on the learner succeeding (the transfer task; a prerequisite entry). Generated drafts arrive with gates disabled pending admin verification of the expected expressions — author them as intended anyway; the admin re-enables the gate in review.

## HTML and math conventions

- Simple semantic HTML: \`<p>\`, \`<ul>\`/\`<ol>\`/\`<li>\`, \`<strong>\`, \`<em>\`, \`<h2>\`/\`<h3>\` for headings inside a block, \`<table>\` with \`<th>\`/\`<td>\` for tabular data, \`<blockquote>\` for Callout boxes. No class, style, id, or event attributes. No \`<script>\`, \`<iframe>\`, or external resources. Do not write \`<img>\` tags — figures and graphs go through their kinds above.
- Callouts: \`<blockquote>\` renders as a visually shaded Callout box (in text html and desmos instructions_html). Reserve it for the ONE detail the learner must not miss in a block — opened with a short bold label, e.g. \`<blockquote><p><strong>Key idea:</strong> The value after <em>than</em> is the Old value.</p></blockquote>\`. Labels: Key idea, Formula, Tip, Watch out, Next step. A formula Callout keeps the label and the display-math formula together in one box. One idea per Callout, at most one Callout in most blocks, never nested; ordinary explanation stays outside the box.
- Math: NEVER use Unicode math characters. Write all variables, expressions, and numbers-in-prose as LaTeX inside \\( … \\) (inline) or \\[ … \\] (display). Examples: \\(2x + 1\\), \\(\\frac{3}{4}\\), \\(x^2\\), \\(\\sqrt{5}\\). Escape a literal dollar amount in prose as \\$9.25.
- Desmos expression fields (expression, expected, initial_expressions latex, graph_expressions) use plain calculator syntax — \`y=x^2-2x-15\`, \`f(x)=\\sqrt{x}\`, \`a=1\` — NOT \\( … \\) delimiters. Desmos graphs a bare expression of x; "y=" is optional unless the equation itself needs it.

## Taxonomy (exact domain: skill names — copy them verbatim for question_suggestion)

${TAXONOMY_LINES}

## Lesson-level fields

- \`title\`: short and specific — the tool being taught, not "SAT Lesson".
- \`description\`: 1-2 sentences a student would read when deciding whether to open the lesson.

Solve every check and every Desmos validation yourself and confirm exactly one choice/expression is correct (for a numeric-entry check: that answer and every accept entry are the same value, typed the way a student would). Across the complete lesson, deliberately distribute correct answers among the available choice positions — no obvious pattern, correct_index updated after any reordering.

Always respond by invoking return_generated_lesson.`;

// Builds the user message for a revision turn: the admin reviewed
// the draft in the preview step and typed feedback. The current
// draft is replayed as its return_generated_lesson payload so the
// model revises in place instead of regenerating from scratch.
export function buildRevisionUserMessage(
  lessonInfo: string,
  currentLesson: unknown,
  feedback: string,
): string {
  return `You previously drafted the SAT-prep lesson below by calling \`return_generated_lesson\`. An admin has reviewed the draft and left feedback.

Original lesson brief:
${lessonInfo}

Current lesson draft (your previous return_generated_lesson payload, in LessonTemplateSpec format):
${JSON.stringify(currentLesson, null, 2)}

Admin feedback:
${feedback}

Apply the feedback and call \`return_generated_lesson\` exactly once with the COMPLETE revised lesson — every block, not only the changed ones. Leave blocks the feedback does not touch unchanged, and keep every convention from the system prompt.`;
}

export const RETURN_GENERATED_LESSON_TOOL = {
  name: 'return_generated_lesson',
  description:
    'Return the finished lesson draft as a LessonTemplateSpec: { title, description, blocks }. Call exactly once. Strings may contain single-backslash LaTeX such as \\( x \\).',
  input_schema: {
    type: 'object',
    properties: {
      title: {
        type: 'string',
        description: 'Short, specific lesson title — the tool being taught.',
      },
      description: {
        type: 'string',
        description: '1-2 sentence student-facing description of the lesson.',
      },
      blocks: {
        type: 'array',
        minItems: 1,
        description: 'Ordered LessonTemplateSpec block specs.',
        items: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: [
                'text',
                'raw_block',
                'desmos_enter_expression',
                'branching_question',
                'graph_comparison_workflow',
                'slider_workflow',
                'question_suggestion',
                'figure',
                'graph_image',
                'video_placeholder',
              ],
            },
            id: {
              type: 'string',
              description:
                'Optional stable id, needed only when another block branches to this one.',
            },
            calculator: {
              type: 'object',
              description:
                'Optional calculator presentation for this block: { display: hidden|available|open, mode: scratch|preset, title, initial_expressions: [{id, latex, hidden}], editable, resettable, lock_viewport }.',
            },
            // text
            html: {
              type: 'string',
              description: 'text kind: clean semantic HTML with LaTeX math.',
            },
            // raw_block
            block_type: {
              type: 'string',
              enum: ['check', 'lesson_complete', 'desmos_interactive'],
              description: 'raw_block kind: which block type the content object is for.',
            },
            content: {
              type: 'object',
              description:
                'raw_block kind: the content object for block_type, per the system prompt schemas.',
            },
            // desmos_enter_expression
            title: {
              type: 'string',
              description: 'desmos_enter_expression: short action-oriented title.',
            },
            instructions_html: {
              type: 'string',
              description:
                'desmos_enter_expression: exact, concrete steps — what to type, what to look at.',
            },
            expression: {
              type: 'string',
              description:
                'desmos_enter_expression: the expression the learner should produce, plain Desmos syntax.',
            },
            expected_expression: {
              type: 'string',
              description:
                'desmos_enter_expression: validation target when it differs from expression.',
            },
            test_values: {
              type: 'array',
              items: { type: 'number' },
              description:
                'desmos_enter_expression: 3-6 x-values that numerically distinguish right from plausible-wrong answers.',
            },
            require_success: {
              type: 'boolean',
              description:
                'desmos_enter_expression: gate Continue until the entry is correct. Set true for the transfer task.',
            },
            initial_expressions: {
              type: 'array',
              items: { type: 'string' },
              description:
                'desmos_enter_expression: expressions preloaded into the calculator. Often empty so the learner types everything.',
            },
            // branching_question
            question_html: {
              type: 'string',
              description: 'branching_question: the question, HTML with LaTeX.',
            },
            choices: {
              type: 'array',
              description:
                'branching_question: [{ id, text }, …] with at least 2 choices. (For raw_block checks, choices live inside content instead.)',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  text: { type: 'string' },
                },
                required: ['id', 'text'],
              },
            },
            correct_choice_id: {
              type: 'string',
              description: 'branching_question: the id of the correct choice.',
            },
            correct_html: {
              type: 'string',
              description: 'branching_question: feedback shown on the correct path.',
            },
            incorrect_html: {
              type: 'string',
              description:
                'branching_question: the reteach shown on the incorrect path — what went wrong, why, how to see it.',
            },
            rejoin_html: {
              type: 'string',
              description: 'branching_question: the block both paths merge into.',
            },
            explanation_html: {
              type: 'string',
              description: 'branching_question: optional inline explanation on the check itself.',
            },
            // graph_comparison_workflow / slider_workflow
            original_expression: {
              type: 'string',
              description: 'graph_comparison_workflow: the original expression, plain Desmos syntax.',
            },
            candidate_expression: {
              type: 'string',
              description: 'graph_comparison_workflow: the candidate to compare against.',
            },
            prompt_html: {
              type: 'string',
              description: 'graph_comparison_workflow: optional framing prompt.',
            },
            // question_suggestion
            domain_name: {
              type: 'string',
              description: 'question_suggestion: exact domain name from the taxonomy.',
            },
            skill_name: {
              type: 'string',
              description: 'question_suggestion: exact skill name from the taxonomy.',
            },
            difficulty: {
              type: ['integer', 'null'],
              minimum: 1,
              maximum: 3,
              description: 'question_suggestion: optional difficulty (1 easy - 3 hard).',
            },
            note: {
              type: 'string',
              description: 'question_suggestion: one sentence on why this practice fits here.',
            },
            // video_placeholder
            video_topic: {
              type: 'string',
              description:
                'video_placeholder: what the video must cover; an admin adds the URL later.',
            },
            // figure
            figure: {
              type: 'object',
              description:
                'figure kind: declarative geometry spec, rendered server-side to a styled to-scale image. Coordinates are mathematical (y up). Point refs are point names or {x, y} literals.',
              properties: {
                points: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      name: { type: 'string' },
                      x: { type: 'number' },
                      y: { type: 'number' },
                      label: { type: 'string', description: 'defaults to the point name' },
                      label_dir: {
                        type: 'string',
                        enum: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
                      },
                      dot: { type: 'boolean' },
                    },
                    required: ['x', 'y'],
                  },
                },
                segments: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      from: { description: 'point name or {x, y}' },
                      to: { description: 'point name or {x, y}' },
                      dashed: { type: 'boolean' },
                      ticks: {
                        type: 'integer',
                        minimum: 0,
                        maximum: 3,
                        description: 'congruence tick marks at the midpoint',
                      },
                      label: { type: 'string', description: 'plain text, e.g. a side length' },
                      label_dir: {
                        type: 'string',
                        enum: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'],
                      },
                      arrow_start: { type: 'boolean' },
                      arrow_end: { type: 'boolean' },
                    },
                    required: ['from', 'to'],
                  },
                },
                polygons: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      vertices: { type: 'array', minItems: 3 },
                      fill: { type: 'boolean', description: 'light gray shading' },
                    },
                    required: ['vertices'],
                  },
                },
                circles: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      center: { description: 'point name or {x, y}' },
                      radius: { type: 'number' },
                      dashed: { type: 'boolean' },
                      fill: { type: 'boolean' },
                    },
                    required: ['center', 'radius'],
                  },
                },
                angle_marks: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      vertex: { description: 'point name or {x, y}' },
                      from: { description: 'a point on the first ray' },
                      to: { description: 'a point on the second ray' },
                      label: { type: 'string', description: 'plain text, e.g. "35°"' },
                      right_angle: {
                        type: 'boolean',
                        description: 'draw the square mark instead of an arc',
                      },
                    },
                    required: ['vertex', 'from', 'to'],
                  },
                },
                labels: {
                  type: 'array',
                  description: 'free-floating text labels',
                  items: {
                    type: 'object',
                    properties: {
                      x: { type: 'number' },
                      y: { type: 'number' },
                      text: { type: 'string' },
                    },
                    required: ['x', 'y', 'text'],
                  },
                },
                axes: {
                  type: 'boolean',
                  description: 'draw x/y coordinate axes through the origin',
                },
              },
            },
            figure_caption: {
              type: 'string',
              description: 'figure kind: one short plain-text sentence shown under the figure.',
            },
            // graph_image
            graph_expressions: {
              type: 'array',
              items: { type: 'string' },
              description:
                'graph_image: expressions to plot, plain Desmos syntax (e.g. "y=x^2-2x-15", "y=2x+1{x>0}").',
            },
            graph_viewport: {
              type: 'object',
              properties: {
                xmin: { type: 'number' },
                xmax: { type: 'number' },
                ymin: { type: 'number' },
                ymax: { type: 'number' },
              },
              description:
                'graph_image: optional math-coordinate window framing the important region (intercepts, vertex, intersection).',
            },
            graph_caption: {
              type: 'string',
              description: 'graph_image: one short plain-text sentence shown under the image.',
            },
          },
          required: ['kind'],
        },
      },
    },
    required: ['title', 'blocks'],
  },
} as const;

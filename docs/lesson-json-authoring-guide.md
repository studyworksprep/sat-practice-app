# Lesson JSON Authoring Guide (Import From JSON)

> **Status: Living document.** Last verified: 2026-12-15 (tutor builder parity note); spec format last verified 2026-09-06 against
> `lib/lesson/lesson-validation.mjs`, `lib/lesson/lesson-lint.mjs` and the
> improvement plan's ledger (`lesson-improvement-plan-2026-08.md`): the
> Phase 1 check mechanics (§2d, §3b), the Phase 2 item-quality rules the
> linter enforces (§2d, §2e), the Phase 3 medium conventions (§3a intro
> card, §3b video, §3e figures, §3f, §3g) and the Phase 6 house voice
> (§2c) are all in this document. The spec format is also the AI
> generation contract (`lib/admin/lessonGenPrompt.ts`).

> **Re-importing a lesson students have started (2026-09-06).** Import
> in *replace* mode keeps a block's database id when the new block is
> recognisably the same one: the same `id` on the block (or in
> `content.id`), or, for blocks without an id, the same prompt / title /
> html text. Student progress is keyed on those ids, so give every
> `check` and `desmos_interactive` block a stable `id` and keep it across
> revisions — rewording a check that has no `id` gives it a new identity
> and drops students' recorded answers on it (§6).

This document tells you exactly how to produce a JSON "LessonTemplateSpec"
that the Studyworks admin **Lessons → Import from JSON** page accepts and
compiles into a fully functional lesson. Follow it literally.

The importer is the source of truth: `lib/lesson/template-import.mjs`
(parser/compiler) + `lib/lesson/lesson-validation.mjs` (validator). On
import, errors block the import; warnings do not.

> Related: **Lessons → Generate with AI** (`/admin/lessons/generate`)
> drafts a lesson from a free-form brief — and since 2026-07-27 it
> emits this SAME LessonTemplateSpec format and compiles through the
> same importer. `lib/lesson/generated-spec.mjs` first resolves four
> generator-only kinds the model needs because it cannot mint URLs,
> UUIDs, or images (`question_suggestion` → a real `question_link`;
> `figure` → a server-rendered image; `graph_image` → a
> browser-rendered image; `video_placeholder` → an empty video block),
> then runs `compileLessonTemplateSpec` and the same
> `validateLessonBlocks` gate before the preview/save step. Everything
> in this guide — including §2's instructional standard, retry checks,
> branching, and calculator presentation — applies to generated
> lessons too. One safety difference: AI-authored `require_success`
> gates arrive **disabled**, with a draft warning listing them, and
> are re-enabled by the reviewing admin after verifying the expected
> expressions.

> Related: **the tutor lesson builder** (`/tutor/lessons/drafts/[id]`) hides this
> format behind plain forms, and its per-block **AI assist**
> (`/api/teacher/lessons/block-assist`, `lib/lesson/blockAssist.ts`) asks the
> model for one block as a spec entry (`text`, a `check` or `lesson_complete`
> `raw_block`, `desmos_enter_expression`, or `question_suggestion`) and runs
> it through the same compiler and validator. Review the result and choose
> **Apply suggestion** to replace the block. If you edit the block while waiting
> or reviewing, generate a fresh suggestion. **Save draft** stores the lesson
> title, summary, and blocks together; a failed save leaves the last saved
> version intact.
>
> **Tutor builder covers the full format without showing it (2026-12-15).**
> A tutor can design anything in this guide from the builder, and the
> builder never shows a stored field name, code or JSON. Each control is
> a plain question with its own instructions: the calculator on ordinary
> slides (`CalculatorFields.tsx`, §3e), a picture beside the slide with
> upload (`PinnedImage.tsx`, §3f), a worked solution on retry checks, and
> the whole graphing activity setup (`GraphingSetup.tsx`: starter
> examples, starting graph, how the answer is checked, calculator rules,
> hints, and activities over several slides). When you add a setting to
> the format, add its plain-language control there too; do not send
> tutors to raw JSON. Regression gates (§3g) have no control yet and are
> carried through untouched. The advanced editor (`?advanced=1`: block
> ids, lesson type, raw block JSON) stays limited to managers, and JSON
> import stays on the admin pages.

> **Lesson revision standard (2026-11-11).** Use
> [Lesson revision guidelines](lesson-revision-guidelines.md) for the
> progression, pacing, and feedback established in Solving Equations by
> Graphing. The sections below define the supported authoring format.

---

## 1. Output format

Produce **one JSON object** and nothing else:

```json
{
  "title": "Lesson title",
  "description": "One sentence describing the lesson.",
  "blocks": [ /* ordered array of block specs */ ]
}
```

- `title` and `description` are recommended (missing → warning, not error).
- `blocks` is required and must be a non-empty array.
- **The spec carries no skill or pattern tag.** A lesson's scope
  (section, domain, `skill_code`, pattern) is set after import in the
  admin editor's Topics panel (`lesson_topics`), and the platform depends
  on it: the end-of-lesson "Practice this now" drill and the two-day
  retrieval item both resolve through the lesson's skill or pattern, so
  an untagged lesson shows no practice button and never comes back for
  review. Tag every lesson before publishing it (§8).
- Blocks render to the learner **top-to-bottom, one slide at a time**, in
  array order. A straight sequence is the default; questions can branch to
  per-answer paths and merge back (see §5).

Each entry in `blocks` is an object with a `kind` field that selects how it
compiles. The kinds below are the only ones allowed.

---

## 2. Instructional quality standard

A lesson should teach **one specific, reusable tool beneath an official SAT
skill**. It is not a chapter summary and should not try to introduce every
mathematically related idea. Define the tool narrowly enough that a learner
can recognize when to use it, carry it out, handle common variations, and
retrieve the process later without being prompted.

### 2a. Start with a tool-level objective

Before writing blocks, complete this sentence:

> By the end of this lesson, the learner can **[use a specific tool]** to
> **[solve or answer a specific class of SAT questions]**, including
> **[the most important variations]**.

Keep every block in service of that objective. Do not introduce adjacent
concepts merely because they are mathematically connected. For example, a
lesson about solving equations with x-intercepts does not need function
notation or a general treatment of functions.

Apply a relevance test to every explanation and check: what does the
learner need this for when using the tool, handling a likely variation,
or remembering the process? Include conceptual detail when it serves one
of those purposes. Avoid teaching or testing the manual technique that
the tool is intended to replace. For Graph Match, briefly introduce
\(f(g(x))\), show that Desmos can graph it directly, and assess graph
comparison. A separate quiz on composition order or hand substitution
does not help the learner carry out that tool.

Plan the lesson around:

- the exact student action or decision being taught;
- the prerequisite ideas the student must already know;
- two to four realistic variations or failure points;
- the evidence that will show the learner can use the tool independently.

### 2b. Use this learning sequence

For a full strategy lesson, use this sequence as the default. Combine steps
only when the content is genuinely simple.

1. **Invite a short attempt.** Start with a question that shows why the
   method helps. Keep the attempt ungraded and let the learner continue
   with partial work. First try the question with ordinary algebra, a basic
   calculator, and any shortcuts its choices permit. Choose an obstacle
   the taught method actually removes; avoid an opening whose direct
   solution is easier than the proposed tool. See the opening-selection
   checks in the [lesson revision guidelines](lesson-revision-guidelines.md).
2. **Explain the purpose.** Connect the opening difficulty to the method.
   Explain why an easier example helps the learner see what to do.
3. **Teach the simplest useful instance.** Give the minimum explanation
   needed for the action, then let the learner perform it and read the
   result. Give substantial explanations their own cards with the
   calculator hidden.
4. **State a short repeatable process.** Name the method and include only
   the steps needed to obtain a valid answer.
5. **Vary one feature at a time.** Examples include a different variable,
   exact versus decimal answers, one/two/no solutions, restrictions, or a
   requested intermediate quantity. Explain how the variation connects to
   the familiar procedure and check it after teaching it. An informational
   transition must make sense before the next question is shown: introduce
   the general idea, then put the example's definitions, values, and task
   on its activity card. Show a specific problem alongside any worked
   explanation of it. Check whether the learner can apply the tool to the
   variation; avoid a separate concept quiz unless that knowledge is
   needed to use or retain the tool.
6. **Return to the opening question.** Invite the learner to use the method
   and choose the setup. Give targeted help after an attempt.
7. **Require transfer.** Give fresh applications that require the learner
   to choose and carry out the method.
8. **Retrieve and practice independently.** Ask for a short recall of the
   method, then finish with independent questions and a brief sign-off.

This order matters. A knowledge check must never depend on information that
appears only after the check. A learner should be able to answer from a
guided exploration, a definition already provided, or a process already
modeled.

### 2c. Write for learning, not for a textbook

- Use direct, conversational language: “Click both intercepts” is better
  than “Identify all points at which the relation intersects the abscissa.”
- Address the learner as “you” and use short paragraphs and sentences.
- Introduce one new idea per slide. Break long explanations into a sequence
  of explanation, action, and check blocks. Hide the calculator on
  explanation cards unless the explanation needs the visible graph.
- Alternate the block kinds. Three or more text blocks in a row is a
  lecture; three or more checks in a row is a quiz. The linter reports
  both runs (`lint_text_run`, `lint_check_run`) — put an explanation,
  exploration or worked example between them.
- When one sentence, formula, tip, warning, or transition is the detail the
  learner must not miss, isolate it in one **Callout** box (see §3a) instead
  of relying on bold text inside a longer paragraph.
- Prefer plain English before formal notation. Use technical vocabulary only
  when the learner needs the term, and define it immediately.
- Bold an important new term on its first use, with its plain-language
  definition nearby. Keep emphasis selective and use the term consistently
  afterward. In calculator questions, follow the visible readout: “What
  does z equal now?” is clearer than “What value has been assigned to z?”
- Avoid unnecessary precision or scope. Do not introduce function notation,
  formal proof language, or a new representation unless it helps perform the
  tool being taught.
- Explain why a step works, but keep that explanation close to the action it
  justifies.
- Use images to explain unfamiliar interface controls or visual structures.
  The image must have useful alt text; the surrounding prose must still make
  the action understandable if the image does not load.

#### House voice — how a Studyworks lesson sounds

The 2026-08 review's verdict on the suite: it reads like a very good, very
careful teacher who is being recorded. What's missing isn't jokes; it's
*stakes, a point of view, and a name for the move*. Six rules, cheapest
first (plan Phase 6):

1. **Open with the payoff, in one line.** Not "In this lesson you will…"
   but the test-day reason: *"This turns a two-minute factoring problem
   into a 20-second graph read."* When the lesson starts with a challenge,
   give that attempt first and explain the payoff in its debrief. An
   optional intro card (§3a) can carry this explanation. Keep the
   orientation brief and focused on why the method helps.
2. **Name the move, and use the name.** A student remembers "Good Cop /
   Bad Cop" and "My Numbers"; a tutor references them in session. Every
   lesson gets a handle, and the handle is reused in hints, explanations,
   and solutions until it is vocabulary. Names must be words tutors
   actually say — the tutor team chooses them (plan 6.5). The approved
   handles (2026-09-03) are the **Names** table in
   `lesson-voice-rewrites-2026-09.md`; use them.
3. **Let the SAT be a character.** Frame distractors as traps the test
   set: *"The SAT is betting you'll grab the grand total. Don't."* The
   trap catalog says which trap each item carries — say so out loud. It is
   motivating, and it is the truth about how items are built.
4. **Break the cadence.** Do not open every explanation with the same
   word — at 2026-09-03, 92% of the corpus's explanations began "Correct."
   / "Right." / "Exactly.", and the linter reports each lesson's rate.
   Sometimes a one-word "Yes." and a fresh example; sometimes "here's the
   mistake most people make"; sometimes straight to the idea. Never the
   "**Next, you will…**" tail — a check explains the answer, it does not
   preview the next slide (`lint_retired_tail`). Never the stock retrieval
   stem "Without looking back, which sequence…" — write the retrieval
   prompt in the lesson's own voice (`lint_retired_closer`).
5. **End hard.** The last thing a learner does is the "you vs. the SAT"
   item, not a "You can…" recap. The `lesson_complete` block is a two-line
   sign-off in voice (§3b), never a summary card.
6. **Use the material's own drama.** Real-unit contexts beat
   "Set A = [2,3,4,5]"; the R&W passages are already good stories, and one
   line about why a passage is fun gives them texture.

The register, in two rewrites of real lines (from the review):

> **Was (Desmos List Tools, block 1):** Look for questions that give
> several data values and ask you to transform, combine, or summarize
> them. Instead of retyping every calculation, store the values in a
> **list** and let one command act on the entire list.
>
> **In voice:** Some SAT data questions hand you nine numbers and ask what
> happens to the mean if every value goes up by 4. You could retype nine
> numbers. Or you could type `A+4`. This lesson is the "or."

> **Was (x-Intercepts, block 3 explanation):** Right. The graph meets the
> horizontal axis at (2,0) and (3,0). **Next, you will name the horizontal
> axis and explain why the second coordinate is zero.**
>
> **In voice:** Right — (2,0) and (3,0). Hold onto those two numbers:
> they're about to become the answer to an equation you haven't seen yet.

### 2d. Design SAT-authentic knowledge checks

Use checks to strengthen retrieval and diagnose a specific misconception,
not merely to add activity. For central ideas, prefer `allow_retry: true`, a
targeted `hint`, a full worked `solution` (revealed after two misses — see
§3b), and a short confirming `explanation`.

**Transfer and retrieval checks are one-shot.** The check(s) that apply the
lesson's move to fresh content, and the final retrieval check, set
`allow_retry: false`: they are the lesson's measurement items, and their
first-try data is the signal that the lesson worked. Everything else
teaches with retry. The designated per-lesson list lives in
`lesson-transfer-checks-proposal-2026-08.md`.

Every check should satisfy all of these rules:

- The correct answer is supported by material the learner has already seen
  or by an exploration the learner has just completed.
- The question tests one identifiable idea or decision.
- Incorrect choices represent plausible student errors: reversing
  coordinates, losing a sign, using the wrong variable, stopping after one
  solution, confusing exact and approximate values, or performing the wrong
  transformation.
- Choices are parallel in format and similar in specificity. Avoid joke
  answers, obvious length clues, overlapping answers, and “all/none of the
  above” unless absolutely necessary.
- Vary the correct answer's position across checks. Do not default to the
  first choice. Before finalizing a lesson, distribute correct answers across
  the available positions and avoid an obvious repeating pattern. Whenever
  choices move, update `correct_index` so it still points to the correct one.
- Use four choices when imitating a normal SAT multiple-choice item, unless
  the learning purpose clearly calls for fewer.
- **Match the SAT's answer format.** About a quarter of SAT math items are
  student-produced responses. A measurement check whose answer is a single
  computed value should be a numeric-entry check (`input: "numeric"`, §3b)
  rather than four numbers with one correct — as multiple choice, its
  distractors carry no diagnostic information and the format itself is
  inauthentic. Multiple choice stays right where the wrong answers *are*
  the teaching. The linter flags one-shot all-numeric checks as
  candidates (`lint_spr_candidate`).

**Draw every distractor from a real error.** The trap catalog
(`docs/trap-catalog.md`, plan 2.6) lists, per lesson and as cross-lesson
families, the mistakes students actually make on each move, anchored to
the checks that already encode them. Each wrong choice should be one
named trap, and the explanation or solution should say which (§2c rule 3).
A distractor that does not correspond to a catalog trap is either a new
trap worth adding to the catalog or filler that should go.

**Make Reading and Writing openings earn the process.** Give each wrong
choice a plausible attraction and a precise reason to fail. A true detail
may be too narrow for the main idea; evidence may meet only part of the
claim; a notes-based sentence may satisfy only part of the goal. Grammar
choices can preserve the intended fact while mismatching the required
sentence structure. Avoid making the key obvious through length, hedging,
or vocabulary shared only with the passage. For the closest competitor,
identify the exact evidence or rule that distinguishes it from the key;
revise if both are defensible. Repeat the same stimulus, stem, and choices
at the return, let the student choose independently, and update the hint,
solution, feedback, and question ID together when replacing an item. See
the [opening checks](lesson-revision-guidelines.md#choose-an-opening-that-earns-the-method).

**The rules the linter measures.** `lib/lesson/lesson-lint.mjs` runs on
every spec in CI (`scripts/check-lesson-specs.mjs`) and per spec on demand
(§8). Its findings are warnings, not errors, but the corpus target is a
keyed-longest rate under 30% with no lesson above 50%, and every finding
below is a real cue a test-wise student uses. Write to these from the
start rather than fixing them from the report:

- **No length cue** (`lint_keyed_longest`). A keyed choice of 30+
  characters must not be 1.4× or more the mean length of its distractors.
  If the right answer needs the words, give the wrong answers the same
  number of words.
- **No key-term echo** (`lint_key_term_echo`). The keyed choice must not
  be the only one containing a term from the lesson's title. Either every
  choice uses the lesson's vocabulary or none does.
- **No absolutes as a tell** (`lint_extreme_imbalance`). If two or more
  distractors carry *all / every / only / must / never / always / proved*
  and the key carries none, the item is answerable by hedging. Spread the
  absolutes or remove them.
- **The hint never states the answer** (`lint_hint_gives_answer`): not the
  keyed choice's text, and for a numeric answer never "= 12" (see §2e).
- **No meta prompts** (`lint_meta_prompt`). "Why is C correct?" gives the
  key away as the premise. Ask the question the SAT would ask; put the
  "why" in the explanation.
- **No two equivalent choices** (`lint_equivalent_choices`): not the same
  text, and not the same value in two forms (`0.5` and `1/2`, or a
  distractor numerically equal to the key).
- **Retrieval distractors must be plausible mis-orderings**
  (`lint_retrieval_nonsense_distractor`). On the final retrieval check,
  every wrong sequence should reuse the process's own content words —
  two steps swapped, a step omitted, a step from the wrong tool — so it
  cannot be eliminated on sight. A distractor that shares no content
  words with the keyed process tests nothing.

**Every lesson carries at least one item at genuine DSAT format and
length** (plan 2.4): the transfer check, or a dedicated "you vs. the SAT"
item just before the sign-off (§2c rule 5). Its stem wording, length,
and choice shape come from the authenticity sheets
(`docs/authenticity-sheets.md`) — per R&W question type and per math
skill, derived from the question bank and anchored on Practice Tests
9–11: the stem templates the test actually uses, stem-length
percentiles, choice formats (Boundaries choices as punctuation chunks,
Words in Context and Inference stems of 2–4 sentences, math stems in the
shapes "Which expression is equivalent…" / "best interpretation of…").
Do not author these from memory; open the sheet for the skill.

**Do not use proofs, written justifications, or other constructed-response
work as prompts or distractors.** The SAT does not ask students to submit a
proof or written solution, so options such as “the question asks for a
written algebraic proof” are not authentic sources of difficulty.

The SAT can still make a calculator-friendly problem more demanding by
asking for a value that appears during a specified solution path rather than
asking for the final solution. Appropriate checks may ask the learner to:

- select the expression that results after getting zero on one side;
- identify a coefficient, constant, or parameter after rewriting an
  equation in the form requested by the problem;
- report the value of an intermediate quantity, such as the value inside a
  completed square, instead of the final value of the variable;
- choose which answer choice matches calculator decimals in exact form;
- determine how many distinct real solutions exist;
- translate a temporary calculator variable back to the variable used in
  the question;
- respect a domain, sign, or contextual restriction after finding possible
  solutions.

The difficulty should come from selecting and executing the right step, not
from pretending the SAT assesses a response format it does not use.

### 2e. Use feedback to produce another attempt

A retry hint should help the learner inspect the relevant evidence or redo
one step without giving away the answer. The success explanation should
connect the answer to the underlying idea. Confirm success on both answer
surfaces, then give a short explanation. Desmos success messages should
acknowledge the completed action. Show encouragement only after correct
work, including on restored answers, and keep worked solutions neutral.

```json
{
  "prompt": "After moving every term to the left, which expression should you graph?",
  "choices": ["\\(x^2-4x+1\\)", "\\(x^2+4x+1\\)", "\\(x^2+1\\)", "\\(4x\\)"],
  "correct_index": 0,
  "allow_retry": true,
  "hint": "Subtract \\(4x\\) from both sides and look at the left side.",
  "explanation": "Yes. The equation becomes \\(x^2-4x+1=0\\), so graph \\(x^2-4x+1\\)."
}
```

Avoid hints such as “Try again” or “Remember the rule” when a more targeted
nudge is possible. A hint names the step to redo or the evidence to look
at; it never contains the keyed choice's text and never states a numeric
answer (`= 12`) — the linter flags both (`lint_hint_gives_answer`). Avoid
success messages that only say “Correct.”, and do not open every
explanation with the same word (§2c rule 4).

### 2f. Use evidence-aligned learning mechanics intentionally

The block sequence should reflect these principles rather than relying on
passive explanation alone:

- **Manage cognitive load:** segment the process, remove notation and
  vocabulary outside the objective, and keep one main action per block.
- **Prompt generation before telling:** let the learner inspect a graph or
  attempt a bounded prediction before naming the rule, but provide enough
  guidance that the exploration is not guesswork.
- **Use worked-example fading:** model the entire process once, guide the
  next use, then require the learner to perform the transfer task with fewer
  prompts.
- **Practice retrieval:** use checks that require the learner to recall or
  apply the idea, including a delayed final check after intervening material.
- **Give immediate, actionable feedback:** identify the step to reconsider;
  do not simply mark an answer wrong or reveal the answer immediately.
- **Use contrast and variation:** change one important feature at a time so
  learners see what stays constant and what changes.
- **Pair words with useful visuals:** show the graph, control, or diagram
  being discussed. A decorative image does not count as instruction.
- **Gate true prerequisites:** use retry-until-correct or required Desmos
  validation when later blocks depend on the learner understanding the
  current step. Do not gate trivia or low-value details.

### 2g. Quality target for a complete lesson

A substantial tool lesson should give each explanation, action, and check
the space it needs, including:

- at least one learner-controlled exploration;
- checks after each major idea and important variation;
- one fully independent or gated Desmos task when graphing is part of the
  tool;
- a transfer problem that combines multiple steps;
- a retrieval check before independent practice and, optionally, a
  `lesson_complete` block with a brief sign-off.

This is a quality target, not a block quota. A shorter lesson is better than
padding; a longer lesson is appropriate only when each block performs a
distinct instructional job.

---

## 3. Block kinds — use these

### 3a. `text` — explanation, worked examples, headings, images

```json
{ "kind": "text", "html": "<p>Your content. Math like \\(x^2+1\\) renders.</p>" }
```

- `html` (**required**): an HTML string. Allowed tags: `p, h1–h6, ul, ol,
  li, strong, em, blockquote, a, img, br`. Keep it simple.
- Images: use an app-local path such as `<img src="/images/example.svg">`
  for assets committed under `public/images`, or an absolute HTTPS URL.
  Always include descriptive `alt` text and usually a `width`.
- Optional: `explanation_html`.

#### Callout boxes — isolate the detail learners must not miss

A **Callout** is a visually shaded box inside a text block or Desmos
`instructions_html`. Author it with `blockquote`; the shared lesson
stylesheet supplies the appearance automatically, and the lesson editor's
**Callout** button creates the same element.

```html
<blockquote>
  <p><strong>Key idea:</strong> The value after <em>than</em> is the Old value.</p>
</blockquote>
```

For a formula, keep the label and the formula together:

```html
<blockquote>
  <p><strong>Formula:</strong></p>
  <p>\[\text{New}=\text{Old}+p\%\text{ of Old}\]</p>
</blockquote>
```

Use Callouts consistently:

- Put **one important idea** in a Callout. A box must not introduce several
  unrelated rules.
- Use a short bold label such as **Key idea**, **Formula**, **Tip**,
  **Watch out**, or **Next step**. The label keeps the meaning clear even
  without color.
- Use at most one Callout in most blocks. If several details all need boxes,
  the block probably needs to be split.
- Keep ordinary explanation and routine examples outside the box. A Callout
  is for the sentence or formula the learner should retrieve, check, or act
  on.
- Do not add inline styles or custom classes. Use plain `blockquote` markup
  so JSON imports, the visual editor, admin preview, and student view remain
  consistent.
- A Callout does not replace good sequencing. Teach the idea before checking
  it, and keep important transitions explicit.

#### Lettered answer choices inside a text block

Use a real `check` block whenever the learner is supposed to select an
answer. When a worked example or guided preview must show a static SAT answer
set, do not run the choices together in a sentence and do not use an ordinary
bulleted list. Use the shared lettered-list class:

```html
<blockquote><p>The sentence ___ its main claim.</p></blockquote>
<ol class="lesson-answer-choices" style="list-style-type: upper-alpha">
  <li>develop</li>
  <li>develops</li>
  <li>have developed</li>
  <li>are developing</li>
</ol>
```

This renders an A–D list in the visual editor, admin preview, and student
viewer. Preserve the answer order used by any following check. Reserve the
class for actual candidate answers; processes, examples, and ordinary
instructional lists should keep normal `ul` or `ol` formatting.

#### Optional intro card

A short explanation after the opening attempt can orient the learner on
its own. When a **`lesson-intro` card** helps, use it to explain the move
and the test-day payoff in the words a tutor would use. Add a caution when
it affects a decision the learner must make.

```html
<div class="lesson-intro">
  <p><strong>The move:</strong> Total first. Decide what group you're drawing from before you count anything favorable.</p>
  <p><strong>Why it pays:</strong> Nearly every wrong answer on these items is a right count over the wrong total, so fixing the denominator first removes the trap the test is actually setting.</p>
  <p><strong>One caution:</strong> "Given that" restricts your total — and it can name either a row or a column, so read which category it's actually naming.</p>
</div>
```

- Use `p` elements in the order shown, with the bold labels. The caution
  paragraph is optional. The shared lesson stylesheet supplies the
  appearance.
- Draw a useful caution from the lesson's confirmed traps
  (`docs/trap-catalog.md`) and teach it when it becomes relevant.
- Place the card on the orienting block after the opening attempt.
  Keep the explanation short enough to read comfortably on its own.
- **Don't restate the block's own `<h2>` or goal Callout.** The card is the
  tutor's framing; the Callout is the formal objective. When the two land on
  the same words, reword the card.
- **Don't point at a figure the slide doesn't carry** ("the diagram", "the
  picture"). `lint_missing_figure` catches it.
- When using a recorded introduction, keep a short written orientation for
  learners who prefer to read.

### 3b. `raw_block` — full control over any block type

`raw_block` writes a block verbatim. Use it for knowledge-check questions,
video, and advanced Desmos. Shape:

```json
{ "kind": "raw_block", "block_type": "<type>", "content": { /* see below */ } }
```

`block_type` must be one of: `text`, `video`, `check`, `question_link`,
`desmos_interactive`, `lesson_complete`. The `content` object schemas:

**Knowledge check (interactive question)** — answered inside the lesson:
```json
{
  "kind": "raw_block",
  "block_type": "check",
  "content": {
    "prompt": "What is the slope of \\(y = 3x - 2\\)?",
    "choices": ["\\(-2\\)", "\\(2\\)", "\\(3\\)", "\\(\\tfrac{1}{3}\\)"],
    "correct_index": 2,
    "explanation": "The coefficient of \\(x\\) is the slope, so \\(3\\)."
  }
}
```
- `prompt` (required), `choices` (required, array of ≥2 strings),
  `correct_index` (required, **0-based** index into `choices`),
  `explanation` (optional, shown after answering).
- The learner picks an answer, sees the explanation inline, then clicks
  **Continue**. Correct answers also show a confirmation on both
  multiple-choice and numeric-entry checks. To send
  correct and incorrect answers down different paths, add branch fields —
  see **§5 Branching**.

**Numeric-entry checks (typed answer)** — the SAT's student-produced
response. Set `input: "numeric"` and give the answer the way a student
would type it; there are no `choices`:
```json
{
  "kind": "raw_block",
  "block_type": "check",
  "content": {
    "prompt": "The function \\(f\\) is defined by \\(f(x)=2x^2-5x+1\\). What is the value of \\(f(3)\\)?",
    "input": "numeric",
    "answer": "4",
    "explanation": "Substituting gives \\(2(9)-15+1=4\\)."
  }
}
```
- `answer` (required): a whole number, a decimal, or an `a/b` fraction — no
  units, no LaTeX, no percent sign. Fractions and decimals grade as
  equivalent automatically (`"25/2"` accepts `12.5`), through the same
  grader the question bank uses for its own SPR items.
- `accept` (optional array of strings): other typeable forms that should
  count — a reduced fraction (`"answer": "27/48", "accept": ["9/16"]`), a
  repeating decimal's four-place forms.
- `tolerance` (optional number ≥ 0): numeric slack for answers that must be
  rounded. `"answer": "4/3", "tolerance": 0.001` takes `1.333` and `1.3333`.
  Leave it off for exact answers.
- Everything else is unchanged: `allow_retry`, `hint`, `solution`,
  `explanation`, branch fields, one-shot status. A wrong typed answer shows
  the hint and **Try Again** exactly like a wrong choice; the reveal shows
  the keyed answer.
- **When to use it:** when the SAT would ask the question as a typed value —
  one computed number, where distractors would do no diagnostic work. Keep
  multiple choice where the wrong answers *are* the teaching (a retry check
  whose distractors are named traps), for ratios, percents, and expressions,
  and for anything a student could not type as a number.
- A check is one shape or the other. `input: "numeric"` with `choices` is a
  validation error.

**Retry-until-correct checks** — add `allow_retry` to keep the learner on
the question until they get it right, instead of revealing the answer on
the first try:
```json
{
  "kind": "raw_block",
  "block_type": "check",
  "content": {
    "prompt": "What is the slope of \\(y = 3x - 2\\)?",
    "choices": ["\\(-2\\)", "\\(2\\)", "\\(3\\)", "\\(\\tfrac{1}{3}\\)"],
    "correct_index": 2,
    "allow_retry": true,
    "hint": "The slope is the number multiplied by \\(x\\).",
    "solution": "Compare with slope-intercept form \\(y = mx + b\\).\nIn \\(y = 3x - 2\\), the number multiplying \\(x\\) is \\(3\\).\nSo the slope is \\(3\\) — choice C.",
    "explanation": "Right — the coefficient of \\(x\\) is the slope, so \\(3\\)."
  }
}
```
- `allow_retry` (optional boolean): when `true`, a wrong answer shows the
  `hint` and a **Try Again** button and lets the learner pick again
  **without** revealing the correct choice. The block reveals the answer
  and the `explanation` once they answer correctly — or, after two misses,
  the runtime reveals the `solution` instead and unlocks Continue, so a
  stuck learner is never trapped (the block records as struggled either
  way; tutors see it on the assignment report).
- `hint` (optional string, used only with `allow_retry`): the nudge shown
  after a wrong answer. If omitted, a generic "take another look" message
  is used. Use the `explanation` for the confirming message on success.
- `solution` (optional string, used only with `allow_retry`): the full
  worked path shown on the two-miss reveal — every step from the given
  problem to the keyed answer, written to be read after failure: plain
  text + LaTeX, one step per line (newlines render as line breaks), no
  "Correct!" tone, no reference to what the learner picked. If omitted the
  reveal falls back to the `explanation`, which rarely walks the steps —
  author the `solution` on every retry check whose answer takes more than
  one step.
- **The solution demonstrates the lesson's technique, not a general math
  solution.** In a Desmos-method lesson the steps are the calculator
  workflow (what to enter and what Desmos shows), and even
  the confirmation stays in the tool's terms — the RMSE readout, the
  intercept labels, the value beside the variable — using only vocabulary
  the lesson itself teaches. A by-hand algebra path in a lesson that exists to
  replace by-hand algebra undermines the method; hand steps appear only
  where the lesson's own workflow includes them (e.g. rewriting to zero
  form before graphing).
- `max_attempts_before_reveal` (optional integer ≥ 1): overrides the
  two-miss default. Rarely needed.
- A retry check also **gates Continue** until it finalizes — a correct
  answer or the solution reveal (the same way a `require_success` Desmos
  block gates). Don't combine `allow_retry` with branch fields — retry
  keeps the learner on the one block rather than routing them elsewhere.
- **One-shot checks** (`allow_retry: false` or omitted) are for the
  transfer and final-retrieval measurement items (§2d): one submission,
  immediate explanation, first-try data preserved. They take no `hint` or
  `solution`.

**Video**:
```json
{ "kind": "raw_block", "block_type": "video",
  "content": { "url": "https://www.youtube.com/watch?v=VIDEO_ID", "caption": "Optional" } }
```
- YouTube and Vimeo URLs auto-embed; other URLs render as a link.
- Unlisted videos work: an unlisted YouTube link embeds as is, and an
  unlisted Vimeo link must keep its privacy hash
  (`vimeo.com/123456789/abcd1234` — paste the full link; the runtime
  passes the hash to the player).
- **Intro-video convention:** when a tutor-recorded introduction helps,
  use a 60–90 second video to name the move and its payoff. Place it after
  the opening attempt and keep a short written orientation (§3a). Give it
  a one-line `caption` naming the move. Add a caution when it affects use
  of the skill. Include the block when a real recording URL is available.

**Complete-lesson block** — the terminal block that ends the lesson:
```json
{ "kind": "raw_block", "block_type": "lesson_complete",
  "content": { "html": "<p>You finished — nice work!</p>", "button_label": "Complete Lesson" } }
```
- `html` (closing message) and optional `button_label` (default "Complete
  Lesson"). At runtime it shows the message and a button that finishes the
  lesson — no Continue button, and it's not treated as a dead end.
- **Write it as a two-line sign-off in the lesson's voice, not a recap.**
  "You can now…" followed by the block list is the summary card the house
  voice retires (§2c): the learner just proved it on the SAT-format item.
  Name the move once, say when to reach for it, stop.
- **At most one per lesson, and it must be the very last block.** Optional
  — omit it for lessons that just end on their last content block.

**Question link** — embeds a real question from the question bank:
```json
{ "kind": "raw_block", "block_type": "question_link",
  "content": { "question_id": "<questions_v2 UUID>" } }
```
- `question_id` must be a real UUID from the question bank. **Omit this
  block type unless you have been given actual question UUIDs** — you
  cannot invent them.

**Desmos interactive (advanced)** — see §3c for the easy path. Full schema:
```json
{
  "kind": "raw_block",
  "block_type": "desmos_interactive",
  "content": {
    "type": "desmos_interactive",
    "title": "Graph the line",
    "instructions_html": "<p>Type <strong>y=2x+1</strong> into Desmos.</p>",
    "initial_expressions": [],
    "goal": { "type": "enter_expression", "required_count": 1 },
    "validation": {
      "mode": "equivalent",
      "expected": ["y=2x+1"],
      "test_values": [-2, 0, 2],
      "tolerance": 0.000001,
      "state_rules": { "min_expressions": 1, "max_expressions": 1, "require_visible_only": true }
    },
    "feedback": {
      "success_message_html": "<p>Nice — that matches.</p>",
      "retry_message_html": "<p>Check the slope and intercept and try again.</p>"
    },
    "progression": { "require_success": true }
  }
}
```
Required: `instructions_html`, `initial_expressions` (array, may be `[]`),
`goal.type` (`enter_expression` | `multi_expression`), `validation.mode`,
`feedback.success_message_html`, `feedback.retry_message_html`,
`progression.require_success` (boolean). Conditional rules:
- `mode` is `normalized` or `equivalent` → `expected` must be a non-empty
  array of LaTeX strings.
- `mode` is `equivalent` or `compare_expressions` → `test_values` must be a
  non-empty array of numbers.
- `mode` `state` checks the calculator state via `state_rules` only (no
  `expected` needed).
- When `progression.require_success` is `true`, the learner cannot continue
  until they enter a correct answer (they get retries).

**Optional fields** (all may be omitted; the schema above stays valid):

- `feedback.targeted_hints` — array of `{ "trigger": "...", "message_html":
  "<p>...</p>" }`. When a wrong attempt matches a trigger, its message is
  shown instead of the generic `retry_message_html`. Valid triggers:
  `missing_y_equals`, `uses_forbidden_variables`,
  `likely_parentheses_error`, `too_many_expressions`,
  `too_few_expressions`, `missing_required_slider`, `slider_not_moved`,
  `slider_still_default`, `missing_second_expression`,
  `expressions_not_comparable`, `missing_table`, `table_rows_mismatch`,
  `missing_regression`, `missing_parameter`, `parameter_mismatch`.
- `feedback.attempt_based_hints` — array of `{ "min_attempts": N,
  "message_html": "<p>...</p>" }` (`min_attempts` ≥ 1): escalating nudges
  once the learner has failed at least N attempts.
- `feedback.reveal_solution_after_attempts` (integer ≥ 1) +
  `feedback.solution_html` — after that many failed attempts, the solution
  HTML is offered so the learner is never hard-stuck.
- `validation.state_rules` supports more than the three keys shown above:
  `must_include_variables`, `must_not_include_variables`,
  `allow_text_only_expressions`, `required_sliders`,
  `require_slider_creation`, `require_slider_movement`,
  `slider_initial_values` (map of name → number), and
  `forbid_default_slider_values_on_submit`.
- **Regression-workflow rules** (see §3g) — `state_rules.require_table`,
  `state_rules.require_regression`, and `validation.expected_parameters`.
  `require_regression` accepts both a typed `~` regression and a model
  created with the table's Add Regression button. Button models must
  reference two distinct columns still present in that table. Required
  table values and expected fitted parameters remain separate checks;
  button metadata alone does not supply fitted parameter values.
- `goal.roles` — array labeling the expected expressions (e.g.
  `["original", "candidate"]` in the graph-comparison workflow). Rarely
  needed by hand; the convenience kinds set it for you.
- `validation.comparison` — only the value `"equivalent"` is accepted;
  used with `mode: "compare_expressions"`.

### 3c. Desmos convenience kinds (easier than raw_block)

**`desmos_enter_expression`** — ask the learner to type one expression:
```json
{
  "kind": "desmos_enter_expression",
  "title": "Enter the equation",
  "instructions_html": "<p>Type <strong>y=x^2</strong>.</p>",
  "expression": "y=x^2",
  "expected_expression": "y=x^2",
  "test_values": [-2, 0, 2],
  "require_success": true
}
```
Required: `title`, `instructions_html`, `expression`. Optional:
`expected_expression` (defaults to `expression`), `test_values`,
`require_success`, `initial_state` (an opaque state captured by the lesson
editor), and `initial_expressions`.

**`graph_comparison_workflow`** and **`slider_workflow`** expand into a
multi-step Desmos sequence. Use only if you specifically want that flow:
```json
{ "kind": "graph_comparison_workflow", "original_expression": "y=(x+1)(x-3)", "candidate_expression": "y=x^2-2x-3" }
```
```json
{ "kind": "slider_workflow", "expression": "y=Ax+B" }
```
(Use uppercase parameter letters like `A`, `B` so Desmos makes sliders.)

### 3d. `branching_question` — send correct/incorrect answers different ways

The easiest way to branch. You give a question and per-answer feedback; the
importer builds the question plus a correct-feedback block, an
incorrect-feedback block, and a shared rejoin block, all wired together.

```json
{
  "kind": "branching_question",
  "question_html": "<p>Is \\(x^2 \\ge 0\\) for every real \\(x\\)?</p>",
  "choices": [ { "id": "yes", "text": "Yes" }, { "id": "no", "text": "No" } ],
  "correct_choice_id": "yes",
  "correct_html": "<p>Correct — a square is never negative.</p>",
  "incorrect_html": "<p>Not quite — try squaring a few negatives.</p>",
  "rejoin_html": "<p>Either way: squares are always \\(\\ge 0\\). Moving on.</p>"
}
```
Required: `question_html`, `choices` (array of `{ id, text }`, ≥2),
`correct_choice_id` (must equal one choice `id`). Optional: `correct_html`,
`incorrect_html`, `rejoin_html`, `explanation_html`. At runtime the learner
answers, clicks Continue, sees only the feedback for their answer, clicks
Continue again, and lands on the rejoin block — then the lesson continues.

Note: the question itself renders as plain text + LaTeX (not HTML), so the
compiler flattens `question_html` and `explanation_html` — tags are
stripped, entities decoded, `\\( … \\)` math kept. Write them as simple
one-paragraph HTML and rely on LaTeX (not markup) for emphasis inside the
question. The three feedback fields (`correct_html`, `incorrect_html`,
`rejoin_html`) become real text blocks and keep full HTML. When
`explanation_html` is omitted the check shows no inline explanation — the
feedback blocks are the explanation.

---

### 3e. Calculator presentation on ordinary blocks

Desmos is available as a persistent scratch calculator on ordinary lesson
blocks by default. Add a top-level `calculator` object to a block spec to
change its visibility or load a premade graph. The importer copies this
object into the compiled block's content.

```json
{
  "kind": "text",
  "html": "<p>Explore the graph, then explain what its intercepts mean.</p>",
  "calculator": {
    "display": "open",
    "mode": "preset",
    "title": "Explore the intercepts",
    "initial_expressions": [
      { "id": "reference", "latex": "y=x^2-5x+6" }
    ],
    "editable": false,
    "resettable": true,
    "lock_viewport": false
  }
}
```

- `display`: `hidden`, `available`, or `open`. Default: `open` for every
  ordinary block. Interactive Desmos blocks also open automatically with
  their controlled activity state.
- `mode`: `scratch` or `preset`. Default: `scratch`.
- `title`: optional calculator-pane heading.
- `initial_expressions`: optional expression rows for JSON-authored presets.
  Add `"hidden": true` to an expression row when the learner should turn
  that graph on during an exploration.
- `initial_state`: optional complete state captured from Desmos in the visual
  lesson editor. Treat it as opaque; do not hand-edit it.
- `editable`: when false, hides the expression list while preserving graph
  tracing and exploration.
- `resettable`: controls the pane's Reset button. Default: true.
- `lock_viewport`: prevents panning and zooming when true.

Interactive Desmos blocks always open the controlled calculator and use an
isolated block or workflow state. Their state never shares expressions with
the learner's ordinary scratch calculator. To give an interactive block a
complete starting graph, add `initial_state` directly to its content (or use
the visual editor's **Capture starting graph** button).

#### Choose the calculator mode by the learner's job

| Learner's job | Use | Starting behavior |
| --- | --- | --- |
| Read, click, compare, zoom, or toggle an authored graph | `mode: "preset"` | Block-specific graph; keypad begins minimized |
| Freely calculate or test answer choices | `mode: "scratch"` | Persistent lesson scratchpad; keypad opens for input |
| Produce a required expression or graph that the lesson validates | `desmos_enter_expression` or `desmos_interactive` | Isolated controlled state; keypad opens and success can gate progress |

Use preset graphs to remove setup work only when setup is not the learning
goal. Use an interactive block when entering the expression is itself part
of the skill. Keep the instructions next to the graph precise: tell the
learner exactly what to click or type and what to notice.

#### Preset graph rules

- Preload evidence, not the learner's answer. A reference curve or comparison
  graph is appropriate; pre-entering every exact answer choice is not.
- When learners must compare decimal graph results with exact choices, open
  a scratch calculator and tell them which candidate values to type. They
  should generate the decimal evidence themselves.
- If several graphs should be inspected one at a time, start them with
  `"hidden": true`. First teach the learner that the colored circle at the
  left of an expression row toggles that graph. Do not write “turn on each
  graph” before explaining how.
- Use `editable: false` only for a reference display where changing or adding
  expressions would distract from the task. Keep it `true` when exploration
  is useful.
- Do not lock the viewport unless the instructional task depends on a fixed
  window. Learners often need to zoom or pan to verify whether an intercept
  exists outside the initial view.
- Give every preset a short action-oriented `title`, such as “Click both
  x-intercepts” or “Toggle and compare.”

Example with graphs initially off:

```json
"calculator": {
  "display": "open",
  "mode": "preset",
  "title": "Turn on one graph at a time",
  "initial_expressions": [
    { "id": "two", "latex": "x^2-5x+6", "hidden": true },
    { "id": "one", "latex": "(x-3)^2", "hidden": true },
    { "id": "none", "latex": "x^2+4", "hidden": true }
  ],
  "editable": true,
  "resettable": true,
  "lock_viewport": false
}
```

#### Teach calculator conventions explicitly

Do not assume a struggling learner knows Desmos interface conventions.
Explain a control immediately before the first task that requires it. When
helpful, add an annotated app-local image and a one-action practice block.

Interface figures already drawn in the house style live under
`public/images/` — reference them with `<img>` or pin them with `figure`
(§3f) on the slide that needs them; do not screenshot Desmos:

| File | Shows | Use on |
|---|---|---|
| `desmos-regression-readout-table.svg` | the readout for a **table** regression: PARAMETERS plus R² and r | custom-regression gates (§3g) |
| `desmos-regression-readout-rmse.svg` | the readout for a **table-free** regression (`5q+7~42`): PARAMETERS plus RMSE | lessons that teach RMSE as the confirmation |
| `desmos-standard-regression-button-guide.svg` | the Regression button on a table | the first slide that tells the learner to look for it |
| `desmos-percent-of-entry.svg` | one direct percent-of entry and the `%` → `of` auto-insert | percent lessons, the slide that first types a percent |
| `desmos-percent-of-control.svg` | percent-of entry alongside decimal multiplication | only when comparing those forms is part of the lesson's tool |
| `desmos-graph-visibility-toggle.svg` | the coloured circle that hides a graph | any slide that says "click the circle" |
| `desmos-angle-mode-settings.svg` | the degrees / radians setting | trig lessons |

The two readouts are not interchangeable: a regression fitted **from a
table** reports R² and r; one typed **without a table** reports RMSE. Show
the one the lesson's own workflow produces, and write the confirmation
step in those terms.

For equation-solving lessons, make these points explicit when relevant:

- Desmos can graph a bare expression such as `x^2-5x+6`; do not require
  `y=` when it adds no value.
- If the problem uses another variable, explain that the learner may replace
  it temporarily with `x` for graphing and must translate the final answer
  back to the original variable.
- A graph may provide decimals while the choices use radicals or fractions.
  Have the learner type the exact candidates into the scratch calculator and
  compare their decimal values.
- A crossing and a touch both create x-intercepts; no contact with the axis
  means no real solution in the displayed relationship. Encourage one zoom
  or pan check before concluding that no intercept exists.

### 3f. Pinned figure — keep a diagram visible across slides

An inline `<img>` disappears when the learner advances. When later blocks
refer back to it (“in the diagram…”), add a top-level `figure` object to
**every referring block spec**. The slideshow renders it persistently in
the side pane (stacked above the calculator when both are visible; inline
above the block on narrow screens), and the importer copies it into the
compiled block's content.

```json
{
  "kind": "raw_block",
  "id": "angle_observation_check",
  "figure": {
    "src": "/images/similar-triangles-angle-correspondence.svg",
    "alt": "Two differently oriented right triangles; matching angles are marked in matching colors",
    "caption": "Match the colored angle marks."
  },
  "block_type": "check",
  "content": { "…": "…" }
}
```

- `src` (**required**): app-local path under `public/images`, or an
  absolute HTTPS URL.
- `alt` (**required**): what a screen reader announces instead of the
  image. On a check slide, describe what is *visible* without stating the
  keyed relationship — an alt that says “area is multiplied by 9” answers
  the check for the learner.
- `caption`: optional, shown under the image.
- Keep the introducing block's inline `<img>` as it is; pin the figure on
  the *later* blocks that reference it. The linter's `missing_figure` rule
  accepts either an inline `<img>` or a `figure` on the slide.

### 3g. Gating a Desmos regression or table workflow

A `desmos_interactive` block can check the *workflow* a regression lesson
teaches: that the learner entered the data as a table, fitted it with a
`~` model, and that Desmos assigned the constant the problem asks for.

```json
{
  "kind": "raw_block",
  "id": "first_custom_exploration",
  "block_type": "desmos_interactive",
  "content": {
    "id": "first_custom_exploration",
    "title": "Explore a missing constant",
    "instructions_html": "<p>Enter the two points in a table, then type \\(y_1\\sim a(x_1-2)^2+5\\).</p>",
    "initial_expressions": [],
    "goal": { "kind": "enter_expression", "required_count": 1 },
    "validation": {
      "mode": "state",
      "state_rules": {
        "require_table": { "columns": ["x_1", "y_1"], "rows": [[2, 5], [4, 17]] },
        "require_regression": true
      },
      "expected_parameters": [{ "name": "a", "value": 3 }]
    },
    "feedback": { "…": "…" },
    "progression": { "require_success": true }
  }
}
```

- `state_rules.require_table` — `true` for "any table with data", or an
  object: `rows` (arrays of numbers, matched **order-insensitively** —
  the same points in a different order produce the same fit — and
  ignoring the blank row Desmos always keeps at the bottom), optional
  `columns` (the header names the regression must reference, normally
  `x_1`/`y_1`), optional `tolerance`.
- `state_rules.require_regression` — `true` requires at least one row
  using `~` rather than `=`.
- `validation.expected_parameters` — `[{ name, value, tolerance }]`,
  compared against the constants **Desmos actually fitted** (default
  tolerance `0.01`). Tables do not count toward `min_expressions` /
  `max_expressions`.

Three rules for authoring these, learned the hard way:

1. **Only name a constant Desmos itself solves for.** When a definition
   row supplies one (`a=10-b`), Desmos reports only the free constant —
   name `b`, not `a`. The lesson's check can still ask for both.
2. **Never gate on a value the fit does not pin down.** If the system
   has two valid roots (`u+v=13` with `u²+v²=85` gives 6 *and* 7), which
   one the solver lands on is not a fact about the learner's work —
   gate on the table and the regression only.
3. **When the learner uses Desmos's own Regression button**, the model
   form and constant names are Desmos's, not the lesson's. Gate on
   `require_table` + `require_regression` and leave
   `expected_parameters` off.

Because `require_success` blocks Continue, always pair a gate with
`feedback.reveal_solution_after_attempts` (3 is the house default) and a
`solution_html` that walks the calculator steps — the same
never-hard-stuck contract as the retry checks in §2e. Write the
`solution_html` in the lesson's own workflow vocabulary, not as by-hand
algebra.

---

To keep a diagram visible beside a particular slide, open **Pinned image** in
the tutor’s block editor. Enter the image URL, descriptive alt text, and
an optional caption. For the same image on multiple slides, pin it to each
slide that uses it, or put it inside a shared prompt for those slides.
Preview as a student before saving the draft.

In the tutor builder, **Accepted answers and rounding** appears on a
**Type a number** question. Fractions and equivalent decimals already match.
Add other accepted answers only when intended, and leave tolerance blank for
exact grading. Changing the keyed value clears the old grading settings.

Use **What happens after students answer?** on a quick question or graphing
activity to send the learner to later slides. For two feedback slides, select
both destinations and a common later slide to rejoin. Try both outcomes in
**Preview as a student**.

On a graphing activity, open **Calculator setup** to edit preloaded
expressions, slider rules, checking method and feedback. **Capture starting
graph** sets what the learner starts with; **Capture target state from graph**
sets what the learner is graded against. A captured starting graph takes
precedence over the expression list. If success is required, add a timed
solution reveal so a learner has a way to continue after several misses.

### 3h. Shared prompts — show the same question, passage, or table on selected slides

In the lesson canvas or the tutor’s Lesson blocks section, open **Shared prompts → Add shared prompt**. Enter a
title and write or paste the content (use **Table** for an editable table).
Check every slide that should show it, then click **Apply prompt** and
save the lesson. Each slide can show one shared prompt. Edit a prompt in
the same panel to update its content or slide selection.

In JSON, define `shared_prompt` once on one of the slides that displays it.
On each other selected slide, set `shared_prompt` to that prompt's id:

```json
{
  "blocks": [
    {
      "kind": "text",
      "id": "read_table",
      "html": "<p>Look for the group you can choose from.</p>",
      "shared_prompt": {
        "id": "shirts",
        "title": "Shirt table",
        "html": "<table><caption>Shirts in the store</caption><tr><th scope=\"col\">Color</th><th scope=\"col\">Count</th></tr><tr><th scope=\"row\">Red</th><td>12</td></tr><tr><th scope=\"row\">Blue</th><td>8</td></tr></table>"
      }
    },
    {
      "kind": "raw_block",
      "id": "count_shirts",
      "block_type": "check",
      "shared_prompt": "shirts",
      "content": { "prompt": "How many shirts are in the store?", "choices": ["20", "12"], "correct_index": 0 }
    }
  ]
}
```

- Use a unique prompt id made of letters, digits, underscores, and hyphens,
  starting with a letter or digit. The id is independent of block ids.
- Only selected slides show the prompt. On wide screens it appears beside
  the slide, or above the instructions on the left when Desmos is open. On
  narrow screens it appears above the slide. A template that expands into
  several slides attaches the prompt to each of them.
- Keep the prompt limited to the information students should refer to.
  Put correct-answer feedback, hints, and worked steps on the appropriate
  lesson blocks.
  Use HTML table headers and a caption where helpful. Use **Edit HTML**
  to edit a table's caption or header scope directly.
- For an ungraded multiple-choice opening, keep the stem and its A–D
  choices together in the question card; leave the attempt instructions
  in the instructional card. When returning as a graded `check`, show
  the choices once through `content.choices`. Use a separate stimulus-only
  prompt definition for that presentation if the opening prompt includes
  static choices. Keep the stem and choice order consistent across both.

## 4. Math formatting

Write math with LaTeX delimiters inside any text/HTML/prompt/choice field:
- Inline: `\( ... \)` — e.g. `The value \(x^2 + 1\) is positive.`
- Display (centered, own line): `\[ ... \]`

In JSON, every backslash must be escaped, so `\(` is written `\\(`:
```json
"prompt": "Solve \\(2x + 3 = 11\\) for \\(x\\)."
```
Math renders for the learner and in the editor preview. Desmos
*expressions* (the `expression` / `expected` fields) use plain calculator
syntax like `2x+1` or `y=2x+1`, **not** `\( \)` delimiters. Desmos can graph
a bare expression, so `y=` is optional unless the equation itself needs it.

---

## 5. Branching (optional: correct/incorrect paths)

Branching lets a question route correct and incorrect answers to different
blocks, then merge them back. Two ways:

- **Easiest:** use the `branching_question` kind (§3d). Prefer this.
- **Manual (raw_block):** put branch fields on a `check` block's `content`
  and give every target block a stable `content.id` that the branch fields
  reference **by content.id**:
  - `on_correct_block_id`  → the `content.id` of the correct-feedback block
  - `on_incorrect_block_id`→ the `content.id` of the incorrect-feedback block
  - `rejoin_at_block_id`   → the `content.id` of the block both paths merge into

  Order the blocks: the check first, then the correct-feedback block, then
  the incorrect-feedback block, then the rejoin block, then the rest of the
  lesson. Example:

  ```json
  { "kind": "raw_block", "block_type": "check", "content": {
      "id": "q1", "prompt": "Slope of \\(y=3x-2\\)?",
      "choices": ["2", "3", "-2"], "correct_index": 1,
      "on_correct_block_id": "q1_ok", "on_incorrect_block_id": "q1_no", "rejoin_at_block_id": "q1_join" } },
  { "kind": "raw_block", "block_type": "text", "content": { "id": "q1_ok",   "html": "<p>Right — the coefficient of x is the slope.</p>" } },
  { "kind": "raw_block", "block_type": "text", "content": { "id": "q1_no",   "html": "<p>The slope is the coefficient of x, which is 3.</p>" } },
  { "kind": "raw_block", "block_type": "text", "content": { "id": "q1_join", "html": "<p>Onward.</p>" } }
  ```

Rules for manual branching:
- Branch fields reference **`content.id`s, not top-level `id`s.** Give each
  target block a `content.id` and point the branch fields at those exact
  strings.
- Always set `rejoin_at_block_id` so the two paths merge; otherwise the
  learner falls through into the other path's feedback.
- A branch target that doesn't match any block's `content.id` silently
  falls back to linear (the next block in order).

---

## 6. Hard rules and gotchas

- **ids: optional for the compiler, required in practice for checks.** The
  importer generates unique ids automatically when a block has none. But a
  block's `id` (kept as `content.id`) is what lets a re-import recognise the
  block and keep its database id — and student progress is keyed on that
  database id. Give every `check` and `desmos_interactive` block a short
  stable `id` (`practice_volume_to_area`, `angle_observation_check`), keep
  it unique within the spec, and never change it in a revision unless the
  block really is a different item. Text blocks may rely on the generated
  id; the importer matches them on their html.
- **`correct_index` is 0-based.** Across a lesson, vary it among the valid
  choice positions; do not make every correct answer choice A.
- **`choices` need at least 2 entries** on a multiple-choice check, and
  `correct_index` must point inside them. A numeric-entry check
  (`input: "numeric"`) has `answer` instead and no `choices`.
- **Don't invent `question_id`s.** Only use `question_link` with real bank
  UUIDs you were given.
- **Valid `block_type` values:** `text`, `video`, `check`, `question_link`,
  `desmos_interactive`, `lesson_complete`. Nothing else. (Neither the
  compiler nor the validator flags an unknown type up front — it fails at
  save time against the database's CHECK constraint, with a much less
  helpful error. Stick to the list.)
- **`lesson_complete` is optional, at most one, and must be the last block.**
- **Escape JSON properly:** backslashes (`\\`), quotes (`\"`). The whole
  output must be valid JSON (no comments, no trailing commas).
- Keep HTML minimal and well-formed; tables and exotic tags may be
  normalized away if the lesson is later edited in the visual editor.

---

## 7. Reference implementation and compact example

Use these full-quality references when planning a substantial lesson:

- `docs/lesson-template-specs/solving-equations-by-graphing-x-intercepts.json`
  demonstrates exploration before explanation, checks after instruction,
  common variations, preset and scratch calculator states, exact-choice
  comparison, an interface-control image, a gated transfer task, and final
  retrieval.
- `docs/lesson-template-specs/solving-equations-with-regression.json`
  demonstrates a problem-first progression across 31 blocks. It introduces
  regression in plain language, bolds important new terms, separates
  explanations from calculator actions, and returns to the opening
  equation. It teaches one variation at a time, uses explicit transitions,
  fades from guided calculator work to independent transfer, and ends
  with a focused cumulative practice set.

Treat these as models for instructional decisions, not rigid templates. Match
the number and type of blocks to the tool being taught.

The smaller example below is copy-paste-ready and demonstrates the same
sequence without every possible variation:

```json
{
  "title": "Solve Linear Equations by Graphing",
  "description": "Use an x-intercept to solve a one-variable linear equation and report the answer with the original variable.",
  "blocks": [
    {
      "kind": "text",
      "id": "explore",
      "html": "<h2>Start with the graph</h2><p>The graph of \\(3x-12\\) is open. Click the point where it meets the x-axis. What x-value do you see?</p>",
      "calculator": {
        "display": "open",
        "mode": "preset",
        "title": "Click the x-intercept",
        "initial_expressions": [
          { "id": "starter", "latex": "3x-12" }
        ],
        "editable": true,
        "resettable": true,
        "lock_viewport": false
      }
    },
    {
      "kind": "raw_block",
      "id": "observe_check",
      "block_type": "check",
      "content": {
        "prompt": "The graph meets the x-axis at \\((4,0)\\). Which value makes \\(3x-12\\) equal \\(0\\)?",
        "choices": ["\\(x=4\\)", "\\(x=0\\)", "\\(x=-4\\)", "\\(x=12\\)"],
        "correct_index": 0,
        "allow_retry": true,
        "hint": "Use the horizontal coordinate of the intercept.",
        "explanation": "Right. At \\(x=4\\), the graph has height \\(0\\), so \\(3x-12=0\\)."
      }
    },
    {
      "kind": "text",
      "id": "explain_process",
      "html": "<h2>The graphing move</h2><p>An x-intercept is where a graph meets the x-axis, so its vertical coordinate is \\(0\\).</p><ol><li>Get zero on one side of the equation.</li><li>Graph the expression on the other side. A bare expression works; <strong>y=</strong> is optional.</li><li>Click the x-intercept and report its x-value.</li></ol>"
    },
    {
      "kind": "raw_block",
      "id": "rewrite_check",
      "block_type": "check",
      "content": {
        "prompt": "To solve \\(2x+5=17\\) with an x-intercept, which expression should you graph?",
        "choices": ["\\(2x-12\\)", "\\(2x+22\\)", "\\(2x+5\\)", "\\(17\\)"],
        "correct_index": 0,
        "allow_retry": true,
        "hint": "Subtract \\(17\\) from both sides so one side is zero.",
        "explanation": "Yes. Rewriting gives \\(2x-12=0\\), so graph \\(2x-12\\)."
      }
    },
    {
      "kind": "text",
      "id": "different_variable",
      "html": "<h2>Keep the original variable</h2><p>For \\(4t-20=0\\), temporarily graph \\(4x-20\\). Desmos uses x horizontally, but your final answer must still use \\(t\\).</p>",
      "calculator": {
        "display": "open",
        "mode": "preset",
        "title": "Let x stand in for t",
        "initial_expressions": [
          { "id": "variable_swap", "latex": "4x-20" }
        ],
        "editable": true,
        "resettable": true,
        "lock_viewport": false
      }
    },
    {
      "kind": "raw_block",
      "id": "variable_check",
      "block_type": "check",
      "content": {
        "prompt": "The graph of \\(4x-20\\) crosses at \\(x=5\\). What should you report for \\(4t-20=0\\)?",
        "choices": ["\\(t=5\\)", "\\(x=5\\)", "\\(t=-5\\)", "\\(t=20\\)"],
        "correct_index": 0,
        "allow_retry": true,
        "hint": "The x in Desmos was only standing in for the original variable.",
        "explanation": "Exactly. Translate the calculator result back to the original variable: \\(t=5\\)."
      }
    },
    {
      "kind": "desmos_enter_expression",
      "id": "transfer",
      "title": "Build the graph yourself",
      "instructions_html": "<p>Solve \\(5p+7=2\\). Get zero on one side, replace \\(p\\) with \\(x\\), and enter the expression you should graph.</p>",
      "expression": "5x+5",
      "expected_expression": "5x+5",
      "test_values": [-2, 0, 2],
      "require_success": true
    },
    {
      "kind": "raw_block",
      "id": "transfer_solution_check",
      "block_type": "check",
      "content": {
        "prompt": "Your graph crosses the x-axis at \\(x=-1\\). What is the solution to \\(5p+7=2\\)?",
        "choices": ["\\(p=-1\\)", "\\(x=-1\\)", "\\(p=1\\)", "\\(p=-5\\)"],
        "correct_index": 0,
        "allow_retry": true,
        "hint": "Translate the calculator's x-value back to the variable in the original equation.",
        "explanation": "Correct. The temporary graphing variable was x, but the original solution is \\(p=-1\\)."
      }
    },
    {
      "kind": "raw_block",
      "id": "retrieval",
      "block_type": "check",
      "content": {
        "prompt": "Without looking back, which sequence correctly solves an equation with an x-intercept?",
        "choices": [
          "Get zero on one side; graph the other side; find every x-intercept; report the values using the original variable.",
          "Graph only the original left side; use its y-intercept as the solution.",
          "Replace every number with x; use the graph's highest point.",
          "Graph both sides separately; report every point on either graph."
        ],
        "correct_index": 0,
        "allow_retry": true,
        "hint": "Think: zero, graph, intercept, original variable.",
        "explanation": "You have it. That sequence turns each x-intercept into a solution of the original equation."
      }
    },
    {
      "kind": "raw_block",
      "id": "finish",
      "block_type": "lesson_complete",
      "content": {
        "html": "<h2>You have a new SAT tool</h2><p>You can rewrite a linear equation, use a graph to find its solution, and translate the answer back to the original variable.</p>",
        "button_label": "Complete Lesson"
      }
    }
  ]
}
```

---

## 8. How to confirm it works

1. Admin → **Lessons → Import from JSON**. Paste the JSON. The page
   compiles and validates live and reports any errors before you import.
2. Import, open the lesson, and use **Preview as student** to step through
   every block—do not review only the editor cards.
3. Confirm the instructional sequence:
   - every check is answerable from earlier instruction or the immediately
     preceding exploration;
   - every major idea and variation is checked;
   - the transfer task requires the learner to do meaningful work;
   - the final retrieval check asks for the core process or decision rule.
4. Audit every answer choice for SAT authenticity. Remove proof, written-work,
   or other non-SAT response formats. Make each distractor traceable to a
   plausible mathematical or procedural error — a trap in
   `docs/trap-catalog.md`.
5. Run the linter before importing and clear what it reports:

   ```
   node .agents/skills/create-sat-lesson/scripts/lint-lesson-spec.mjs path/to/lesson.json
   ```

   It prints the §2d findings (length cue, key-term echo, absolutes,
   hint gives answer, meta prompt, equivalent choices, retrieval
   distractors, figure references, block runs, retired cadences) and the
   lesson's keyed-longest and same-word-opener rates. Specs committed under
   `docs/lesson-template-specs/` are linted in CI by
   `scripts/check-lesson-specs.mjs`; findings are warnings there, validator
   errors fail the build.
6. Tag the lesson's scope in the editor's Topics panel (section, domain,
   `skill_code`, pattern where one exists). The practice button on the
   completion banner and the two-day retrieval item both depend on it
   (§1).
7. Verify all math delimiters render and every image loads with useful alt
   text. Check that no accidental function notation, terminology, or concept
   falls outside the lesson's stated objective.
8. Exercise every calculator block exactly as a learner would:
   - preset expressions and hidden/visible states are correct;
   - scratch and interactive blocks open ready for typing;
   - no answer the learner should generate is already entered;
   - Reset restores the intended starting graph;
   - a required interactive block accepts equivalent correct input, rejects
     a realistic wrong input, and gates Continue until success.
9. Preview at a normal laptop width and a narrow/mobile width. Confirm the
   lesson and calculator remain usable, the keypad is reachable, images fit,
   and important instructions are not hidden below a clipped panel.
10. Read the entire lesson aloud once. Shorten formal or repetitive sentences,
   define unfamiliar words, and make every instruction state a visible action
   and a purpose.

// The plain-language form for each kind of block in the lesson builder.
//
// Every form edits the same stored content the advanced editor does,
// through a handful of everyday choices. Anything a form does not show
// (block ids, shared prompts) is carried through untouched, except
// grading settings tied to a changed answer.

'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { withEditedNumericAnswer } from '@/lib/lesson/numeric-check.mjs';
import { RichTextEditor } from '@/app/(admin)/admin/lessons/[lessonId]/RichTextEditor';
import { QuestionPicker } from '@/app/(admin)/admin/lessons/[lessonId]/QuestionPicker';
import { MathTextArea, MathTextField } from '@/app/(admin)/admin/lessons/[lessonId]/math-fields';
import { Toggle } from '@/lib/ui/Toggle';
import { PlusIcon, TrashIcon } from '@/lib/ui/icons';
import type { Block, Content } from './block-kinds';
import s from './LessonBuilder.module.css';

const DesmosEditor = dynamic(
  () => import('@/app/(admin)/admin/lessons/[lessonId]/DesmosEditor').then((module) => module.DesmosEditor),
  { loading: () => <p className={s.hint}>Loading calculator settings…</p> },
);

type FormProps = {
  block: Block;
  /** Bumped when the content is replaced from outside (AI assist, undo). */
  revision: number;
  onChange: (next: Content) => void;
};

export function BlockForm(props: FormProps) {
  switch (props.block.block_type) {
    case 'text':
      return <ExplanationForm {...props} />;
    case 'video':
      return <VideoForm {...props} />;
    case 'check':
      return <QuickQuestionForm {...props} />;
    case 'question_link':
      return <PracticeQuestionForm {...props} />;
    case 'desmos_interactive':
      return <GraphingForm {...props} />;
    case 'lesson_complete':
      return <FinishForm {...props} />;
    default:
      return <p className={s.note}>This block was made in the advanced editor and can&rsquo;t be changed here.</p>;
  }
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');

function ExplanationForm({ block, revision, onChange }: FormProps) {
  const c = block.content;
  return (
    <div className={s.field}>
      <span className={s.fieldLabel}>What students read</span>
      <div className={s.rich}>
        <RichTextEditor
          key={revision}
          html={str(c.html)}
          onChange={(html) => onChange({ ...c, html })}
          label="Explanation"
        />
      </div>
      <span className={s.hint}>Use the toolbar for bold text, lists, math and pictures.</span>
    </div>
  );
}

function VideoForm({ block, onChange }: FormProps) {
  const c = block.content;
  return (
    <>
      <label className={s.field}>
        <span className={s.fieldLabel}>Video link</span>
        <input
          className={s.input}
          type="url"
          value={str(c.url)}
          placeholder="Paste a YouTube or Vimeo link"
          onChange={(e) => onChange({ ...c, url: e.target.value })}
        />
      </label>
      <label className={s.field}>
        <span className={s.fieldLabel}>Caption <span className={s.optional}>optional</span></span>
        <input
          className={s.input}
          type="text"
          value={str(c.caption)}
          placeholder="One line about what to watch for"
          onChange={(e) => onChange({ ...c, caption: e.target.value })}
        />
      </label>
    </>
  );
}

function QuickQuestionForm({ block, revision, onChange }: FormProps) {
  const c = block.content;
  const numeric = c.input === 'numeric';
  const beforeEdit = useRef<Content | null>(null);
  const choices: string[] = Array.isArray(c.choices) ? c.choices.map((choice) => String(choice ?? '')) : [];
  const correctIndex = typeof c.correct_index === 'number' ? c.correct_index : 0;
  const set = (key: string, value: unknown) => onChange({ ...c, [key]: value });

  // A question is answered by picking a choice or by typing a number,
  // never both, so switching swaps the answer fields wholesale.
  function setAnswerType(next: 'choice' | 'numeric') {
    if ((next === 'numeric') === numeric) return;
    const rest = { ...c };
    if (next === 'numeric') {
      delete rest.choices;
      delete rest.correct_index;
      onChange({ ...rest, input: 'numeric', answer: str(c.answer) });
    } else {
      delete rest.input;
      delete rest.answer;
      delete rest.accept;
      delete rest.tolerance;
      onChange({ ...rest, choices: choices.length >= 2 ? choices : ['', '', '', ''], correct_index: 0 });
    }
  }

  function setChoice(i: number, value: string) {
    const next = [...choices];
    next[i] = value;
    set('choices', next);
  }

  function removeChoice(i: number) {
    const next = choices.filter((_, idx) => idx !== i);
    // Keep the same choice marked correct where it still exists.
    let nextCorrect = correctIndex;
    if (i === correctIndex) nextCorrect = 0;
    else if (i < correctIndex) nextCorrect = correctIndex - 1;
    onChange({ ...c, choices: next, correct_index: Math.max(0, Math.min(nextCorrect, next.length - 1)) });
  }

  return (
    <>
      <MathTextArea
        label="Question"
        value={str(c.prompt)}
        onChange={(v) => set('prompt', v)}
        rows={2}
        placeholder="What do you want to ask?"
      />

      <div className={s.field}>
        <span className={s.fieldLabel}>How do students answer?</span>
        <div className={s.segmented} role="radiogroup" aria-label="How do students answer?">
          <button
            type="button"
            role="radio"
            aria-checked={!numeric}
            className={`${s.segment} ${!numeric ? s.segmentOn : ''}`}
            onClick={() => setAnswerType('choice')}
          >
            Pick from choices
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={numeric}
            className={`${s.segment} ${numeric ? s.segmentOn : ''}`}
            onClick={() => setAnswerType('numeric')}
          >
            Type a number
          </button>
        </div>
      </div>

      {numeric ? (
        <>
          <label className={s.field}>
            <span className={s.fieldLabel}>Correct answer</span>
            <input
              className={`${s.input} ${s.inputShort}`}
              type="text"
              value={String(c.answer ?? '')}
              placeholder="12.5 or 25/2"
              onFocus={() => { beforeEdit.current = c; }}
              onBlur={() => { beforeEdit.current = null; }}
              onChange={(e) => onChange(withEditedNumericAnswer(c, e.target.value, beforeEdit.current ?? c))}
            />
            <span className={s.hint}>
              A number, decimal or fraction, the way a student would type it. Matching fractions and decimals both count.
            </span>
          </label>
          <NumericGrading key={revision} content={c} onChange={onChange} />
        </>
      ) : (
        <div className={s.field}>
          <span className={s.fieldLabel}>Answer choices</span>
          <span className={s.hint}>Select the circle next to the correct answer.</span>
          <div className={s.choices}>
            {choices.map((choice, i) => {
              const letter = String.fromCharCode(65 + i);
              const correct = i === correctIndex;
              return (
                <div key={i} className={`${s.choice} ${correct ? s.choiceCorrect : ''}`}>
                  <input
                    type="radio"
                    className={s.choiceRadio}
                    name={`correct-${block.id}`}
                    checked={correct}
                    onChange={() => set('correct_index', i)}
                    aria-label={`Choice ${letter} is the correct answer`}
                  />
                  <div className={s.choiceField}>
                    <MathTextField
                      label={correct ? `Choice ${letter} · correct answer` : `Choice ${letter}`}
                      value={choice}
                      onChange={(v) => setChoice(i, v)}
                    />
                  </div>
                  <button
                    type="button"
                    className={s.iconBtn}
                    onClick={() => removeChoice(i)}
                    disabled={choices.length <= 2}
                    aria-label={`Remove choice ${letter}`}
                    title="Remove this choice"
                  >
                    <TrashIcon size={16} />
                  </button>
                </div>
              );
            })}
          </div>
          {choices.length < 5 && (
            <button type="button" className={s.linkBtn} onClick={() => set('choices', [...choices, ''])}>
              <PlusIcon size={14} /> Add a choice
            </button>
          )}
        </div>
      )}

      <MathTextArea
        label="Explanation shown after they answer"
        value={str(c.explanation)}
        onChange={(v) => set('explanation', v)}
        rows={2}
        placeholder="Why the right answer is right"
      />

      <SwitchRow
        label="Let students try again after a wrong answer"
        detail="They get a hint and another try before the answer is shown."
        checked={Boolean(c.allow_retry)}
        onChange={(on) => set('allow_retry', on)}
      />
      {Boolean(c.allow_retry) && (
        <MathTextArea
          label="Hint after a wrong answer"
          value={str(c.hint)}
          onChange={(v) => set('hint', v)}
          rows={2}
          placeholder="Point them at the step to look at again, without giving the answer"
        />
      )}
      {Boolean(c.allow_retry) && (
        <MathTextArea
          label="Worked solution shown after two misses (optional)"
          value={str(c.solution)}
          onChange={(v) => {
            // An empty solution is not valid; no solution falls back to the explanation.
            const next = { ...c };
            if (v.trim()) next.solution = v;
            else delete next.solution;
            onChange(next);
          }}
          rows={3}
          placeholder="The full steps, one per line. Leave blank to show the explanation instead."
        />
      )}
    </>
  );
}

function NumericGrading({ content, onChange }: { content: Content; onChange: (next: Content) => void }) {
  const [toleranceDraft, setToleranceDraft] = useState<string | null>(null);
  const answers = Array.isArray(content.accept) ? content.accept.map(String) : [];
  function changeAnswers(next: string[]) {
    const updated = { ...content };
    if (next.length) updated.accept = next;
    else delete updated.accept;
    onChange(updated);
  }
  return (
    <details className={s.extraControls}>
      <summary>Accepted answers and rounding</summary>
      <div className={s.extraFields}>
        <p className={s.hint}>Equivalent fractions and decimals already count. Add another answer only if it should also be accepted.</p>
        {answers.map((answer, index) => (
          <div key={index} className={s.choice}>
            <label className={`${s.field} ${s.choiceField}`}>
              <span className={s.fieldLabel}>Additional answer {index + 1}</span>
              <input className={s.input} type="text" value={answer}
                onChange={(e) => changeAnswers(answers.map((value, i) => i === index ? e.target.value : value))}
              />
            </label>
            <button type="button" className={s.iconBtn} aria-label={`Remove additional answer ${index + 1}`}
              onClick={() => changeAnswers(answers.filter((_, i) => i !== index))}
            >
              <TrashIcon size={16} />
            </button>
          </div>
        ))}
        <button type="button" className={s.linkBtn} onClick={() => changeAnswers([...answers, ''])}>
          <PlusIcon size={14} /> Add an accepted answer
        </button>
        <label className={s.field}>
          <span className={s.fieldLabel}>Rounding tolerance <span className={s.optional}>optional</span></span>
          <input className={`${s.input} ${s.inputShort}`} type="text" inputMode="decimal"
            placeholder="0.01" value={toleranceDraft ?? String(content.tolerance ?? '')}
            onBlur={() => setToleranceDraft(null)}
            onChange={(e) => {
              const value = e.target.value;
              setToleranceDraft(value);
              const next = { ...content };
              if (!value.trim()) delete next.tolerance;
              else next.tolerance = /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()) && Number.isFinite(Number(value))
                ? Number(value) : value;
              onChange(next);
            }}
          />
          <span className={s.hint}>How far a response can be from an accepted answer. Use 0 or leave blank for exact grading.</span>
        </label>
      </div>
    </details>
  );
}

function PracticeQuestionForm({ block, revision, onChange }: FormProps) {
  return (
    <div className={s.field}>
      <span className={s.fieldLabel}>Choose a question</span>
      <span className={s.hint}>Search the question bank, then select the one you want students to try.</span>
      <QuestionPicker key={revision} content={block.content} onChange={onChange} />
    </div>
  );
}

const escapeHtml = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const AUTO_SOLUTION = /^<p>Type <strong>[^<]*<\/strong> into the calculator\.<\/p>$/;

function GraphingForm({ block, revision, onChange }: FormProps) {
  const [advanced, setAdvanced] = useState(false);
  const c = block.content;
  const validation = (c.validation ?? {}) as Content;
  const feedback = (c.feedback ?? {}) as Content;
  const progression = (c.progression ?? {}) as Content;
  const expected = Array.isArray(validation.expected) ? validation.expected.map(String) : [];
  // The simple form covers the common activity: type one expression and
  // have it checked. Activities built with sliders, tables or comparisons
  // keep their setup; only the words are edited here.
  const simple = validation.mode === 'equivalent' && expected.length <= 1;
  const mustSucceed = progression.require_success === true;

  // A student who must get it right also needs a way out: after three
  // misses the answer is shown. Only fills in the answer text when the
  // tutor has not written their own.
  function withWayOut(next: Content, expression: string, gate: boolean): Content {
    if (!gate) return next;
    const fb = { ...((next.feedback ?? {}) as Content) };
    const current = str(fb.solution_html);
    if (current && !AUTO_SOLUTION.test(current)) return next;
    if (!expression.trim()) return next;
    fb.reveal_solution_after_attempts = fb.reveal_solution_after_attempts ?? 3;
    fb.solution_html = `<p>Type <strong>${escapeHtml(expression.trim())}</strong> into the calculator.</p>`;
    return { ...next, feedback: fb };
  }

  // A template from Calculator setup replaces the whole activity. Keep
  // the slide's id so paths that lead here still do, and reload the
  // instructions box, which only reads its starting text once.
  const [setupVersion, setSetupVersion] = useState(0);
  function updateAdvancedSetup(incoming: Content) {
    const next = c.id != null && incoming.id !== c.id ? { ...incoming, id: c.id } : incoming;
    if (str(next.instructions_html) !== str(c.instructions_html)) setSetupVersion((n) => n + 1);
    const rules = (next.validation ?? {}) as Content;
    const nextFeedback = (next.feedback ?? {}) as Content;
    const solution = str(nextFeedback.solution_html);
    const targets = Array.isArray(rules.expected) ? rules.expected : [];
    const target = targets.length === 1 ? String(targets[0]).trim() : '';
    // Keep a generated one-expression solution in sync with changes made in
    // either editor. Never carry it into a different checking mode, or touch
    // instructions the author wrote.
    if (solution && AUTO_SOLUTION.test(solution) && solution === str(feedback.solution_html)) {
      if (rules.mode === 'equivalent' && target && target !== expected[0]) {
        onChange(withWayOut(next, target, ((next.progression ?? {}) as Content).require_success === true));
        return;
      }
      if ((rules.mode !== validation.mode || (expected.length === 1 && !target)) && (rules.mode !== 'equivalent' || !target)) {
        const rest = { ...nextFeedback };
        delete rest.solution_html;
        delete rest.reveal_solution_after_attempts;
        onChange({ ...next, feedback: rest });
        return;
      }
    }
    onChange(next);
  }

  return (
    <>
      <label className={s.field}>
        <span className={s.fieldLabel}>Title</span>
        <input
          className={s.input}
          type="text"
          value={str(c.title)}
          placeholder="Graph the line"
          onChange={(e) => onChange({ ...c, title: e.target.value })}
        />
      </label>
      <div className={s.field}>
        <span className={s.fieldLabel}>Instructions for students</span>
        <div className={s.rich}>
          <RichTextEditor
            key={`${revision}:${setupVersion}`}
            html={str(c.instructions_html)}
            onChange={(html) => onChange({ ...c, instructions_html: html })}
            label="Instructions for students"
          />
        </div>
      </div>
      <MathTextArea
        label="Note under the instructions (optional)"
        value={str(c.caption_html)}
        onChange={(v) => {
          const next = { ...c };
          if (v.trim()) next.caption_html = v;
          else delete next.caption_html;
          onChange(next);
        }}
        rows={2}
        placeholder="A short line, such as what to notice on the graph"
      />
      {simple ? (
        <>
          <label className={s.field}>
            <span className={s.fieldLabel}>What should students type into the calculator?</span>
            <input
              className={`${s.input} ${s.inputMono}`}
              type="text"
              value={expected[0] ?? ''}
              placeholder="y=2x+1"
              spellCheck={false}
              onChange={(e) =>
                onChange(
                  withWayOut(
                    { ...c, validation: { ...validation, expected: [e.target.value] } },
                    e.target.value,
                    mustSucceed,
                  ),
                )
              }
            />
            <span className={s.hint}>
              Written the way it&rsquo;s typed in Desmos. Any equal form counts, so y=2x+1 and y=1+2x both pass.
            </span>
          </label>
          <SwitchRow
            label="Students must get it right to move on"
            detail="After three misses the answer is shown so nobody gets stuck."
            checked={mustSucceed}
            onChange={(on) =>
              onChange(
                withWayOut({ ...c, feedback, progression: { ...progression, require_success: on } }, expected[0] ?? '', on),
              )
            }
          />
        </>
      ) : (
        <p className={s.note}>
          This activity has custom settings. Open Calculator setup to edit how it works.
        </p>
      )}
      <details className={s.extraControls} onToggle={(e) => setAdvanced(e.currentTarget.open)}>
        <summary>Calculator setup</summary>
        {advanced && (
          <div className={s.extraFields}>
            <DesmosEditor key={revision} content={c} tutor onChange={updateAdvancedSetup} />
          </div>
        )}
      </details>
    </>
  );
}

function FinishForm({ block, revision, onChange }: FormProps) {
  const c = block.content;
  return (
    <>
      <div className={s.field}>
        <span className={s.fieldLabel}>Closing message</span>
        <div className={s.rich}>
          <RichTextEditor
            key={revision}
            html={str(c.html)}
            onChange={(html) => onChange({ ...c, html })}
            label="Closing message"
          />
        </div>
      </div>
      <label className={s.field}>
        <span className={s.fieldLabel}>Button text</span>
        <input
          className={`${s.input} ${s.inputShort}`}
          type="text"
          value={str(c.button_label)}
          placeholder="Complete Lesson"
          onChange={(e) => onChange({ ...c, button_label: e.target.value })}
        />
      </label>
    </>
  );
}

function SwitchRow({
  label,
  detail,
  checked,
  onChange,
}: {
  label: string;
  detail: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className={s.switchRow}>
      <Toggle checked={checked} onChange={onChange} label={label} />
      <div>
        <div className={s.switchLabel}>{label}</div>
        <div className={s.hint}>{detail}</div>
      </div>
    </div>
  );
}

// Everything about how a graphing activity works, in plain words.
//
// The advanced editor shows these settings by their stored names. Here
// each one is a question a tutor can answer: what students start with,
// how their answer is checked, what help they get, and whether the
// activity runs over several slides. It edits the same stored content
// (lib/lesson/desmos-interactive.mjs); settings with no control here,
// such as regression checks, are carried through untouched.

'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Button } from '@/lib/ui/Button';
import { Toggle } from '@/lib/ui/Toggle';
import { PlusIcon, TrashIcon } from '@/lib/ui/icons';
import { DESMOS_API_KEY } from '@/lib/config/desmos';
import { cleanupDesmosContent, createDesmosTemplate } from '@/lib/lesson/desmos-form-utils.mjs';
import { MathTextArea } from '@/app/(admin)/admin/lessons/[lessonId]/math-fields';
import type { Content } from './block-kinds';
import s from './LessonBuilder.module.css';

type Calc = {
  getState?: () => unknown;
  getExpressions?: () => Array<{ latex?: string; hidden?: boolean }>;
};

const DesmosPanel = dynamic(
  () => import('@/lib/ui/DesmosPanel').then((module) => module.DesmosPanel),
  { ssr: false, loading: () => <p className={s.hint}>Loading the calculator…</p> },
) as unknown as (props: {
  isOpen: boolean;
  fitToContainer?: boolean;
  initialState?: unknown;
  initialExpressions?: unknown[];
  onCalcReady?: (calc: Calc | null) => void;
}) => React.ReactElement;

const EXAMPLES = [
  ['enter', 'Type one equation', 'Students type an equation and it is checked.'],
  ['compare', 'Compare two expressions', 'Students enter two expressions and find out whether they are equal.'],
  ['slider_setup', 'Create sliders', 'Students type an expression with letters in it and add a slider for each letter.'],
  ['slider_move', 'Move the sliders', 'Students move sliders and watch how the graph changes.'],
] as const;

const CHECKS = [
  ['equivalent', 'Any equal form counts', 'y=2x+1 and y=1+2x are both right.'],
  ['normalized', 'It must be written the same way', 'Only the form you give is right. Spacing does not matter.'],
  ['compare_expressions', 'Two expressions must be equal to each other', 'Students enter two expressions of their own. They pass when the two are equal.'],
  ['state', 'Only the calculator rules below', 'No answer is compared. Students pass when the calculator meets the rules below.'],
] as const;

// When each hint is shown. The stored value is on the left.
export const MISTAKES: Array<[string, string]> = [
  ['missing_y_equals', 'They left out “y =”'],
  ['likely_parentheses_error', 'Their parentheses look wrong'],
  ['uses_forbidden_variables', 'They used a letter that is not allowed'],
  ['too_few_expressions', 'They entered too few expressions'],
  ['too_many_expressions', 'They entered too many expressions'],
  ['missing_second_expression', 'They entered only one of the two expressions'],
  ['expressions_not_comparable', 'Their two expressions are not equal'],
  ['missing_required_slider', 'A slider they need is missing'],
  ['slider_not_moved', 'They have not moved a slider'],
  ['slider_still_default', 'Their sliders are still at the starting values'],
  ['missing_table', 'They have not made a table'],
  ['table_rows_mismatch', 'Their table does not match the data'],
  ['missing_regression', 'They have not run a regression'],
  ['missing_parameter', 'A value from the regression is missing'],
  ['parameter_mismatch', 'A value from the regression is wrong'],
];

const obj = (value: unknown): Content =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Content) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const splitCommas = (text: string) => text.split(',').map((item) => item.trim()).filter(Boolean);

export function GraphingSetup({ content, onChange }: { content: Content; onChange: (next: Content) => void }) {
  const calc = useRef<Calc | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pendingExample, setPendingExample] = useState<string | null>(null);
  // The embedded calculator reads its starting graph once. A new key
  // reloads it when an example replaces the activity.
  const [calcVersion, setCalcVersion] = useState(0);

  const validation = obj(content.validation);
  const rules = obj(validation.state_rules);
  const feedback = obj(content.feedback);
  const progression = obj(content.progression);
  const goal = obj(content.goal);
  const mode = str(validation.mode) || 'equivalent';
  const expected = list(validation.expected).map(String);
  const starting = list(content.initial_expressions).map(obj);
  const mistakeHints = list(feedback.targeted_hints).map(obj);
  const tryHints = list(feedback.attempt_based_hints).map(obj);
  const sliderStarts = Object.entries(obj(rules.slider_initial_values));
  const inSeries = Boolean(str(content.workflow_id) || content.step_index || content.total_steps || str(content.step_label));
  const [series, setSeries] = useState(inSeries);

  const emit = (next: Content) => onChange(cleanupDesmosContent({ ...next, type: 'desmos_interactive' }) as Content);
  const set = (patch: Content) => emit({ ...content, ...patch });
  const setValidation = (patch: Content) => set({ validation: { ...validation, ...patch } });
  const setRule = (key: string, value: unknown) => {
    const next = { ...rules };
    if (value === undefined || value === '' || value === false) delete next[key];
    else next[key] = value;
    setValidation({ state_rules: next });
  };
  const setFeedback = (patch: Content) => set({ feedback: { ...feedback, ...patch } });

  function applyExample(kind: string) {
    emit(createDesmosTemplate(kind) as Content);
    setPendingExample(null);
    setSeries(false);
    setCalcVersion((n) => n + 1);
    setNote(null);
  }

  function chooseCheck(next: string) {
    if (next === mode) return;
    if (next !== 'compare_expressions') {
      setValidation({ mode: next });
      return;
    }
    // Comparing needs two expressions and numbers to test them with.
    set({
      goal: { ...goal, type: 'multi_expression', required_count: 2 },
      validation: {
        ...validation,
        mode: next,
        comparison: 'equivalent',
        test_values: list(validation.test_values).length ? validation.test_values : [-2, 0, 2],
        state_rules: { ...rules, min_expressions: 2, max_expressions: 2 },
      },
    });
  }

  function captureStart() {
    const state = calc.current?.getState?.();
    if (!state || typeof state !== 'object') {
      setNote('The calculator is still loading. Try again in a moment.');
      return;
    }
    set({ initial_state: state });
    setNote('Students will start with this graph. Remember to save the draft.');
  }

  function removeStart() {
    const next = { ...content };
    delete next.initial_state;
    emit(next);
    setNote('Starting graph removed.');
  }

  function captureAnswer() {
    const visible = (calc.current?.getExpressions?.() ?? [])
      .filter((row) => typeof row?.latex === 'string' && row.latex.trim() && !row.hidden)
      .map((row) => String(row.latex).trim());
    if (visible.length === 0) {
      setNote('Type the correct answer into the calculator first.');
      return;
    }
    setValidation({
      expected: visible,
      state_rules: { ...rules, min_expressions: visible.length, max_expressions: visible.length, require_visible_only: true },
      ...(mode === 'equivalent' && list(validation.test_values).length === 0
        ? { test_values: [-2, 0, 2, 4], tolerance: validation.tolerance ?? 0.000001 }
        : {}),
    });
    setNote(`The correct answer is now what is in the calculator (${visible.length} ${visible.length === 1 ? 'expression' : 'expressions'}).`);
  }

  const setStarting = (next: Content[]) => set({ initial_expressions: next });
  const setMistakeHints = (next: Content[]) => setFeedback({ targeted_hints: next });
  const setTryHints = (next: Content[]) => setFeedback({ attempt_based_hints: next });
  const setSliderStarts = (next: Array<[string, unknown]>) =>
    setRule('slider_initial_values', Object.fromEntries(next.filter(([name]) => name.trim())));

  const compares = mode === 'compare_expressions';
  const hasAnswer = mode === 'equivalent' || mode === 'normalized';
  const usesNumbers = mode === 'equivalent' || compares;

  return (
    <div className={s.extraFields}>
      <Group title="Start from an example" hint="Pick the kind of activity closest to what you want, then change the details. An example replaces everything in this activity, including the title and instructions.">
        <div className={s.exampleGrid}>
          {EXAMPLES.map(([kind, label, blurb]) => (
            <button key={kind} type="button" className={s.exampleTile} onClick={() => setPendingExample(kind)}>
              <strong>{label}</strong>
              <span>{blurb}</span>
            </button>
          ))}
        </div>
        {pendingExample && (
          <div className={`${s.confirmRow} ${s.confirmInline}`} role="alert">
            <span>Replace this activity with the “{EXAMPLES.find(([kind]) => kind === pendingExample)?.[1]}” example?</span>
            <Button type="button" size="sm" variant="remove" onClick={() => applyExample(pendingExample)}>Replace</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setPendingExample(null)}>Keep mine</Button>
          </div>
        )}
      </Group>

      <Group title="What students start with" hint="Students open the activity with an empty calculator unless you give them something to start from.">
        {DESMOS_API_KEY ? (
          <div className={s.calcHost}>
            <DesmosPanel
              key={calcVersion}
              isOpen
              fitToContainer
              initialState={content.initial_state ?? null}
              initialExpressions={starting}
              onCalcReady={(ready) => { calc.current = ready; }}
            />
          </div>
        ) : (
          <p className={s.note}>The calculator can’t load here right now. You can still fill in everything below.</p>
        )}
        <div className={s.assistActions}>
          <Button type="button" size="sm" onClick={captureStart} disabled={!DESMOS_API_KEY}>Use this as the starting graph</Button>
          {hasAnswer && (
            <Button type="button" size="sm" variant="secondary" onClick={captureAnswer} disabled={!DESMOS_API_KEY}>
              Use this as the correct answer
            </Button>
          )}
          {Boolean(content.initial_state) && (
            <Button type="button" size="sm" variant="remove" onClick={removeStart}>Remove starting graph</Button>
          )}
        </div>
        <span className={s.hint} aria-live="polite">
          {note ?? 'Build a graph in the calculator, then choose a button. What you type there is not kept until you do.'}
        </span>

        {content.initial_state ? (
          <p className={s.note}>Students start with the graph you saved. Remove it to list starting expressions one by one instead.</p>
        ) : (
          <>
            {starting.map((row, index) => (
              <div key={index} className={s.rowCard}>
                <label className={s.field}>
                  <span className={s.fieldLabel}>Starting expression {index + 1}</span>
                  <input
                    className={`${s.input} ${s.inputMono}`}
                    type="text"
                    spellCheck={false}
                    value={str(row.latex)}
                    placeholder="y=2x+1"
                    onChange={(e) => setStarting(starting.map((item, i) => (i === index ? { ...item, latex: e.target.value } : item)))}
                  />
                </label>
                <Switch
                  label="Start with this graph switched off"
                  detail="Students turn it on by clicking the colored circle next to it."
                  checked={row.hidden === true}
                  onChange={(on) => setStarting(starting.map((item, i) => (i === index ? { ...item, hidden: on } : item)))}
                />
                <RemoveButton label={`Remove starting expression ${index + 1}`} onClick={() => setStarting(starting.filter((_, i) => i !== index))} />
              </div>
            ))}
            <AddButton onClick={() => setStarting([...starting, { id: crypto.randomUUID(), latex: '', hidden: false }])}>
              Add a starting expression
            </AddButton>
          </>
        )}
      </Group>

      <Group title="How the answer is checked">
        <div className={s.optionList} role="radiogroup" aria-label="How the answer is checked">
          {CHECKS.map(([value, label, detail]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              className={`${s.option} ${mode === value ? s.optionOn : ''}`}
              onClick={() => chooseCheck(value)}
            >
              <strong>{label}</strong>
              <span>{detail}</span>
            </button>
          ))}
        </div>

        {hasAnswer && (
          <label className={s.field}>
            <span className={s.fieldLabel}>Correct answer</span>
            <LinesInput
              value={expected}
              rows={Math.max(2, expected.length)}
              placeholder="y=2x+1"
              onChange={(next) => setValidation({ expected: next })}
            />
            <span className={s.hint}>
              Typed the way it’s typed in the calculator. If students must enter more than one expression, put each on its own line.
            </span>
          </label>
        )}

        <label className={s.field}>
          <span className={s.fieldLabel}>How many expressions do students need to enter?</span>
          <NumberInput
            value={goal.required_count}
            min={1}
            placeholder="1"
            onChange={(count) => set({
              goal: { ...goal, type: (count ?? 1) > 1 ? 'multi_expression' : 'enter_expression', required_count: count ?? 1 },
            })}
          />
        </label>

        {usesNumbers && (
          <>
            <label className={s.field}>
              <span className={s.fieldLabel}>Numbers to test with</span>
              <CommaInput
                value={list(validation.test_values).map(String)}
                placeholder="-2, 0, 2"
                onChange={(next) => setValidation({ test_values: next.map(Number).filter(Number.isFinite) })}
              />
              <span className={s.hint}>
                To decide whether two expressions are equal, each is worked out with these values of x and the results are compared.
                A few different numbers separated by commas is enough. Avoid numbers where the expression has no value, such as dividing by zero.
              </span>
            </label>
            <label className={s.field}>
              <span className={s.fieldLabel}>How close counts as equal <span className={s.optional}>optional</span></span>
              <NumberInput
                value={validation.tolerance}
                min={0}
                step="any"
                placeholder="0.000001"
                onChange={(value) => {
                  const next = { ...validation };
                  if (value == null) delete next.tolerance;
                  else next.tolerance = value;
                  set({ validation: next });
                }}
              />
              <span className={s.hint}>Leave this alone unless answers are rounded. A larger number accepts answers that are a little off.</span>
            </label>
          </>
        )}
      </Group>

      <Group title="Rules for what’s in the calculator" hint="These are checked when the student submits. Leave any of them blank or off if it doesn’t matter.">
        <div className={s.pair}>
          <label className={s.field}>
            <span className={s.fieldLabel}>Fewest expressions allowed</span>
            <NumberInput value={rules.min_expressions} min={0} onChange={(value) => setRule('min_expressions', value ?? undefined)} />
          </label>
          <label className={s.field}>
            <span className={s.fieldLabel}>Most expressions allowed</span>
            <NumberInput value={rules.max_expressions} min={0} onChange={(value) => setRule('max_expressions', value ?? undefined)} />
          </label>
        </div>
        <Switch
          label="Only count graphs that are switched on"
          detail="Expressions the student has hidden are ignored."
          checked={rules.require_visible_only === true}
          onChange={(on) => setRule('require_visible_only', on)}
        />
        <label className={s.field}>
          <span className={s.fieldLabel}>Letters the answer must use <span className={s.optional}>optional</span></span>
          <CommaInput value={list(rules.must_include_variables).map(String)} placeholder="x, y" onChange={(next) => setRule('must_include_variables', next)} />
        </label>
        <label className={s.field}>
          <span className={s.fieldLabel}>Letters the answer must not use <span className={s.optional}>optional</span></span>
          <CommaInput value={list(rules.must_not_include_variables).map(String)} placeholder="t" onChange={(next) => setRule('must_not_include_variables', next)} />
          <span className={s.hint}>Useful when the problem uses a different letter and students should rewrite it with x.</span>
        </label>
        <label className={s.field}>
          <span className={s.fieldLabel}>Sliders students need <span className={s.optional}>optional</span></span>
          <CommaInput value={list(rules.required_sliders).map(String)} placeholder="a, b" onChange={(next) => setRule('required_sliders', next)} />
          <span className={s.hint}>The letter each slider controls, separated by commas.</span>
        </label>
        <Switch
          label="Students must add the sliders themselves"
          detail="Turn on when making the slider is part of the task."
          checked={rules.require_slider_creation === true}
          onChange={(on) => setRule('require_slider_creation', on)}
        />
        <Switch
          label="Students must move a slider"
          detail="The activity is not complete until at least one slider has been moved."
          checked={rules.require_slider_movement === true}
          onChange={(on) => setRule('require_slider_movement', on)}
        />
        <Switch
          label="Don’t accept sliders left where they started"
          detail="Students have to change a slider from its starting value before checking."
          checked={rules.forbid_default_slider_values_on_submit === true}
          onChange={(on) => setRule('forbid_default_slider_values_on_submit', on)}
        />
        {sliderStarts.map(([name, value], index) => (
          <div key={index} className={s.rowCard}>
            <div className={s.pair}>
              <label className={s.field}>
                <span className={s.fieldLabel}>Slider letter</span>
                <input
                  className={`${s.input} ${s.inputShort}`}
                  type="text"
                  value={name}
                  placeholder="a"
                  onChange={(e) => setSliderStarts(sliderStarts.map((row, i) => (i === index ? [e.target.value, row[1]] : row)))}
                />
              </label>
              <label className={s.field}>
                <span className={s.fieldLabel}>Starts at</span>
                <NumberInput
                  value={value}
                  step="any"
                  onChange={(next) => setSliderStarts(sliderStarts.map((row, i) => (i === index ? [row[0], next ?? 0] : row)))}
                />
              </label>
            </div>
            <RemoveButton label={`Remove the starting value for slider ${name}`} onClick={() => setSliderStarts(sliderStarts.filter((_, i) => i !== index))} />
          </div>
        ))}
        <AddButton onClick={() => setSliderStarts([...sliderStarts, [nextSliderName(sliderStarts.map(([name]) => name)), 1]])}>
          Add a slider’s starting value
        </AddButton>
        <span className={s.hint}>A slider’s starting value is how the activity knows whether the student has moved it.</span>
      </Group>

      <Group title="Feedback and hints">
        <MathTextArea label="Message when they get it right" value={str(feedback.success_message_html)} onChange={(v: string) => setFeedback({ success_message_html: v })} rows={2} />
        <MathTextArea label="Message when they should try again" value={str(feedback.retry_message_html)} onChange={(v: string) => setFeedback({ retry_message_html: v })} rows={2} />

        <span className={s.fieldLabel}>Hints for a specific mistake</span>
        <span className={s.hint}>Shown in place of the try-again message when the student makes that mistake.</span>
        {mistakeHints.map((hint, index) => (
          <div key={index} className={s.rowCard}>
            <label className={s.field}>
              <span className={s.fieldLabel}>When</span>
              <select
                className={s.select}
                value={str(hint.trigger)}
                onChange={(e) => setMistakeHints(mistakeHints.map((item, i) => (i === index ? { ...item, trigger: e.target.value } : item)))}
              >
                {MISTAKES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <MathTextArea
              label="Show this hint"
              value={str(hint.message_html)}
              onChange={(v: string) => setMistakeHints(mistakeHints.map((item, i) => (i === index ? { ...item, message_html: v } : item)))}
              rows={2}
            />
            <RemoveButton label={`Remove hint ${index + 1}`} onClick={() => setMistakeHints(mistakeHints.filter((_, i) => i !== index))} />
          </div>
        ))}
        <AddButton onClick={() => setMistakeHints([...mistakeHints, { trigger: 'missing_y_equals', message_html: '' }])}>
          Add a hint for a mistake
        </AddButton>

        <span className={s.fieldLabel}>Hints after several tries</span>
        {tryHints.map((hint, index) => (
          <div key={index} className={s.rowCard}>
            <label className={s.field}>
              <span className={s.fieldLabel}>After this many tries</span>
              <NumberInput
                value={hint.min_attempts}
                min={1}
                onChange={(value) => setTryHints(tryHints.map((item, i) => (i === index ? { ...item, min_attempts: value ?? 1 } : item)))}
              />
            </label>
            <MathTextArea
              label="Show this hint"
              value={str(hint.message_html)}
              onChange={(v: string) => setTryHints(tryHints.map((item, i) => (i === index ? { ...item, message_html: v } : item)))}
              rows={2}
            />
            <RemoveButton label={`Remove the hint after ${String(hint.min_attempts ?? '')} tries`} onClick={() => setTryHints(tryHints.filter((_, i) => i !== index))} />
          </div>
        ))}
        <AddButton onClick={() => setTryHints([...tryHints, { min_attempts: 2, message_html: '' }])}>
          Add a hint after several tries
        </AddButton>

        <label className={s.field}>
          <span className={s.fieldLabel}>Show the answer after this many tries <span className={s.optional}>optional</span></span>
          <NumberInput
            value={feedback.reveal_solution_after_attempts}
            min={1}
            placeholder="3"
            onChange={(value) => setFeedback({ reveal_solution_after_attempts: value ?? null })}
          />
        </label>
        <MathTextArea label="The answer to show" value={str(feedback.solution_html)} onChange={(v: string) => setFeedback({ solution_html: v })} rows={2} />
      </Group>

      <Group title="Moving on">
        <Switch
          label="Students must get it right to move on"
          detail="If this is on, set “Show the answer after this many tries” above so nobody gets stuck."
          checked={progression.require_success === true}
          onChange={(on) => set({ progression: { ...progression, require_success: on } })}
        />
      </Group>

      <Group title="An activity over several slides" hint="Use this when one task is split into steps on separate slides, for example graph a line on one slide and add a second line on the next.">
        <Switch
          label="This slide is one step of a longer activity"
          detail="Students see which step they are on, and can keep the same graph from step to step."
          checked={series}
          onChange={(on) => {
            setSeries(on);
            if (!on) {
              const next = { ...content };
              for (const key of ['workflow_id', 'step_index', 'total_steps', 'step_label', 'inherit_from_previous_workflow_desmos']) delete next[key];
              emit(next);
            }
          }}
        />
        {series && (
          <>
            <label className={s.field}>
              <span className={s.fieldLabel}>Name of the activity</span>
              <input
                className={s.input}
                type="text"
                value={str(content.workflow_id)}
                placeholder="Comparing two lines"
                onChange={(e) => set({ workflow_id: e.target.value })}
              />
              <span className={s.hint}>Type exactly the same name on every slide that belongs to this activity. Students don’t see it.</span>
            </label>
            <div className={s.pair}>
              <label className={s.field}>
                <span className={s.fieldLabel}>This is step</span>
                <NumberInput value={content.step_index} min={1} placeholder="1" onChange={(value) => set({ step_index: value })} />
              </label>
              <label className={s.field}>
                <span className={s.fieldLabel}>Out of</span>
                <NumberInput value={content.total_steps} min={1} placeholder="2" onChange={(value) => set({ total_steps: value })} />
              </label>
            </div>
            <label className={s.field}>
              <span className={s.fieldLabel}>Short name for this step <span className={s.optional}>optional</span></span>
              <input
                className={s.input}
                type="text"
                value={str(content.step_label)}
                placeholder="Add the second line"
                onChange={(e) => set({ step_label: e.target.value })}
              />
            </label>
            <Switch
              label="Keep the graph from the step before"
              detail="Students carry on with what they already built. Turn off to start this step with a fresh calculator."
              checked={content.inherit_from_previous_workflow_desmos === true}
              onChange={(on) => set({ inherit_from_previous_workflow_desmos: on })}
            />
          </>
        )}
      </Group>
    </div>
  );
}

function nextSliderName(used: string[]) {
  return ['a', 'b', 'c', 'd', 'k', 'm', 'n'].find((name) => !used.includes(name)) ?? '';
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className={s.group}>
      <h4 className={s.groupTitle}>{title}</h4>
      {hint && <p className={s.hint}>{hint}</p>}
      {children}
    </section>
  );
}

function Switch({ label, detail, checked, onChange }: {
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

function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className={s.linkBtn} onClick={onClick}>
      <PlusIcon size={14} /> {children}
    </button>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className={`${s.linkBtn} ${s.linkBtnDanger}`} onClick={onClick} aria-label={label}>
      <TrashIcon size={14} /> Remove
    </button>
  );
}

// A whole number or decimal. Empty means "not set"; the text being typed
// is kept as typed so "0." or "-" is not rewritten mid-keystroke.
function NumberInput({ value, onChange, min, step, placeholder }: {
  value: unknown;
  onChange: (next: number | null) => void;
  min?: number;
  step?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (typeof value === 'number' && Number.isFinite(value) ? String(value) : '');
  return (
    <input
      className={`${s.input} ${s.inputShort}`}
      type="number"
      inputMode="decimal"
      min={min}
      step={step ?? 1}
      value={shown}
      placeholder={placeholder}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        const number = Number(text);
        const whole = step == null;
        if (!text.trim()) onChange(null);
        else if (Number.isFinite(number) && (min == null || number >= min) && (!whole || Number.isInteger(number))) onChange(number);
      }}
    />
  );
}

// Items separated by commas. The typed text is kept while the box has
// focus so a trailing comma is not eaten.
function CommaInput({ value, onChange, placeholder }: {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className={s.input}
      type="text"
      value={draft ?? value.join(', ')}
      placeholder={placeholder}
      onBlur={() => setDraft(null)}
      onChange={(e) => { setDraft(e.target.value); onChange(splitCommas(e.target.value)); }}
    />
  );
}

function LinesInput({ value, onChange, rows, placeholder }: {
  value: string[];
  onChange: (next: string[]) => void;
  rows: number;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <textarea
      className={`${s.input} ${s.inputMono}`}
      rows={rows}
      spellCheck={false}
      value={draft ?? value.join('\n')}
      placeholder={placeholder}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value.split('\n').map((line) => line.trim()).filter(Boolean));
      }}
    />
  );
}

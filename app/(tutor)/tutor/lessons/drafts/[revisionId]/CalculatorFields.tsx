// Calculator settings for an ordinary slide, in plain words.
//
// Every ordinary slide can show the Desmos calculator beside it. By
// default that is the student's own scratch calculator. Here a tutor
// can hide it, or open the slide with a graph they set up to use in an
// explanation. It edits content.calculator, the same field the advanced
// editor's "Calculator presentation" section writes
// (docs/lesson-json-authoring-guide.md §3e).

'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Button } from '@/lib/ui/Button';
import { Toggle } from '@/lib/ui/Toggle';
import { DESMOS_API_KEY } from '@/lib/config/desmos';
import type { Content } from './block-kinds';
import s from './LessonBuilder.module.css';

type Calc = { getState?: () => unknown };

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

const DISPLAYS = [
  ['open', 'Open'],
  ['available', 'Closed until they open it'],
  ['hidden', 'Hidden'],
] as const;

export function CalculatorFields({ content, onChange }: { content: Content; onChange: (next: Content) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const calc = useRef<Calc | null>(null);
  const raw = content.calculator;
  const calculator: Content = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Content) : {};
  const display = typeof calculator.display === 'string' ? calculator.display : 'open';
  const preset = calculator.mode === 'preset';
  const expressions = Array.isArray(calculator.initial_expressions) ? calculator.initial_expressions : [];
  const hasGraph = Boolean(calculator.initial_state) || expressions.length > 0;

  const patch = (next: Content) => onChange({ ...content, calculator: { ...calculator, ...next } });

  function capture() {
    const state = calc.current?.getState?.();
    if (!state || typeof state !== 'object') {
      setNote('The calculator is still loading. Try again in a moment.');
      return;
    }
    patch({ initial_state: state, mode: 'preset' });
    setNote('Starting graph saved to this slide. Remember to save the draft.');
  }

  function clearGraph() {
    const next = { ...calculator };
    delete next.initial_state;
    delete next.initial_expressions;
    onChange({ ...content, calculator: next });
    setNote('Starting graph removed.');
  }

  const summary = display === 'hidden'
    ? 'hidden'
    : preset
      ? 'opens with your graph'
      : display === 'available' ? 'scratch, closed to start' : 'scratch';

  return (
    <details className={s.extraControls} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Calculator on this slide <span className={s.optional}>{summary}</span></summary>
      {open && (
        <div className={s.extraFields}>
          <div className={s.field}>
            <span className={s.fieldLabel}>When students reach this slide, the calculator is</span>
            <div className={s.segmented} role="radiogroup" aria-label="Calculator visibility">
              {DISPLAYS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={display === value}
                  className={`${s.segment} ${display === value ? s.segmentOn : ''}`}
                  onClick={() => patch({ display: value })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {display !== 'hidden' && (
            <div className={s.field}>
              <span className={s.fieldLabel}>What it shows</span>
              <div className={s.segmented} role="radiogroup" aria-label="What the calculator shows">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!preset}
                  className={`${s.segment} ${!preset ? s.segmentOn : ''}`}
                  onClick={() => patch({ mode: 'scratch' })}
                >
                  Their own scratch work
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={preset}
                  className={`${s.segment} ${preset ? s.segmentOn : ''}`}
                  onClick={() => patch({ mode: 'preset' })}
                >
                  A graph I set up
                </button>
              </div>
              <span className={s.hint}>
                {preset
                  ? 'This slide opens with your graph. Students’ scratch work is kept and comes back on the next scratch slide.'
                  : 'The scratch calculator keeps whatever the student has typed so far in the lesson.'}
              </span>
            </div>
          )}

          {display !== 'hidden' && preset && (
            <>
              <div className={s.field}>
                <span className={s.fieldLabel}>Starting graph</span>
                <span className={s.hint}>
                  Build the graph below the way students should first see it, including the zoom, then choose
                  Use this graph. Changes in the calculator are not kept until you do.
                </span>
                {DESMOS_API_KEY ? (
                  <div className={s.calcHost}>
                    <DesmosPanel
                      isOpen
                      fitToContainer
                      initialState={calculator.initial_state ?? null}
                      initialExpressions={expressions}
                      onCalcReady={(ready) => { calc.current = ready; }}
                    />
                  </div>
                ) : (
                  <p className={s.note}>The calculator can’t load here, so a starting graph can’t be captured right now.</p>
                )}
                <div className={s.assistActions}>
                  <Button type="button" size="sm" onClick={capture} disabled={!DESMOS_API_KEY}>
                    Use this graph
                  </Button>
                  {hasGraph && (
                    <Button type="button" size="sm" variant="remove" onClick={clearGraph}>
                      Remove starting graph
                    </Button>
                  )}
                  <span className={s.hint} aria-live="polite">
                    {note ?? (hasGraph ? 'This slide has a starting graph.' : 'No starting graph yet.')}
                  </span>
                </div>
              </div>

              <label className={s.field}>
                <span className={s.fieldLabel}>Heading above the calculator <span className={s.optional}>optional</span></span>
                <input
                  className={s.input}
                  type="text"
                  value={typeof calculator.title === 'string' ? calculator.title : ''}
                  placeholder="Click both x-intercepts"
                  onChange={(e) => patch({ title: e.target.value })}
                />
              </label>

              <Switch
                label="Students can change and add expressions"
                detail="Turn off to show only the graph. They can still trace and click points."
                checked={calculator.editable !== false}
                onChange={(on) => patch({ editable: on })}
              />
              <Switch
                label="Show a Reset button"
                detail="Brings back your starting graph after a student changes it."
                checked={calculator.resettable !== false}
                onChange={(on) => patch({ resettable: on })}
              />
              <Switch
                label="Lock the zoom"
                detail="Stops panning and zooming. Leave off unless the slide depends on a fixed window."
                checked={calculator.lock_viewport === true}
                onChange={(on) => patch({ lock_viewport: on })}
              />
            </>
          )}
        </div>
      )}
    </details>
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

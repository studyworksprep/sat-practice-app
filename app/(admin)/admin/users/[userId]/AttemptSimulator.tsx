'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/lib/ui/Button';
import type { Selection } from '@/lib/admin/simulation-catalog';
import { compositeScore } from '@/lib/practice/act-test-plan';
import { loadSimulations, simulateAttempt } from './simulation-actions';
import s from '../../../forms.module.css';
import t from './TestingActions.module.css';

type Props = { userId: string; email: string | null; disabled: boolean };
type Mode = 'assignment' | 'sat' | 'act';
const labels: Record<string, string> = {
  rw: 'Reading and Writing', math: 'Math', english: 'English', reading: 'Reading', science: 'Science',
};
const modes = { assignment: 'Assignment', sat: 'SAT practice test', act: 'ACT practice test' };

export function AttemptSimulator({ userId, email, disabled }: Props) {
  const [pending, start] = useTransition();
  const [catalog, setCatalog] = useState<Selection[] | null>(null);
  const [mode, setMode] = useState<Mode>('assignment');
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ message: string; href: string } | null>(null);
  const choices = catalog?.filter(c => (c.assignment ? 'assignment' : c.kind) === mode) ?? [];
  const selected = choices.find(c => c.key === key) ?? choices[0];

  function open() {
    setError('');
    setResult(null);
    start(async () => {
      try {
        const list = await loadSimulations(userId);
        if (!list.ok) return setError(list.error);
        setCatalog(list.data);
        setKey('');
        setMode(list.data.some(c => c.assignment) ? 'assignment' : 'sat');
      } catch { setError('Could not load available work. Try again.'); }
    });
  }
  function generate(fd: FormData) {
    setError('');
    start(async () => {
      try {
        const response = await simulateAttempt(userId, fd);
        if (!response.ok) return setError(response.error);
        setResult(response.data);
        setCatalog(null);
      } catch { setError('Connection interrupted. Refresh the account before trying again.'); }
    });
  }

  return (
    <div className={t.panel}>
      <strong>Simulate an attempt</strong>
      {!catalog && <>
        <span className={s.muted}>Complete an assignment or generate a scored SAT or ACT practice test with individual answers.</span>
        <Button size="sm" type="button" onClick={open} disabled={disabled || pending || !email}>
          {pending ? 'Loading…' : 'Choose assignment or test'}
        </Button>
      </>}
      {catalog && <form action={generate}>
        <fieldset className={t.controls} disabled={pending || disabled}>
          <div className={t.modes} role="group" aria-label="Attempt type">
            {(Object.keys(modes) as Mode[]).map(m =>
              <button key={m} type="button" aria-pressed={m === mode}
                onClick={() => { setMode(m); setKey(''); setError(''); }}>{modes[m]}</button>)}
          </div>
          {selected ? <>
            <label className={s.label}>
              <span className={s.labelText}>{mode === 'assignment' ? 'Open assignment' : 'Test form'}</span>
              <select name="choice" className={s.select} value={selected.key}
                onChange={e => { setKey(e.target.value); setError(''); }}>
                {choices.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
            </label>
            <Settings key={selected.key} selection={selected} email={email} pending={pending} />
          </> : <span className={s.muted}>{mode === 'assignment'
            ? 'No open assignments. Assign work to this student or choose a practice test.'
            : 'No test forms are available.'}</span>}
          <Button type="button" variant="secondary" size="sm" className={t.cancel}
            onClick={() => { setCatalog(null); setError(''); }}>Cancel</Button>
        </fieldset>
      </form>}
      {error && <span role="alert" className={s.err}>{error}</span>}
      {result && <div role="status" className={s.actions}>
        <strong>{result.message}</strong>
        <Button size="sm" variant="secondary" href={result.href}>View report</Button>
      </div>}
    </div>
  );
}

function Settings({ selection: c, email, pending }: { selection: Selection; email: string | null; pending: boolean }) {
  const [confirm, setConfirm] = useState('');
  const [auto, setAuto] = useState(true);
  const [targets, setTargets] = useState<Record<string, string>>(() =>
    Object.fromEntries(c.sections.map(section => [section, c.bank === 'sat' ? '600' : '25'])));
  const scores = Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, Number(v)]));
  const sat = c.bank === 'sat';
  const min = sat ? 200 : 1;
  const max = sat ? 800 : 36;
  const total = sat ? (c.sections.length === 2 ? scores.rw + scores.math : null)
    : compositeScore(c.format ?? 'classic', scores);
  const valid = Object.values(scores).every(n => n >= min && n <= max && Number.isInteger(n / (sat ? 10 : 1)));
  return <>
    <input type="hidden" name="revision" value={c.revision ?? ''} />
    {c.sections.length ? <>
      <div className={t.scoreHeader}>
        <strong>{sat ? 'SAT' : c.format === 'enhanced' ? 'Enhanced ACT' : 'Classic ACT'} section targets</strong>
        <span aria-live="polite">{total == null ? 'Section only' : valid ? 'Target ' + total : 'Check targets'}</span>
      </div>
      <div className={t.fields}>
        {c.sections.map(section => <label key={section} className={s.label}>
          <span className={s.labelText}>{labels[section]}</span>
          <input className={s.input} type="number" name={section} required min={min} max={max} step={sat ? 10 : 1}
            value={targets[section]} onChange={e => setTargets({ ...targets, [section]: e.target.value })} />
        </label>)}
      </div>
      <p className={s.hint}>Each section will be within {sat ? '20 points' : '1 point'} of its target.
        If the form can’t get that close, you’ll see the nearest score before saving.
        {sat ? ' Module 1 determines the second module.' : c.format === 'enhanced' ? ' Science is scored separately.' : ''}</p>
    </> : <>
      <label className={s.label}>
        <span className={s.labelText}>Accuracy</span>
        <select className={s.select} value={auto ? 'auto' : 'custom'} onChange={e => setAuto(e.target.value === 'auto')}>
          <option value="auto">Estimate from recent work</option>
          <option value="custom">Choose a percentage</option>
        </select>
      </label>
      {auto ? <>
        <input type="hidden" name="accuracy" value="auto" />
        <span className={s.hint}>Uses recent performance by skill and section. With no history, the starting estimate is 70%.</span>
      </> : <label className={s.label}>
        <span className={s.labelText}>Target accuracy (%)</span>
        <input name="accuracy" className={s.input} type="number" min={0} max={100} defaultValue={70} required />
      </label>}
    </>}
    <div className={t.review}>
      <span>{c.assignment ? 'Completes this assignment for this student only. Started work is protected.'
        : 'Adds a new completed practice test to this student’s score history.'}</span>
      <label className={s.label}>
        <span>Type <strong>{email}</strong> to confirm.</span>
        <input name="confirm" className={s.input} autoComplete="off" spellCheck={false} required
          value={confirm} onChange={e => setConfirm(e.target.value)} />
      </label>
      <Button type="submit" size="sm" disabled={!valid || !email || confirm.trim().toLowerCase() !== email.toLowerCase()}>
        {pending ? 'Generating…' : 'Generate attempt'}
      </Button>
    </div>
  </>;
}

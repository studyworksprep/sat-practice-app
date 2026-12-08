'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/lib/ui/Button';
import type { Selection } from '@/lib/admin/simulation-catalog';
import { defaultTargets, gainOptions, profiles, scenariosFor, timeline,
  type Profile, type Receipt, type Scenario } from '@/lib/admin/simulation-scenarios';
import { compositeScore } from '@/lib/practice/act-test-plan';
import { loadSimulations, simulateAttempt } from './simulation-actions';
import s from '../../../forms.module.css';
import t from './TestingActions.module.css';

type Props = { userId: string; email: string | null; disabled: boolean };
type Mode = 'assignment' | 'sat' | 'act' | 'history';
const labels: Record<string, string> = {
  rw: 'Reading and Writing', math: 'Math', english: 'English', reading: 'Reading', science: 'Science',
};
const modes = { assignment: 'Assignment', sat: 'SAT practice test', act: 'ACT practice test', history: 'History & undo' };

export function AttemptSimulator({ userId, email, disabled }: Props) {
  const [pending, start] = useTransition();
  const [catalog, setCatalog] = useState<Selection[] | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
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
        setCatalog(list.data.choices);
        setReceipts(list.data.receipts);
        setKey('');
        setMode(list.data.choices.some(c => c.assignment) ? 'assignment' : 'sat');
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
        <span className={s.muted}>Create finished or paused work, build a score history, or undo a previous simulation.</span>
        <Button size="sm" type="button" onClick={open} disabled={disabled || pending || !email}>
          {pending ? 'Loading…' : 'Open simulator'}
        </Button>
      </>}
      {catalog && <form action={generate}>
        <fieldset className={t.controls} disabled={pending || disabled}>
          <div className={t.modes} role="group" aria-label="Attempt type">
            {(Object.keys(modes) as Mode[]).map(m =>
              <button key={m} type="button" aria-pressed={m === mode}
                onClick={() => { setMode(m); setKey(''); setError(''); }}>{modes[m]}</button>)}
          </div>
          {mode === 'history' ? <History receipts={receipts} email={email} pending={pending} userId={userId} /> : selected ? <>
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
        {result.href && <Button size="sm" variant="secondary" href={result.href}>View report</Button>}
      </div>}
    </div>
  );
}

function Settings({ selection: c, email, pending }: { selection: Selection; email: string | null; pending: boolean }) {
  const [confirm, setConfirm] = useState('');
  const [auto, setAuto] = useState(true);
  const [scenario, setScenario] = useState<Scenario>('complete');
  const [profile, setProfile] = useState<Profile>('recent');
  const [targets, setTargets] = useState(() => defaultTargets(c, 'recent'));
  const [progress, setProgress] = useState(50);
  const [count, setCount] = useState(4);
  const [weeks, setWeeks] = useState(12);
  const [gain, setGain] = useState(gainOptions(c)[1]);
  const [accuracy, setAccuracy] = useState('80');
  const series = scenario === 'series';
  const partial = scenario === 'partial';
  const overdue = scenario === 'overdue';
  const test = c.sections.length > 0;
  const scores = Object.fromEntries(Object.entries(targets).map(([k, v]) => [k, Number(v)]));
  const sat = c.bank === 'sat';
  const valid = overdue || (partial && test) || Object.values(scores).every(n =>
    n >= (sat ? 200 : 1) && n <= (sat ? 800 : 36) && Number.isInteger(n / (sat ? 10 : 1)));
  const total = (values: Record<string, number>) => sat ? (values.rw + values.math)
    : compositeScore(c.format ?? 'classic', values);
  const points = series && valid ? timeline({ mode: scenario, profile, progress, count, weeks, gain },
    test ? scores : { accuracy: Number(accuracy) }, c) : [];
  const summary = overdue ? 'Creates a separate copy due three days ago. The original deadline stays the same.'
    : partial ? 'Leaves the work open at the next unanswered item. No final score is posted.'
    : series ? (test ? 'Uses the same form for each attempt, ending today.' : 'Creates a separate assignment for each date. The original stays open.')
    : c.assignment ? 'Completes this assignment for this student only. Started work is protected.'
    : 'Adds a new completed practice test to this student’s score history.';
  return <>
    <input type="hidden" name="revision" value={c.revision ?? ''} />
    <div className={t.fields}>
      <label className={s.label}>
        <span className={s.labelText}>Scenario</span>
        <select name="scenario" className={s.select} value={scenario}
          onChange={e => { setScenario(e.target.value as Scenario); setConfirm(''); }}>
          {scenariosFor(c).map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </label>
      {!overdue && <label className={s.label}>
        <span className={s.labelText}>Performance preset</span>
        <select className={s.select} name="profile" value={profile} onChange={e => {
          const value = e.target.value as Profile;
          setProfile(value);
          setTargets(defaultTargets(c, value));
        }}>
          {Object.entries(profiles).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>}
    </div>
    {partial && <NumberChoice name="progress" label={test ? sat ? 'Pause in module 1' : 'Pause in first section'
      : 'Progress'} options={[25, 50, 75]} value={progress} update={setProgress} unit="%" />}
    {series && <div className={t.fields}>
      <NumberChoice name="count" label="Attempts" value={count} options={[2, 3, 4, 5, 6]} update={setCount} />
      <NumberChoice name="weeks" label="Time span" value={weeks} options={[4, 8, 12, 16, 24]} update={setWeeks} unit=" weeks" />
      <NumberChoice name="gain" label={test ? 'Gain per section' : 'Accuracy gain'} value={gain}
        options={gainOptions(c)} update={setGain} unit={test ? ' points' : ' percentage points'} />
    </div>}
    {!overdue && test && !partial && <>
      <div className={t.scoreHeader}>
        <strong>{sat ? 'SAT' : c.format === 'enhanced' ? 'Enhanced ACT' : 'Classic ACT'} {series ? 'final ' : ''}section targets</strong>
        <span aria-live="polite">{!valid ? 'Check targets' : c.sections.length === 1 || total(scores) == null
          ? 'Section only' : 'Target ' + total(scores)}</span>
      </div>
      <div className={t.fields}>
        {c.sections.map(section => <label key={section} className={s.label}>
          <span className={s.labelText}>{labels[section]}</span>
          <input className={s.input} type="number" name={section} required min={sat ? 200 : 1} max={sat ? 800 : 36}
            step={sat ? 10 : 1} value={targets[section]} onChange={e => setTargets({ ...targets, [section]: e.target.value })} />
        </label>)}
      </div>
      <span className={s.hint}>Each section must be within {sat ? '20 points' : '1 point'} of its target.
        {sat ? ' Module 1 determines the second module.' : c.format === 'enhanced' ? ' Science is scored separately.' : ''}</span>
    </>}
    {!overdue && !test && <>
      {!series && <label className={s.label}>
        <span className={s.labelText}>Accuracy</span>
        <select className={s.select} value={auto ? 'auto' : 'custom'} onChange={e => setAuto(e.target.value === 'auto')}>
          <option value="auto">Estimate from recent work</option>
          <option value="custom">Choose a percentage</option>
        </select>
      </label>}
      {auto && !series ? <>
        <input type="hidden" name="accuracy" value="auto" />
        <span className={s.hint}>Uses recent performance by skill and section. With no history, the starting estimate is 70%.</span>
      </> : <label className={s.label}>
        <span className={s.labelText}>{series ? 'Final' : 'Target'} accuracy (%)</span>
        <input name="accuracy" className={s.input} type="number" min={0} max={100} required
          value={accuracy} onChange={e => setAccuracy(e.target.value)} />
      </label>}
    </>}
    {points.length > 0 && <div className={t.trend} aria-label="Target history" aria-live="polite">
      {points.map(p => <div key={p.daysAgo}>
        <small>{p.daysAgo ? Math.round(p.daysAgo / 7) + 'w ago' : 'Today'}</small>
        <strong>{test ? total(p.targets) : p.targets.accuracy + '%'}</strong>
      </div>)}
    </div>}
    <Confirm {...{email, confirm, setConfirm}} disabled={!valid || pending}
      action={pending ? 'Saving…' : series ? 'Generate history' : overdue ? 'Create overdue copy'
        : partial ? 'Save progress' : 'Generate attempt'} summary={summary} />
  </>;
}

function NumberChoice({ name, label, options, value, update, unit = '' }: {
  name: string; label: string; options: number[]; value: number; update: (n: number) => void; unit?: string;
}) {
  return <label className={s.label}>
    <span className={s.labelText}>{label}</span>
    <select className={s.select} name={name} value={value} onChange={e => update(Number(e.target.value))}>
      {options.map(n => <option key={n} value={n}>{n}{unit}</option>)}
    </select>
  </label>;
}

function Confirm({ email, confirm, setConfirm, action, disabled, summary }: {
  email: string | null; confirm: string; setConfirm: (v: string) => void; action: string; disabled: boolean; summary: string;
}) {
  return <div className={t.review}>
    <span>{summary}</span>
    <label className={s.label}>
      <span>Type <strong>{email}</strong> to confirm.</span>
      <input name="confirm" className={s.input} autoComplete="off" spellCheck={false} required
        value={confirm} onChange={e => setConfirm(e.target.value)} />
    </label>
    <Button type="submit" size="sm" disabled={disabled || !email || confirm.trim().toLowerCase() !== email.toLowerCase()}>
      {action}
    </Button>
  </div>;
}

function History({ receipts, email, pending, userId }: {
  receipts: Receipt[]; email: string | null; pending: boolean; userId: string;
}) {
  const [id, setId] = useState('');
  const [confirm, setConfirm] = useState('');
  const entry = receipts.find(r => r.id === id);
  if (!receipts.length) return <span className={s.muted}>No simulations available to undo. Only work generated with this version is tracked.</span>;
  const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' });
  return <>
    <label className={s.label}>
      <span className={s.labelText}>Simulation to review</span>
      <select className={s.select} value={id} name="undo" required
        onChange={e => { setId(e.target.value); setConfirm(''); }}>
        <option value="">Choose one attempt…</option>
        {receipts.map(r => <option key={r.id} value={r.id}>{date.format(new Date(r.date))} · {r.label}</option>)}
      </select>
    </label>
    {entry && <>
      <strong>{entry.label}</strong>
      {['complete','series'].includes(entry.mode) && <Button size="sm" variant="secondary"
        href={entry.kind === 'sat' || entry.kind === 'act' ? '/tutor/students/' + userId + '/tests/' + entry.run + '/results'
          : '/tutor/assignments/' + entry.assignment + '/students/' + userId}>View report</Button>}
      <Confirm {...{email, confirm, setConfirm}} action={pending ? 'Undoing…' : 'Undo simulation'} disabled={pending}
        summary={(entry.copied ? 'Removes this copy and its generated work.' : entry.assignment
          ? 'Removes this generated work and leaves the assignment open.' : 'Removes this practice test and its answers.')
          + ' Undo stops if the work has changed.'} />
    </>}
  </>;
}

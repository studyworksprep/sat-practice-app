'use client';

import { useActionState, useState } from 'react';
import { Button } from '@/lib/ui/Button';
import { AttemptSimulator } from './AttemptSimulator';
import { daysBefore, experiences, resets, scenarios } from '@/lib/admin/test-student';
import type { Experience, Operation, Reset } from '@/lib/admin/test-student';
import { manageTestStudent, setTestFlag } from './actions';
import s from '../../../forms.module.css';
import t from './TestingActions.module.css';

type Props = { userId: string; email: string | null; isTest: boolean; mode: Experience; today: string };
type State = { ok: false; error: string } | { ok: true; data: { message: string } } | null;
type Action = (previous: State, fd: FormData) => Promise<State>;

export function TestingActions({ userId, email, isTest, mode, today }: Props) {
  const [flag, flagAction, flagPending] = useActionState(setTestFlag as unknown as Action, null);
  const [op, setOp] = useState<Operation | null>(null);
  const [confirm, setConfirm] = useState('');
  const [result, run, pending] = useActionState<State, FormData>(async (prev, fd) => {
    const next = await (manageTestStudent as unknown as Action)(prev, fd);
    if (next?.ok) {
      setOp(null);
      setConfirm('');
    }
    return next;
  }, null);
  const busy = pending || flagPending;
  const [preset, setPreset] = useState<string>('fortnight');
  const [reset, setReset] = useState<Reset>('plan');
  const [experience, setExperience] = useState(mode);
  const [showResult, setShowResult] = useState(true);
  const selected = scenarios.find(p => p.id === preset) ?? scenarios[0];
  const choose = (operation: Operation | null) => {
    setOp(operation);
    setConfirm('');
    setShowResult(false);
  };
  const identity = <input type="hidden" name="user_id" value={userId} />;
  const canResend = op === 'new' || op === 'full' || op === 'onboarding';

  return (
    <div className={s.form}>
      <form action={flagAction} className={s.actions}>
        {identity}
        <input type="hidden" name="is_test" value={isTest ? 'false' : 'true'} />
        <Button type="submit" variant={isTest ? 'secondary' : 'primary'} size="sm" disabled={busy}>
          {flagPending ? 'Saving…' : isTest ? 'Unflag test account' : 'Flag as test account'}
        </Button>
        <span className={s.muted}>{isTest
          ? 'Unflagging restores the normal view and keeps existing practice data.'
          : 'Use only for a dedicated test student. Flagging alone changes no activity.'}</span>
        {flag?.ok === false && <span role="alert" className={s.err}>{flag.error}</span>}
      </form>

      {isTest && <AttemptSimulator userId={userId} email={email} disabled={busy} />}

      {isTest && (
        <form action={run} onSubmit={() => setShowResult(true)} className={s.form}>
          {identity}
          <input type="hidden" name="operation" value={op ?? ''} />
          <fieldset className={t.controls} disabled={busy}>
            <div className={t.group}>
              <label className={s.label}>
                <span className={s.labelText}>Student experience</span>
                <select name="mode" className={s.select} value={op === 'mode' ? experience : mode}
                  onChange={e => { setExperience(e.target.value as Experience); choose('mode'); }}>
                  {Object.entries(experiences).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <Button type="submit" size="sm" variant="secondary" disabled={op !== 'mode' || experience === mode}>
                Save experience
              </Button>
            </div>
            <p className={s.hint}>
              Current view · <strong>{experiences[mode]}</strong>. Self-study hides assigned work and allows automatic
              onboarding for a fresh account. Tutor-managed shows assignments. Neither changes tutor links or access.
            </p>
            <div className={t.split}>
              <div className={t.panel}>
                <strong>Try a scenario</strong>
                <label className={s.label}>
                  <span className={s.labelText}>Starting point</span>
                  <select className={s.select} value={preset} onChange={e => { setPreset(e.target.value); choose(null); }}>
                    <option value="new">Brand-new student</option>
                    {scenarios.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    <option value="custom">Custom SAT practice</option>
                  </select>
                </label>
                <span className={s.muted}>{preset === 'new' ? 'Full reset and self-study view.' :
                  preset === 'custom' ? 'Choose volume, dates and section accuracy.' :
                    `${selected.count} answers over ${selected.days} days · ${selected.math}% Math, ${selected.rw}% Reading and Writing`}</span>
                <Button type="button" size="sm" onClick={() => choose(preset === 'new' ? 'new' : 'seed')}>
                  {preset === 'new' ? 'Review fresh start' : 'Configure practice'}
                </Button>
              </div>
              <div className={t.panel}>
                <strong>Reset progress</strong>
                <label className={s.label}>
                  <span className={s.labelText}>What to clear</span>
                  <select className={s.select} value={reset} onChange={e => { setReset(e.target.value as Reset); choose(null); }}>
                    {Object.entries(resets).filter(([key]) => key !== 'new').map(([key, [label]]) =>
                      <option key={key} value={key}>{label}</option>)}
                  </select>
                </label>
                <span className={s.muted}>{resets[reset][1]}</span>
                <Button type="button" variant="remove" size="sm" onClick={() => choose(reset)}>Review reset</Button>
              </div>
            </div>

            {op && op !== 'mode' && (
              <div className={t.review} key={op + preset}>
                {op === 'seed' ? (
                  <PracticeFields today={today} preset={selected} />
                ) : (
                  <>
                    <strong>{resets[op][0]}</strong>
                    <span>{resets[op][1]}</span>
                    {op === 'new' && <span>{resets.full[1]}</span>}
                  </>
                )}
                {canResend && <label><input type="checkbox" name="resend" /> Resend the welcome email on next login</label>}
                <label className={s.label}>
                  <span>{email ? <>Type <strong>{email}</strong> to confirm. This cannot be undone.</> : 'Add an email to this account before changing its data.'}</span>
                  <input name="confirm" value={confirm} onChange={e => setConfirm(e.target.value)}
                    className={s.input} required autoComplete="off" spellCheck={false} />
                </label>
                <div className={s.actions}>
                  <Button type="submit" size="sm" variant={op === 'seed' ? 'primary' : 'remove'}
                    disabled={!email || confirm.trim().toLowerCase() !== email.toLowerCase()}>
                    {pending ? 'Applying…' : op === 'seed' ? 'Generate practice' : 'Confirm reset'}
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => choose(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </fieldset>
          {showResult && !pending && result && (result.ok
            ? <div role="status" className={s.ok}>{result.data.message}</div>
            : <div role="alert" className={s.err}>{result.error}</div>)}
        </form>
      )}
    </div>
  );
}

function PracticeFields({ today, preset }: { today: string; preset: typeof scenarios[number] }) {
  const earliest = daysBefore(today, 730);
  return (
    <>
      <strong>Generate SAT practice</strong>
      <span>Replaces only the previous generated batch. Other activity stays in place. Mixed sessions split
        questions evenly, with the extra question in Math. Accuracy rounds to the nearest whole answer.</span>
      <div className={t.fields}>
        <label className={s.label}>
          <span className={s.labelText}>Questions</span>
          <input className={s.input} type="number" min="1" max="500" name="count" defaultValue={preset.count} required />
        </label>
        <label className={s.label}>
          <span className={s.labelText}>Section</span>
          <select className={s.select} name="section" defaultValue="both">
            <option value="both">Both sections</option>
            <option value="math">Math only</option>
            <option value="rw">Reading and Writing only</option>
          </select>
        </label>
        <label className={s.label}>
          <span className={s.labelText}>Math accuracy (%)</span>
          <input className={s.input} type="number" min="0" max="100" name="math" defaultValue={preset.math} required />
        </label>
        <label className={s.label}>
          <span className={s.labelText}>Reading and Writing (%)</span>
          <input className={s.input} type="number" min="0" max="100" name="rw" defaultValue={preset.rw} required />
        </label>
        <label className={s.label}>
          <span className={s.labelText}>From</span>
          <input className={s.input} type="date" name="start" min={earliest} max={today} defaultValue={daysBefore(today, preset.days - 1)} required />
        </label>
        <label className={s.label}>
          <span className={s.labelText}>Through</span>
          <input className={s.input} type="date" name="end" min={earliest} max={today} defaultValue={today} required />
        </label>
      </div>
      <span className={s.muted}>Up to 500 questions across 365 days. Dates use Eastern time.</span>
      <label><input type="checkbox" name="exam" defaultChecked={preset.id === 'exam'} /> Set the profile SAT
        date to seven days from today. This replaces the current date and requires no active or draft SAT plan.</label>
    </>
  );
}

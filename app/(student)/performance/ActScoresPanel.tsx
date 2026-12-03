// The ACT view of the student's scores tab on /performance ("Official
// scores"): the official ACT scores they and their tutor have added,
// the superscore once there are two sittings, and a form to add one.
// The data comes from the page (a Server Component); every change goes
// through ./actions, whose revalidatePath re-renders the page in the
// same round trip. ACT test dates have no table yet, so unlike the SAT
// view there is no dates card.
//
// The composite fills in from the section scores (the enhanced rule,
// or the classic four-section rule for older tests with Science) and
// the student keeps or corrects it to match the report; the table
// accepts either rule. Rules: lib/practice/act-official-scores.ts.
// Rows a tutor added are shown but can't be removed here.

'use client';

import { useState, useTransition, type FormEvent } from 'react';
import { parseLocalOrIso } from '@/lib/formatters';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { Button } from '@/lib/ui/Button';
import {
  actOfficialSuperscore,
  actStemScore,
  suggestedCompositeFromFields,
  type ActOfficialScoreRow,
} from '@/lib/practice/act-official-scores';
import { addActScoreAction, removeActScoreAction } from './actions';
import s from './TestsPanel.module.css';

export interface ActPanelScore extends ActOfficialScoreRow {
  /** Added by the student themselves (created_by = student). */
  mine: boolean;
}

export interface ActScoresPanelProps {
  /** yyyy-mm-dd, from the server so both sides agree. */
  today: string;
  hasTutor: boolean;
  /** Every score, newest first. */
  scores: ActPanelScore[];
}

const SECTIONS = [
  ['english_score', 'English'],
  ['math_score', 'Math'],
  ['reading_score', 'Reading'],
  ['science_score', 'Science'],
] as const;

const BLANK = { english: '', math: '', reading: '', science: '' };

function longDate(iso: string): string {
  return parseLocalOrIso(iso).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

export function ActScoresPanel(props: ActScoresPanelProps) {
  return (
    <div className={s.grid}>
      <ScoresCard {...props} />
      <AddScoreCard {...props} />
    </div>
  );
}

function ScoresCard({ hasTutor, scores }: ActScoresPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const superscore = actOfficialSuperscore(scores);

  function onRemove(score: ActPanelScore) {
    setError(null);
    void (async () => {
      const ok = await confirm({
        title: `Remove your ACT score from ${longDate(score.test_date)}?`,
        confirmLabel: 'Remove',
        tone: 'danger',
      });
      if (!ok) return;
      const fd = new FormData();
      fd.set('id', score.id);
      startTransition(async () => {
        const res = await removeActScoreAction(null, fd);
        if (!res.ok) setError(res.error);
      });
    })();
  }

  return (
    <section className={s.card} aria-labelledby="act-scores-title">
      <div className={s.cardHead}>
        <h2 id="act-scores-title" className={s.h2}>Official ACT scores</h2>
        <p className={s.hint}>
          From your ACT score reports.
          {hasTutor ? ' Your tutor sees the scores you add here.' : ''}
        </p>
      </div>

      {scores.length === 0 ? (
        <p className={s.empty}>No official ACT scores yet.</p>
      ) : (
        <ul className={s.list}>
          {scores.map((sc) => {
            const stem = actStemScore(sc.math_score, sc.science_score);
            return (
              <li key={sc.id} className={s.row}>
                <div className={s.rowMain}>
                  <span className={s.rowDate}>
                    {longDate(sc.test_date)}
                    <span className={s.typeTag}>ACT</span>
                  </span>
                  <span className={s.rowMeta}>
                    {SECTIONS.filter(([key]) => sc[key] != null).map(([key, label]) => (
                      <span key={key} className={s.section}>{label} {sc[key]}</span>
                    ))}
                    {stem != null && <span className={s.section} title="Average of Math and Science">STEM {stem}</span>}
                  </span>
                  {!sc.mine && <span className={s.source}>Added by your tutor</span>}
                </div>
                <div className={s.scores}>
                  <span className={s.total} title="Composite">{sc.composite_score}</span>
                </div>
                <div className={s.rowActions}>
                  {sc.mine ? (
                    <button
                      type="button"
                      className={s.remove}
                      disabled={pending}
                      onClick={() => onRemove(sc)}
                      aria-label={`Remove ACT score from ${longDate(sc.test_date)}`}
                    >
                      ✕
                    </button>
                  ) : <span className={s.removeSpacer} aria-hidden="true" />}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {superscore && superscore.sittings > 1 && (
        <p className={s.hint}>
          Superscore <strong>{superscore.score}</strong>: your best English ({superscore.parts[0].score}),
          Math ({superscore.parts[1].score}) and Reading ({superscore.parts[2].score}) across{' '}
          {superscore.sittings} tests.
        </p>
      )}

      {error && <p role="alert" className={s.error}>{error}</p>}
      {confirmDialog}
    </section>
  );
}

function AddScoreCard({ today }: ActScoresPanelProps) {
  const [testDate, setTestDate] = useState('');
  const [values, setValues] = useState(BLANK);
  // null = follow the suggestion; a string once the student types their own.
  const [composite, setComposite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const suggestion = suggestedCompositeFromFields(values, testDate);
  const compositeValue = composite ?? (suggestion != null ? String(suggestion) : '');

  function onAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const fd = new FormData();
    fd.set('test_date', testDate);
    fd.set('english_score', values.english);
    fd.set('math_score', values.math);
    fd.set('reading_score', values.reading);
    fd.set('science_score', values.science);
    fd.set('composite_score', compositeValue);
    startTransition(async () => {
      const res = await addActScoreAction(null, fd);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      startTransition(() => {
        setNotice(`Added your ACT score from ${longDate(testDate)}.`);
        setTestDate('');
        setValues(BLANK);
        setComposite(null);
      });
    });
  }

  const scoreField = (key: keyof typeof BLANK, label: string, required: boolean) => (
    <label className={s.field}>
      <span className={s.label}>{label}{required ? '' : ' (optional)'}</span>
      <input
        className={s.input}
        type="number"
        inputMode="numeric"
        required={required}
        min={1}
        max={36}
        step={1}
        placeholder="1–36"
        value={values[key]}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
      />
    </label>
  );

  return (
    <section className={s.card} aria-labelledby="add-act-score-title">
      <div className={s.cardHead}>
        <h2 id="add-act-score-title" className={s.h2}>Add an ACT score</h2>
        <p className={s.hint}>
          The composite fills in from your section scores. If your score report
          shows a different composite, enter that one. Leave Science blank if you
          didn&apos;t take it.
        </p>
      </div>

      <form className={s.form} onSubmit={onAdd} aria-label="Add an ACT score">
        <div className={s.scoreGrid}>
          <label className={s.field}>
            <span className={s.label}>Test date</span>
            <input
              className={s.input}
              type="date"
              required
              max={today}
              value={testDate}
              onChange={(e) => setTestDate(e.target.value)}
            />
          </label>
          {scoreField('english', 'English', true)}
          {scoreField('math', 'Math', true)}
          {scoreField('reading', 'Reading', true)}
          {scoreField('science', 'Science', false)}
          <label className={s.field}>
            <span className={s.label}>Composite</span>
            <input
              className={s.input}
              type="number"
              inputMode="numeric"
              required
              min={1}
              max={36}
              step={1}
              placeholder="Fills in"
              value={compositeValue}
              onChange={(e) => setComposite(e.target.value)}
            />
          </label>
        </div>
        <div className={s.formFoot}>
          <span />
          <Button type="submit" variant="primary" size="sm" disabled={pending}>
            {pending ? 'Saving…' : 'Add score'}
          </Button>
        </div>
      </form>

      {error && <p role="alert" className={s.error}>{error}</p>}
      {notice && <p role="status" className={s.notice}>{notice}</p>}
    </section>
  );
}

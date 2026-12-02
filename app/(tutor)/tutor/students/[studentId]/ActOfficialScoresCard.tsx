// Official ACT scores panel on the tutor student page (Tests & scores
// sidebar). Rows newest first with the composite, section scores, the
// STEM score when Science was reported, and — with two or more sittings
// — the superscore. The Add modal suggests the composite from the
// section scores; the tutor keeps or corrects it to match the report
// (the table accepts the enhanced or the classic rule). Rules:
// lib/practice/act-official-scores.ts; actions: ./act-score-actions.ts.

'use client';

import { useState, useTransition, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { parseLocalOrIso } from '@/lib/formatters';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import {
  actOfficialSuperscore,
  actStemScore,
  suggestedActComposite,
  type ActOfficialScoreRow,
} from '@/lib/practice/act-official-scores';
import { addActOfficialScore, removeActOfficialScore } from './act-score-actions';
import s from './StudentDetail.module.css';

type Row = ActOfficialScoreRow & { self_reported: boolean };

const SELF_REPORTED_TITLE = 'Entered by the student. To verify it, check the score report, '
  + 'remove this row, and add the score yourself.';

const SECTIONS = [
  ['english_score', 'English'],
  ['math_score', 'Math'],
  ['reading_score', 'Reading'],
  ['science_score', 'Science'],
] as const;

export function ActOfficialScoresCard({ studentId, scores }: { studentId: string; scores: Row[] }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const superscore = scores.length >= 2 ? actOfficialSuperscore(scores) : null;
  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <div className={s.sectionLabel}>Official ACT scores</div>
        <button type="button" className={s.cardHeaderLink} onClick={() => setOpen(true)}>+ Add</button>
      </div>
      {scores.length === 0 ? (
        <p className={s.empty}>No official ACT scores recorded.</p>
      ) : (
        <ul className={s.scoreList}>
          {scores.map((row) => (
            <ScoreRow key={row.id} studentId={studentId} row={row} onRemoved={() => router.refresh()} />
          ))}
        </ul>
      )}
      {superscore && superscore.sittings > 1 && (
        <p className={s.cardFoot}>
          Superscore <strong>{superscore.score}</strong>: best English {superscore.parts[0].score},
          Math {superscore.parts[1].score}, Reading {superscore.parts[2].score} across {superscore.sittings} tests.
        </p>
      )}
      {open && (
        <AddActScoreModal
          studentId={studentId}
          onClose={() => setOpen(false)}
          onSaved={() => { setOpen(false); router.refresh(); }}
        />
      )}
    </section>
  );
}

function ScoreRow({ studentId, row, onRemoved }: { studentId: string; row: Row; onRemoved: () => void }) {
  const [pending, startTransition] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const stem = actStemScore(row.math_score, row.science_score);
  return (
    <li className={s.scoreRow}>
      <div className={s.scoreRowMain}>
        <div className={s.scoreRowDate}>
          {formatScoreDate(row.test_date)}
          <span className={s.scoreRowType}>ACT</span>
          {row.self_reported && <span className={s.selfReported} title={SELF_REPORTED_TITLE}>Self-reported</span>}
        </div>
        <div className={s.scoreRowScores}>
          <span className={s.scorePillTotal} title="Composite">{row.composite_score}</span>
        </div>
      </div>
      <div className={s.scoreRowDomains}>
        {SECTIONS.filter(([key]) => row[key] != null).map(([key, label]) => (
          <span key={key} className={s.domainChip}>{label}: <strong>{row[key]}</strong></span>
        ))}
        {stem != null && <span className={s.domainChip} title="Average of Math and Science">STEM: <strong>{stem}</strong></span>}
      </div>
      {error && <p role="alert" className={s.error}>{error}</p>}
      <button
        type="button"
        className={s.scoreRemove}
        disabled={pending}
        aria-label="Remove ACT score"
        onClick={async () => {
          const ok = await confirm({ title: 'Remove this ACT score?', confirmLabel: 'Remove', tone: 'danger' });
          if (!ok) return;
          const fd = new FormData();
          fd.set('student_id', studentId);
          fd.set('id', row.id);
          startTransition(async () => {
            const res = await removeActOfficialScore(null, fd);
            if (res.ok) onRemoved();
            else setError(res.error ?? 'Could not remove the score.');
          });
        }}
      >
        ✕
      </button>
      {confirmDialog}
    </li>
  );
}

function AddActScoreModal({ studentId, onClose, onSaved }: {
  studentId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [testDate, setTestDate] = useState('');
  const [values, setValues] = useState({ english: '', math: '', reading: '', science: '' });
  // null = follow the suggestion; a string once the tutor types their own.
  const [composite, setComposite] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const sectionsReady = values.english !== '' && values.math !== '' && values.reading !== '';
  const suggestion = sectionsReady
    ? suggestedActComposite({
      english: Number(values.english),
      math: Number(values.math),
      reading: Number(values.reading),
      science: values.science === '' ? null : Number(values.science),
    }, testDate || null)
    : null;
  const compositeValue = composite ?? (suggestion != null && Number.isFinite(suggestion) ? String(suggestion) : '');

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const fd = new FormData();
    fd.set('student_id', studentId);
    fd.set('test_date', testDate);
    fd.set('english_score', values.english);
    fd.set('math_score', values.math);
    fd.set('reading_score', values.reading);
    fd.set('science_score', values.science);
    fd.set('composite_score', compositeValue);
    startTransition(async () => {
      const res = await addActOfficialScore(null, fd);
      if (!res.ok) {
        setError(res.error ?? 'Could not save');
        return;
      }
      onSaved();
    });
  }

  const scoreInput = (key: keyof typeof values, label: string, required: boolean) => (
    <label className={s.field}>
      <span className={s.fieldLabel}>{label}{required ? '' : ' (optional)'}</span>
      <input
        type="number"
        min={1}
        max={36}
        step={1}
        value={values[key]}
        onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
        required={required}
        placeholder="1-36"
        className={s.input}
      />
    </label>
  );

  return (
    <div className={s.modalOverlay} onClick={onClose} role="dialog" aria-modal="true" aria-label="Add official ACT score">
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        <div className={s.modalHeader}>
          <strong className={s.modalTitle}>Add official ACT score</strong>
          <button type="button" className={s.modalClose} onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={onSubmit} className={s.modalBody}>
          <label className={s.field}>
            <span className={s.fieldLabel}>Test date</span>
            <input
              type="date"
              value={testDate}
              onChange={(e) => setTestDate(e.target.value)}
              required
              autoFocus
              className={s.input}
            />
          </label>
          <div className={s.fieldRow}>
            {scoreInput('english', 'English', true)}
            {scoreInput('math', 'Math', true)}
          </div>
          <div className={s.fieldRow}>
            {scoreInput('reading', 'Reading', true)}
            {scoreInput('science', 'Science', false)}
          </div>
          <label className={s.field}>
            <span className={s.fieldLabel}>Composite (as printed on the report)</span>
            <input
              type="number"
              min={1}
              max={36}
              step={1}
              value={compositeValue}
              onChange={(e) => setComposite(e.target.value)}
              required
              placeholder="Fills in from the section scores"
              className={s.input}
            />
          </label>
          {error && <p role="alert" className={s.error}>{error}</p>}
          <div className={s.modalActions}>
            <button type="button" className={s.btnSecondary} onClick={onClose} disabled={pending}>Cancel</button>
            <button type="submit" className={s.btnPrimary} disabled={pending}>{pending ? 'Saving…' : 'Add'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function formatScoreDate(iso: string) {
  return parseLocalOrIso(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

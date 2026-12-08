// Official SAT/PSAT scores panel for the tutor's student-detail
// page. Optional domain bands can be entered with a score or edited later.
//
// Scores the student entered themselves carry a "Self-reported" badge.
// They don't count toward the impact numbers or the LessonWorks sync
// (lib/practice/official-tests.ts). To count one, remove it and add it
// here from the score report.

'use client';

import { useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { addOfficialScore, removeOfficialScore, updateOfficialScoreDomains } from './actions';
import { parseLocalOrIso } from '@/lib/formatters';
import { useConfirm } from '@/lib/ui/ConfirmDialog';
import { OfficialScoreDomainFields } from '@/lib/practice/OfficialScoreDomainFields';
import { SAT_DOMAIN_FIELDS, SECTION_RANGE } from '@/lib/practice/official-tests';
import s from './StudentDetail.module.css';

const SELF_REPORTED_TITLE =
  'Entered by the student. Not counted in impact numbers or sent to LessonWorks. '
  + 'To count it, check the score report, remove this row, and add the score yourself.';

export function OfficialScoresCard({ studentId, scores }) {
  const [modal, setModal] = useState(null);
  const router = useRouter();

  return (
    <section className={s.card}>
      <div className={s.cardHeader}>
        <div className={s.sectionLabel}>Official scores</div>
        <button
          type="button"
          className={s.cardHeaderLink}
          onClick={() => setModal({ score: null })}
        >
          + Add
        </button>
      </div>

      {scores.length === 0 ? (
        <p className={s.empty}>No official scores recorded.</p>
      ) : (
        <ul className={s.scoreList}>
          {scores.map((sc) => (
            <ScoreRow
              key={sc.id}
              studentId={studentId}
              score={sc}
              onEdit={() => setModal({ score: sc })}
              onRemoved={() => router.refresh()}
            />
          ))}
        </ul>
      )}

      {modal && (
        <ScoreModal
          studentId={studentId}
          score={modal.score}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); router.refresh(); }}
        />
      )}
    </section>
  );
}

function ScoreRow({ studentId, score, onEdit, onRemoved }) {
  const [pending, startTransition] = useTransition();
  const [confirm, confirmDialog] = useConfirm();
  const domains = SAT_DOMAIN_FIELDS.filter(([key]) => score[key] != null);
  return (
    <li className={s.scoreRow}>
      <div className={s.scoreRowMain}>
        <div className={s.scoreRowDate}>
          {/* Always include the year. The shared formatDate helper
              omits it for current-year dates, which made the score
              rows wrap inconsistently between, say, "Mar 13" and
              "Dec 5, 2025". */}
          {formatScoreDate(score.test_date)}
          <span className={s.scoreRowType}>{score.test_type ?? 'SAT'}</span>
          {score.self_reported && (
            <span className={s.selfReported} title={SELF_REPORTED_TITLE}>Self-reported</span>
          )}
        </div>
        <div className={s.scoreRowScores}>
          <span className={s.scorePillTotal}>{score.composite_score}</span>
          <span className={s.scorePillRw}>RW {score.rw_score}</span>
          <span className={s.scorePillMath}>Math {score.math_score}</span>
        </div>
      </div>
      {domains.length > 0 && (
        <div className={s.scoreRowDomains}>
          {domains.map(([key, label]) => (
            <span key={key} className={s.domainChip}>
              {label} <strong>{score[key]}/7</strong>
            </span>
          ))}
        </div>
      )}
      <div className={s.scoreRowActions}>
        <button
          type="button"
          className={s.cardHeaderLink}
          disabled={pending}
          onClick={onEdit}
          aria-label={`Edit domain scores for ${score.test_type ?? 'SAT'} on ${formatScoreDate(score.test_date)}`}
        >
          Edit domains
        </button>
        <button
          type="button"
          className={s.scoreRemove}
          disabled={pending}
          onClick={async () => {
            const ok = await confirm({
              title: 'Remove this score?',
              confirmLabel: 'Remove',
              tone: 'danger',
            });
            if (!ok) return;
            const fd = new FormData();
            fd.set('student_id', studentId);
            fd.set('id', score.id);
            startTransition(async () => {
              const res = await removeOfficialScore(null, fd);
              if (res?.ok) onRemoved?.();
            });
          }}
          aria-label="Remove score"
        >
          ✕
        </button>
      </div>
      {confirmDialog}
    </li>
  );
}

function ScoreModal({ studentId, score, onClose, onSaved }) {
  const titleId = useId();
  const [testDate, setTestDate] = useState('');
  const [testType, setTestType] = useState('SAT');
  const [rw, setRw] = useState('');
  const [math, setMath] = useState('');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState(null);

  const composite = (Number(rw) || 0) + (Number(math) || 0);
  const range = SECTION_RANGE[testType === 'PSAT' ? 'PSAT' : 'SAT'];

  function onSubmit(e) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    fd.set('student_id', studentId);
    if (score) {
      fd.set('id', score.id);
      for (const [key] of SAT_DOMAIN_FIELDS) {
        if (fd.get(key) === String(score[key] ?? '')) fd.delete(key);
      }
    } else {
      fd.set('test_date', testDate);
      fd.set('test_type', testType);
      fd.set('rw_score', rw);
      fd.set('math_score', math);
    }
    startTransition(async () => {
      const save = score ? updateOfficialScoreDomains : addOfficialScore;
      const res = await save(null, fd);
      if (!res?.ok) {
        setError(res?.error ?? 'Could not save');
        return;
      }
      onSaved?.();
    });
  }

  return (
    <div className={s.modalOverlay} onClick={onClose} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className={s.modal} onClick={(e) => e.stopPropagation()}>
        <div className={s.modalHeader}>
          <strong id={titleId} className={s.modalTitle}>{score ? 'Edit domain scores' : 'Add official score'}</strong>
          <button type="button" className={s.modalClose} onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={onSubmit} className={s.modalBody}>
          {score ? (
            <>
              <p className={s.muted}>{score.test_type ?? 'SAT'} · {formatScoreDate(score.test_date)}</p>
              <OfficialScoreDomainFields scores={score} disabled={pending} />
            </>
          ) : (
            <>
              <div className={s.fieldRow}>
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
                <label className={`${s.field} ${s.fieldNarrow}`}>
                  <span className={s.fieldLabel}>Type</span>
                  <select
                    value={testType}
                    onChange={(e) => setTestType(e.target.value)}
                    className={s.input}
                  >
                    <option value="SAT">SAT</option>
                    <option value="PSAT">PSAT</option>
                  </select>
                </label>
              </div>

              <div className={s.fieldRow}>
                <label className={s.field}>
                  <span className={s.fieldLabel}>Reading & Writing</span>
                  <input
                    type="number"
                    min={range.min}
                    max={range.max}
                    step={10}
                    value={rw}
                    onChange={(e) => setRw(e.target.value)}
                    required
                    placeholder={`${range.min}-${range.max}`}
                    className={s.input}
                  />
                </label>
                <label className={s.field}>
                  <span className={s.fieldLabel}>Math</span>
                  <input
                    type="number"
                    min={range.min}
                    max={range.max}
                    step={10}
                    value={math}
                    onChange={(e) => setMath(e.target.value)}
                    required
                    placeholder={`${range.min}-${range.max}`}
                    className={s.input}
                  />
                </label>
              </div>

              {rw && math && (
                <div className={s.compositeRow}>
                  Composite <strong>{composite}</strong>
                </div>
              )}
              <details className={s.domainDisclosure}>
                <summary>Add domain scores (optional)</summary>
                <OfficialScoreDomainFields disabled={pending} />
              </details>
            </>
          )}

          {error && <p role="alert" className={s.error}>{error}</p>}

          <div className={s.modalActions}>
            <button type="button" className={s.btnSecondary} onClick={onClose} disabled={pending}>
              Cancel
            </button>
            <button type="submit" className={s.btnPrimary} disabled={pending}>
              {pending ? 'Saving…' : score ? 'Save domains' : 'Add'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function formatScoreDate(iso) {
  if (!iso) return '';
  const d = parseLocalOrIso(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

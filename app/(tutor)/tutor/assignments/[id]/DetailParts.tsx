// Building blocks shared by the single-student and group layouts of
// /tutor/assignments/[id]: the hero header, tinted stat tiles, the due
// pill, the questions list and the Manage card. Server-rendered.

import type { ComponentType, ReactNode } from 'react';
import { IconTile } from '@/lib/ui/IconTile';
import { AssignmentTypeBadge } from '@/lib/ui/AssignmentTypeBadge';
import { BackLink } from '@/lib/ui/ActionLink';
import { formatDate } from '@/lib/formatters';
import { QuestionBankIcon, SettingsIcon } from '@/lib/ui/icons';
import { accuracyPalette, pct, type DetailModel, type DetailQuestion, type Palette } from './detail-model';
import s from './AssignmentViews.module.css';

type IconComponent = ComponentType<{ size?: number; className?: string }>;

export function DetailHero({
  model,
  eyebrow,
  lead = null,
  actions = null,
  children = null,
}: {
  model: DetailModel;
  eyebrow: ReactNode;
  /** Left of the title: the student's avatar, or the group icon. */
  lead?: ReactNode;
  /** Right side: the primary buttons. */
  actions?: ReactNode;
  /** Under the meta row (e.g. the student line). */
  children?: ReactNode;
}) {
  const a = model.assignment;
  return (
    <header className={s.hero}>
      <div className={s.heroMain}>
        {lead}
        <div className={s.heroText}>
          <div className={s.eyebrow}>{eyebrow}</div>
          <h1 className={s.h1}>{a.title}</h1>
          {children}
          <div className={s.metaRow}>
            <AssignmentTypeBadge type={a.type as 'questions'} />
            {a.scopeLabel && <span className={s.metaChip}>{a.scopeLabel}</span>}
            <DuePill model={model} />
            {a.createdAt && <span className={s.metaText}>Assigned {formatDate(a.createdAt)}</span>}
            {a.teacherName && <span className={s.metaText}>by {a.teacherName}</span>}
            {a.archivedAt && <span className={s.archivedChip}>Archived</span>}
          </div>
        </div>
      </div>
      {actions && <div className={s.heroActions}>{actions}</div>}
      {a.description && <p className={s.description}>{a.description}</p>}
    </header>
  );
}

export function DuePill({ model }: { model: DetailModel }) {
  const { dueDate } = model.assignment;
  if (!dueDate) return <span className={s.metaText}>No due date</span>;
  const days = model.dueInDays;
  let when = '';
  if (days != null) {
    if (days === 0) when = 'today';
    else if (days === 1) when = 'tomorrow';
    else if (days > 1) when = `in ${days} days`;
    else if (days === -1) when = '1 day ago';
    else when = `${-days} days ago`;
  }
  const done = model.students.length > 0 && model.students.every((st) => st.completedAt);
  const cls = done ? s.dueDone : model.isOverdue ? s.dueLate : (days != null && days <= 2) ? s.dueSoon : s.dueOn;
  return (
    <span className={`${s.duePill} ${cls}`}>
      {model.isOverdue && !done ? 'Overdue' : 'Due'} {formatDate(dueDate)}
      {when && !done && <span className={s.dueWhen}> · {when}</span>}
    </span>
  );
}

export function StatTile({
  icon,
  palette,
  label,
  value,
  sub = null,
  meter = null,
  emphasis = false,
}: {
  icon: IconComponent;
  palette: Palette;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  meter?: number | null;
  /** Colors the value with the tile's tint (status, warnings). */
  emphasis?: boolean;
}) {
  return (
    <div className={`${s.statTile} ${s[`tint_${palette}`] ?? ''}`}>
      <span className={s.statHead}>
        <IconTile icon={icon} palette={palette} size="sm" />
        <span className={s.statLabel}>{label}</span>
      </span>
      <span className={`${s.statValue} ${emphasis ? s.statValueTint : ''}`}>{value}</span>
      {meter != null && (
        <span className={s.statMeter} aria-hidden="true">
          <span className={s.statMeterFill} style={{ width: `${meter === 0 ? 0 : Math.max(meter, 3)}%` }} />
        </span>
      )}
      {sub && <span className={s.statSub}>{sub}</span>}
    </div>
  );
}

export function CardHead({
  icon,
  palette,
  title,
  count = null,
  hint = null,
  right = null,
}: {
  icon: IconComponent;
  palette: Palette;
  title: string;
  count?: ReactNode;
  hint?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <div className={s.cardHead}>
      <IconTile icon={icon} palette={palette} size="md" />
      <div className={s.cardHeadText}>
        <h2 className={s.groupTitle}>
          {title}
          {count != null && <span className={s.groupCount}>{count}</span>}
        </h2>
        {hint && <div className={s.cardHint}>{hint}</div>}
      </div>
      {right && <div className={s.cardHeadRight}>{right}</div>}
    </div>
  );
}

/** One student's answers (single) or the cohort's accuracy (group). */
export function QuestionsCard({ model, mode }: { model: DetailModel; mode: 'single' | 'group' }) {
  const qs = model.questions;
  if (qs.length === 0) return null;
  const studentTotal = model.students.length;

  let summary: ReactNode = null;
  if (mode === 'single') {
    const correct = qs.filter((q) => q.correct > 0).length;
    const wrong = qs.filter((q) => q.done > 0 && q.correct === 0).length;
    const open = qs.length - correct - wrong;
    summary = (
      <div className={s.qSummary}>
        <span className={`${s.qChip} ${s.qCorrect}`}>{correct} correct</span>
        <span className={`${s.qChip} ${s.qWrong}`}>{wrong} wrong</span>
        <span className={`${s.qChip} ${s.qOpen}`}>{open} unanswered</span>
      </div>
    );
  }

  return (
    <section className={s.card}>
      <CardHead
        icon={QuestionBankIcon}
        palette="violet"
        title="Questions"
        count={qs.length}
        hint={mode === 'single'
          ? 'First-try result on each question in this assignment.'
          : 'How the group did on each question, first try.'}
        right={summary}
      />
      <ol className={s.qList}>
        {qs.map((q, i) => (
          <QuestionRow key={q.id} q={q} index={i} mode={mode} studentTotal={studentTotal} />
        ))}
      </ol>
    </section>
  );
}

function QuestionRow({ q, index, mode, studentTotal }: {
  q: DetailQuestion; index: number; mode: 'single' | 'group'; studentTotal: number;
}) {
  let status: ReactNode;
  let tone: string;
  if (mode === 'single') {
    if (q.done === 0) { status = 'Unanswered'; tone = s.qOpen; }
    else if (q.correct > 0) { status = 'Correct'; tone = s.qCorrect; }
    else { status = 'Wrong'; tone = s.qWrong; }
  } else {
    const p = pct(q.correct, q.done);
    const pal = accuracyPalette(p);
    tone = pal === 'success' ? s.qCorrect : pal === 'amber' ? s.qOk : pal === 'danger' ? s.qWrong : s.qOpen;
    status = p == null ? 'No answers' : `${p}%`;
  }
  return (
    <li className={s.qRow}>
      <span className={`${s.qIndex} ${mode === 'single' ? tone : ''}`}>{index + 1}</span>
      <div className={s.qInfo}>
        <span className={s.qCode}>{q.code}</span>
        <span className={s.qMeta}>
          {[q.domain, q.skill, q.band != null ? `Band ${q.band}` : null].filter(Boolean).join(' · ')}
        </span>
      </div>
      {mode === 'group' && (
        <span className={s.qCohort}>
          {q.correct} of {q.done} correct
          <span className={s.muted}> · {q.done}/{studentTotal} answered</span>
        </span>
      )}
      <span className={`${s.qChip} ${tone}`}>{status}</span>
    </li>
  );
}

/** Secondary actions: add students, reassign a copy, remove. */
export function ManageCard({ hint, children }: { hint: string; children: ReactNode }) {
  return (
    <section className={`${s.card} ${s.manageCard}`}>
      <CardHead icon={SettingsIcon} palette="slate" title="Manage" hint={hint} />
      <div className={s.manageRow}>{children}</div>
    </section>
  );
}

export function DetailBack() {
  return <BackLink href="/tutor/assignments">Assignments</BackLink>;
}

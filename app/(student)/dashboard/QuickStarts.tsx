// Dashboard · the three ways to practise without being told to: a set
// of questions, a full test, and review of what is due. Each is one tap
// from the page a student lands on.

import Link from 'next/link';
import s from './Dashboard.module.css';

export interface QuickStartsProps {
  /** An unfinished practice session of the student's own. */
  resume: { href: string; title: string; progress: string } | null;
  reviewDue: number;
}

export function QuickStarts({ resume, reviewDue }: QuickStartsProps) {
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-practice">
      <h2 className={s.sectionLabel} id="dashboard-practice">
        Practice on your own
      </h2>
      {resume && (
        <div className={s.practiceRow}>
          <div className={s.taskBody}>
            <strong className={s.taskTitle}>{resume.title}</strong>
            <div className={s.taskMeta}>{resume.progress}</div>
          </div>
          <Link className={s.startBtn} href={resume.href}>
            Resume
          </Link>
        </div>
      )}
      <ul className={s.quickList}>
        <li>
          <Link className={s.quickLink} href="/practice/start">
            <strong>Practice questions</strong>
            <span>{resume ? 'Start a new set' : 'Choose topics and difficulty'}</span>
          </Link>
        </li>
        <li>
          <Link className={s.quickLink} href="/practice/tests">
            <strong>Practice test</strong>
            <span>Full length, timed</span>
          </Link>
        </li>
        <li>
          <Link className={s.quickLink} href="/review">
            <strong>Review</strong>
            <span>{reviewDue > 0 ? `${reviewDue} due now` : 'Missed questions and notes'}</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

// Dashboard · the three ways to practise without being told to: a set
// of questions, a full test, and review of what is due. Each is one tap
// from the page a student lands on, as a coloured tile with its icon.

import Link from 'next/link';
import { IconTile } from '@/lib/ui/IconTile';
import { InfoTip } from '@/lib/ui/InfoTip';
import { PracticeIcon, ReviewIcon, TestIcon } from '@/lib/ui/icons';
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
        <InfoTip label="practising on your own">
          Work you choose yourself, on top of anything assigned. Practice questions lets you pick
          topics and difficulty; a practice test is full length and timed; Review brings back
          questions you missed or marked.
        </InfoTip>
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
          <Link className={`${s.quickLink} ${s.quick_questions}`} href="/practice/start">
            <IconTile icon={PracticeIcon} palette="math" className={s.quickIcon} />
            <strong>Practice questions</strong>
            <span>{resume ? 'Start a new set' : 'Choose topics and difficulty'}</span>
            <span className={s.quickArrow} aria-hidden="true">→</span>
          </Link>
        </li>
        <li>
          <Link className={`${s.quickLink} ${s.quick_test}`} href="/practice/tests">
            <IconTile icon={TestIcon} palette="gold" className={s.quickIcon} />
            <strong>Practice test</strong>
            <span>Full length, timed</span>
            <span className={s.quickArrow} aria-hidden="true">→</span>
          </Link>
        </li>
        <li>
          <Link className={`${s.quickLink} ${s.quick_review}`} href="/review">
            <IconTile icon={ReviewIcon} palette="violet" className={s.quickIcon} />
            <strong>Review</strong>
            <span>
              {reviewDue > 0
                ? <><span className={s.quickCount}>{reviewDue}</span> due now</>
                : 'Missed questions and notes'}
            </span>
            <span className={s.quickArrow} aria-hidden="true">→</span>
          </Link>
        </li>
      </ul>
    </section>
  );
}

// Dashboard · where the student stands against their target.
//
// Official scores lead (lib/practice/dashboard-score.ts): with two or
// more sittings, the superscore and the best single sitting; with one,
// that sitting. A student with no official score sees their latest
// practice test, labelled as practice so it is never read as a real
// result. The breakdown by domain and skill is a page away on
// Performance.

import Link from 'next/link';
import { ActionLink } from '@/lib/ui/ActionLink';
import { InfoTip } from '@/lib/ui/InfoTip';
import { LocalDate } from '@/lib/ui/LocalDate';
import { formatDate } from '@/lib/formatters';
import type { DashboardScore, OfficialStanding, PracticeStanding, ScoreEntry } from '@/lib/practice/dashboard-score';
import s from './Dashboard.module.css';

export function ScoreCard({ score }: { score: DashboardScore }) {
  const { official, practice, target, toGo } = score;
  const name = score.test === 'act' ? 'ACT' : 'SAT';
  return (
    <section className={`${s.card} ${s.tasksCard}`} aria-labelledby="dashboard-score">
      <div className={s.cardHeader}>
        <h2 className={s.sectionLabel} id="dashboard-score">
          Your {name} score
          <InfoTip label={`your ${name} score`}>
            {name === 'SAT'
              ? 'Official SAT scores count first. With more than one, your superscore adds your best Reading and Writing score to your best Math score, even from different test days; most colleges accept it. '
              : 'Official ACT scores count first. With more than one, your superscore averages your best English, Math and Reading scores, even from different test days; many colleges accept it. '}
            Practice tests show here only until you have an official score.
          </InfoTip>
        </h2>
        <ActionLink href="/performance">Performance</ActionLink>
      </div>
      {official ? (
        <OfficialScore official={official} practice={practice} name={name} />
      ) : practice ? (
        <PracticeScore practice={practice} />
      ) : (
        <div className={s.emptyWithAction}>
          <p className={s.empty}>
            No full test score yet.
            {target != null && <> Your target is {target}.</>}
          </p>
          <ActionLink href="/practice/tests" variant="outline">Take a practice test</ActionLink>
        </div>
      )}
      {target != null && score.headline != null && (
        <p className={s.scoreTarget}>
          {toGo === 0
            ? `You’ve reached your target of ${target}.`
            : `Target ${target} · ${toGo} point${toGo === 1 ? '' : 's'} to go`}
        </p>
      )}
      {target == null && score.test === 'sat' && (
        <div>
          <ActionLink href="/account" variant="outline">Set a target score</ActionLink>
        </div>
      )}
    </section>
  );
}

function OfficialScore({
  official,
  practice,
  name,
}: {
  official: OfficialStanding;
  practice: PracticeStanding | null;
  name: string;
}) {
  const { superscore, bestSitting } = official;
  // A practice test taken since the last sitting is worth a line: it is
  // the freshest sign of where the student is now.
  const newerPractice = practice && practice.latest.at.slice(0, 10) > official.latestAt ? practice.latest : null;
  // Superscore from one test day: that day is the best single test too.
  const oneDay = superscore != null && superscore.sittings === 1;

  return (
    <>
      {superscore ? (
        <div className={s.scoreLead}>
          <span className={`${s.scoreBadge} ${s.scoreBadge_super}`}>Official superscore</span>
          <span className={s.scoreValue}>{superscore.total}</span>
          <p className={s.scoreMeta}>
            {superscore.parts}
            {' · '}
            {superscore.sittings > 1
              ? `best sections from ${superscore.sittings} test days`
              : `all from your ${formatDate(superscore.best[0].at)} test`}
            {' · '}
            {official.sittings} official {name}s
          </p>
        </div>
      ) : (
        <div className={s.scoreLead}>
          <span className={`${s.scoreBadge} ${s.scoreBadge_official}`}>Official {name}</span>
          <span className={s.scoreValue}>{bestSitting.total}</span>
          <p className={s.scoreMeta}>
            {formatDate(bestSitting.at.slice(0, 10))}
            {bestSitting.parts && <> · {bestSitting.parts}</>}
          </p>
        </div>
      )}
      {superscore && !oneDay && (
        <ScoreLine
          label="Best single test"
          entry={bestSitting}
          tone="official"
        />
      )}
      {newerPractice && <ScoreLine label="Latest practice test" entry={newerPractice} tone="practice" />}
    </>
  );
}

function PracticeScore({ practice }: { practice: PracticeStanding }) {
  const { latest, change, best } = practice;
  return (
    <>
      <div className={s.scoreLead}>
        <span className={`${s.scoreBadge} ${s.scoreBadge_practice}`}>Practice test result</span>
        <div className={s.scoreRow}>
          <span className={s.scoreValue}>{latest.total}</span>
          {change != null && change !== 0 && (
            <span className={change > 0 ? s.scoreUp : s.scoreDown}>
              {change > 0 ? '▲' : '▼'} {Math.abs(change)} since your last practice test
            </span>
          )}
        </div>
        <p className={s.scoreMeta}>
          <EntryLabel entry={latest} />
          {' · '}
          <LocalDate iso={latest.at} />
          {latest.parts && <> · {latest.parts}</>}
        </p>
      </div>
      {best && <ScoreLine label="Best practice test" entry={best} tone="practice" />}
      <p className={s.scoreNote}>
        Not an official score yet. Add official scores on <Link className={s.inlineLink} href="/performance">Performance</Link> when you get them.
      </p>
    </>
  );
}

function ScoreLine({ label, entry, tone }: { label: string; entry: ScoreEntry; tone: 'official' | 'practice' }) {
  return (
    <div className={`${s.scoreLine} ${tone === 'official' ? s.scoreLine_official : s.scoreLine_practice}`}>
      <span className={s.scoreLineLabel}>{label}</span>
      <span className={s.scoreLineValue}>{entry.total}</span>
      <span className={s.scoreLineMeta}>
        {entry.kind === 'official' ? formatDate(entry.at.slice(0, 10)) : <><EntryLabel entry={entry} /> · <LocalDate iso={entry.at} /></>}
        {entry.parts && <> · {entry.parts}</>}
      </span>
    </div>
  );
}

function EntryLabel({ entry }: { entry: ScoreEntry }) {
  return entry.href ? (
    <Link className={s.inlineLink} href={entry.href}>
      {entry.label}
    </Link>
  ) : (
    <>{entry.label}</>
  );
}

// Coverage tab: what the student has worked on so far, one row per SAT
// curriculum unit (get_student_coverage): different questions tried
// (practice and assignments; practice tests are not counted) out of
// those published for the unit, mastery, the 4-week trend and status,
// grouped by domain. Above it, how much of the curriculum is started,
// mastered or slipping, and what is due in the student's review queue.
//
// The curriculum has SAT units only. A student with ACT practice also
// gets ACT accuracy by section and category; one with ACT practice and
// no SAT answers gets that alone.

import { SkillBreakdownCard } from '@/lib/practice/SkillBreakdownCard';
import { SAT_TAXONOMY } from '@/lib/practice/sat-taxonomy';
import type { CoverageData, CoverageUnit } from '../_load/tabs';
import { CardHead } from './parts';
import { Tile } from './SnapshotTiles';
import s from '../StudentDetail.module.css';

const STATUS_LABELS: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  practiced: 'Practiced',
  mastered: 'Mastered',
  decayed: 'Decayed',
};

const DOMAINS = new Map(SAT_TAXONOMY.map((d) => [d.code, d]));

export function CoverageTab({ d }: { d: CoverageData }) {
  const { units, due, aggregateAct } = d;
  const actHasData = aggregateAct.totalAttempts > 0 && aggregateAct.performance.sections.length > 0;
  const satStarted = units.some((u) => u.attempts_count > 0);
  const showSat = units.length > 0 && (satStarted || !actHasData);

  const count = (status: string) => units.filter((u) => u.status === status).length;
  const started = units.length - count('not_started');
  const decayed = count('decayed');
  const dueParts = [
    plural(due.questions + due.actQuestions, 'question'),
    plural(due.skills, 'skill'),
    plural(due.flashcards, 'card'),
    plural(due.lessons, 'lesson check'),
  ].filter(Boolean);

  return (
    <>
      <section aria-label="Coverage summary" className={s.tiles}>
        {showSat && (
          <>
            <Tile
              label="Units started"
              value={`${started} of ${units.length}`}
              sub={`${count('in_progress')} in progress · ${count('practiced')} practiced`}
            />
            <Tile label="Mastered" value={count('mastered')} sub="At or above the unit’s mastery mark" />
            <Tile
              label="Decayed"
              value={decayed}
              sub="Slipping from an earlier peak"
              tone={decayed > 0 ? 'bad' : undefined}
            />
          </>
        )}
        <Tile
          label="Due for review"
          value={due.total}
          sub={due.total > 0 ? dueParts.join(' · ') : 'Nothing due in the review queue'}
        />
      </section>

      {showSat && (
        <section className={s.card}>
          <CardHead title="Coverage & trend" />
          <p className={s.cardSub}>
            One row per SAT curriculum unit: different questions tried so far (practice tests aside),
            mastery now, and how mastery moved over the last four weeks.
          </p>
          <div className={s.tableWrap}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th className={s.th} scope="col">Unit</th>
                  <th className={s.thNum} scope="col">Questions tried</th>
                  <th className={s.thNum} scope="col">Mastery</th>
                  <th className={s.thNum} scope="col">4 weeks</th>
                  <th className={s.th} scope="col">Status</th>
                </tr>
              </thead>
              {groupByDomain(units).map((group) => (
                <tbody key={group.code}>
                  <tr>
                    <th className={s.coverageGroup} colSpan={5} scope="rowgroup">
                      {group.name}
                      {group.section && <span className={s.coverageGroupSection}>{group.section}</span>}
                    </th>
                  </tr>
                  {group.units.map((u) => <UnitRow key={`${u.domain_code}-${u.skill_code}`} u={u} />)}
                </tbody>
              ))}
            </table>
          </div>
        </section>
      )}

      {actHasData && (
        <section className={s.card}>
          <CardHead title="ACT · last 90 days" />
          <p className={s.cardSub}>
            The curriculum has no ACT units yet, so ACT work shows as accuracy by section and category.
          </p>
          <div className={s.perfGrid}>
            <SkillBreakdownCard
              title="ACT"
              tone="math"
              domains={aggregateAct.performance.sections.map((sec) => ({
                name: sec.label,
                correct: sec.correct,
                total: sec.total,
                skills: sec.categories.map((c) => ({ name: c.name, correct: c.correct, total: c.total })),
              }))}
            />
          </div>
        </section>
      )}

      {!showSat && !actHasData && (
        <section className={s.card}>
          <CardHead title="Coverage & trend" />
          <p className={s.empty}>No curriculum units to show yet.</p>
        </section>
      )}
    </>
  );
}

function UnitRow({ u }: { u: CoverageUnit }) {
  const answered = u.attempts_count > 0;
  const trend = Math.round(u.trend_4w ?? 0);
  const trendCls = [s.tdNum, answered && trend > 0 ? s.trendUp : null, answered && trend < 0 ? s.trendDown : null]
    .filter(Boolean).join(' ');
  return (
    <tr className={u.status === 'decayed' ? s.coverageDecayed : undefined}>
      <td className={s.td}>{u.title}</td>
      <td className={s.tdNum}>
        {answered ? (
          <>
            {u.attempts_count.toLocaleString()}
            <span className={s.muted}> of {u.questions_available.toLocaleString()}</span>
          </>
        ) : '—'}
      </td>
      <td className={s.tdNum}>{answered ? Math.round(u.mastery) : '—'}</td>
      <td className={trendCls}>{answered && trend !== 0 ? `${trend > 0 ? '+' : '−'}${Math.abs(trend)}` : '—'}</td>
      <td className={s.td}>
        <span className={`${s.statusChip} ${s[`status_${u.status}`] ?? ''}`}>
          {STATUS_LABELS[u.status] ?? u.status}
        </span>
      </td>
    </tr>
  );
}

/** Units in curriculum order, gathered under their domain (a domain's
 *  place is where its first unit falls). */
function groupByDomain(units: CoverageUnit[]) {
  const groups = new Map<string, { code: string; name: string; section: string | null; units: CoverageUnit[] }>();
  for (const u of units) {
    let group = groups.get(u.domain_code);
    if (!group) {
      const domain = DOMAINS.get(u.domain_code);
      group = {
        code: u.domain_code,
        name: domain?.name ?? u.domain_code,
        section: domain ? (domain.subjectCode === 'math' ? 'Math' : 'Reading & Writing') : null,
        units: [],
      };
      groups.set(u.domain_code, group);
    }
    group.units.push(u);
  }
  return [...groups.values()];
}

function plural(n: number, noun: string): string | null {
  return n > 0 ? `${n} ${noun}${n === 1 ? '' : 's'}` : null;
}

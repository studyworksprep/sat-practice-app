// Overview → Skills at a glance (last 90 days). Used to be two full
// skill-breakdown cards that filled most of the page; now a compact
// summary with the full breakdown one click away:
//
//   per section   the section's accuracy, then one thin bar per domain
//   focus skills  the weakest skills with enough answers to mean
//                 something (FOCUS_MIN_ANSWERS), weakest first
//   expand        <details> holds the same SkillBreakdownCards as
//                 before, for a tutor who wants every skill here
//
// SAT shows Math and Reading and Writing; ACT (when the student has
// ACT work) shows its sections as the domains.

import { SkillBreakdownCard } from '@/lib/practice/SkillBreakdownCard';
import { ActionLink } from '@/lib/ui/ActionLink';
import type { OverviewData } from '../_load/overview';
import { profileHref } from '@/lib/tutor/student-page-paths';
import { CardHead } from './parts';
import o from './Overview.module.css';
import s from '../StudentDetail.module.css';

const FOCUS_MIN_ANSWERS = 5;
const FOCUS_LIMIT = 4;

interface Domain { name: string; correct: number; total: number; skills: Array<{ name: string; correct: number; total: number }> }
interface Group { key: string; title: string; tone: 'math' | 'rw' | 'act'; domains: Domain[] }

function pct(correct: number, total: number): number | null {
  return total > 0 ? Math.round((correct / total) * 100) : null;
}

function bucket(p: number | null): string {
  if (p == null) return '';
  return p >= 75 ? o.high : p >= 50 ? o.mid : o.low;
}

export function SkillsGlance({ d }: { d: OverviewData }) {
  const { student, aggregate, aggregateAct } = d;
  const groups: Group[] = [];
  if (aggregate.performance.math.domains.length > 0) {
    groups.push({ key: 'math', title: 'Math', tone: 'math', domains: aggregate.performance.math.domains });
  }
  if (aggregate.performance.rw.domains.length > 0) {
    groups.push({ key: 'rw', title: 'Reading & Writing', tone: 'rw', domains: aggregate.performance.rw.domains });
  }
  if (aggregateAct && aggregateAct.totalAttempts > 0 && aggregateAct.performance.sections.length > 0) {
    groups.push({
      key: 'act',
      title: 'ACT',
      tone: 'act',
      domains: aggregateAct.performance.sections.map((sec) => ({
        name: sec.label,
        correct: sec.correct,
        total: sec.total,
        skills: sec.categories.map((c) => ({ name: c.name, correct: c.correct, total: c.total })),
      })),
    });
  }

  const focus = groups
    .flatMap((g) => g.domains.flatMap((dm) => dm.skills.map((sk) => ({ ...sk, group: g }))))
    .filter((sk) => sk.total >= FOCUS_MIN_ANSWERS)
    .map((sk) => ({ ...sk, pct: pct(sk.correct, sk.total) as number }))
    .filter((sk) => sk.pct < 75)
    .sort((a, b) => a.pct - b.pct || b.total - a.total)
    .slice(0, FOCUS_LIMIT);

  return (
    <section className={s.card}>
      <CardHead
        title="Skills"
        tip={<>
          Accuracy on every question answered in the last 90 days, by section and domain. Focus
          skills are the weakest ones with at least {FOCUS_MIN_ANSWERS} answers. Bars: red under
          50%, amber 50–74%, green 75% and up.
        </>}
      >
        <ActionLink href={profileHref(student.id, 'stats')}>Statistics</ActionLink>
      </CardHead>
      {groups.length === 0 ? (
        <p className={s.empty}>No practice in the last 90 days.</p>
      ) : (
        <>
          <p className={o.skillsSpan}>Last 90 days</p>
          <div className={o.skillGroups}>
            {groups.map((g) => {
              const correct = g.domains.reduce((n, dm) => n + dm.correct, 0);
              const total = g.domains.reduce((n, dm) => n + dm.total, 0);
              const gp = pct(correct, total);
              return (
                <div key={g.key} className={`${o.skillGroup} ${o[`group_${g.tone}`]}`}>
                  <div className={o.skillGroupHead}>
                    <span className={o.skillGroupTitle}>{g.title}</span>
                    <span className={o.skillGroupPct}>{gp == null ? '—' : `${gp}%`}</span>
                  </div>
                  <ul className={o.domainBars}>
                    {g.domains.map((dm) => {
                      const dp = pct(dm.correct, dm.total);
                      return (
                        <li key={dm.name} className={o.domainBar}>
                          <span className={o.domainName} title={dm.name}>{dm.name}</span>
                          <span className={o.track} role="img" aria-label={`${dm.name}: ${dm.correct} of ${dm.total} correct`}>
                            <span className={`${o.fill} ${bucket(dp)}`} style={{ width: `${dp ?? 0}%` }} />
                          </span>
                          <span className={o.domainPct}>{dp == null ? '—' : `${dp}%`}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>

          {focus.length > 0 && (
            <div className={o.focus}>
              <h3 className={o.recentTitle}>Focus skills</h3>
              <ul className={o.focusList}>
                {focus.map((sk) => (
                  <li key={`${sk.group.key}-${sk.name}`} className={o.focusItem}>
                    <span className={o.focusName}>{sk.name}</span>
                    <span className={o.focusMeta}>{sk.correct}/{sk.total}</span>
                    <span className={`${o.focusPct} ${bucket(sk.pct)}`}>{sk.pct}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <details className={o.more}>
            <summary className={o.moreSummary}>Every skill</summary>
            <div className={`${o.moreBody} ${s.perfGrid}`}>
              {groups.map((g) => (
                <SkillBreakdownCard
                  key={g.key}
                  title={g.title}
                  tone={g.tone === 'rw' ? 'rw' : 'math'}
                  domains={g.domains}
                  showPriorityLegend={false}
                />
              ))}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

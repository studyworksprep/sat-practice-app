// Tutor → Performance. Roster-wide aggregations to answer "what
// should I focus on?". Server-rendered; one loader call does
// the whole aggregation and the page renders the result.
//
// Layout: stats strip on top, then a "cohort progress" card
// (weekly accuracy trend + volume) for the time-series view,
// then the skill heatmap as a grid of colored tiles grouped by
// domain. The standalone Common-errors card was folded into
// the heatmap's sort dropdown ("Most missed (cohort)").

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import {
  PerformanceIcon,
  ProgressIcon,
  AlgebraIcon,
  AdvMathIcon,
  ProblemSolvingIcon,
  GeometryIcon,
  InformationIcon,
  CraftIcon,
  ExpressionIcon,
  StandardEnglishIcon,
  MathIcon,
  ReadingWritingIcon,
  RosterIcon,
  CalendarIcon,
} from '@/lib/ui/icons';
import { TintTile, TintTileRow } from '@/lib/ui/TintTile';
import { IconTile } from '@/lib/ui/IconTile';
import { loadRosterPerformance, sortSkills } from './loader';
import { PerformanceSortToolbar } from './PerformanceSortToolbar';
import { CohortStudentsTable } from './CohortStudentsTable';
import { WeeklyTrendChart } from '@/lib/practice/WeeklyTrendChart';
import { PageHeader } from '@/lib/ui/PageHeader';
import { InfoTip } from '@/lib/ui/InfoTip';
import s from './Performance.module.css';

export const dynamic = 'force-dynamic';

export default async function TutorPerformancePage({ searchParams }) {
  const sp = (await searchParams) ?? {};
  const sort = typeof sp.sort === 'string' ? sp.sort : 'struggling';

  const { profile, supabase } = await requireUser();

  if (profile.role === 'student' || profile.role === 'practice') {
    redirect('/dashboard');
  }
  if (!['teacher', 'manager', 'admin'].includes(profile.role)) {
    redirect('/');
  }

  const data = await loadRosterPerformance(supabase);
  const sortedSkills = sortSkills(data.skills, sort);

  // Group skills by domain (subject + domain_name) for the
  // heatmap grid. Order RW domains first, then Math, with the
  // user's chosen sort applied within each domain. We lean on
  // a stable subject prefix on domain_code (R*/M*) where
  // available; falls back to the subject_code we don't have
  // here, so we just split by RW vs Math via the standard
  // domain_code prefixes.
  const byDomain = new Map();
  for (const sk of sortedSkills) {
    const key = sk.domain_name ?? '—';
    if (!byDomain.has(key)) {
      byDomain.set(key, {
        domain_code: sk.domain_code,
        domain_name: sk.domain_name,
        skills: [],
      });
    }
    byDomain.get(key).skills.push(sk);
  }
  const domainGroups = Array.from(byDomain.values()).sort((a, b) => {
    const aMath = isMathDomain(a.domain_code);
    const bMath = isMathDomain(b.domain_code);
    if (aMath !== bMath) return aMath ? 1 : -1;
    return (a.domain_name ?? '').localeCompare(b.domain_name ?? '');
  });

  const weakSkillCount = sortedSkills.filter((sk) => sk.accuracy < 0.6).length;

  return (
    <main className={s.container}>
      <PageHeader
        eyebrow="Analyze · Performance"
        title="Roster performance"
        description={`Where your roster is strongest and weakest, last ${data.windowDays} days of practice.`}
      />

      <TintTileRow>
        <TintTile
          icon={RosterIcon}
          palette="navy"
          label="Current students"
          value={data.rosterSize}
          meter={data.rosterSize > 0 ? Math.round((data.studentsWithActivity / data.rosterSize) * 100) : null}
          sub={
            data.studentsWithActivity === 0
              ? 'No practice activity yet'
              : `${data.studentsWithActivity} practiced in the last ${data.windowDays} days`
          }
          href="/tutor/roster"
          action="Roster"
        />
        <TintTile
          icon={CalendarIcon}
          palette="violet"
          label="Lookback window"
          value={`${data.windowDays}d`}
          sub="SAT and ACT practice"
        />
        <TintTile
          icon={ProgressIcon}
          palette="cyan"
          label="Attempts in window"
          value={data.totalAttempts.toLocaleString()}
          sub={data.studentsWithActivity > 0 ? `${Math.round(data.totalAttempts / data.studentsWithActivity)} per active student` : 'No practice in this period'}
        />
        <TintTile
          icon={PerformanceIcon}
          palette={weakSkillCount > 0 ? 'danger' : 'success'}
          label="SAT skills under 60%"
          value={weakSkillCount}
          sub={sortedSkills.length === 0 ? 'Not enough activity yet' : `of ${sortedSkills.length} skills with activity`}
          emphasis={weakSkillCount > 0}
        />
      </TintTileRow>

      {/* Cohort progress — weekly trend over the lookback window
          plus the per-student starting / final / impact summary
          (same numbers the per-student detail page and the Roster's
          past-students view show). The student table includes
          archived students behind a toggle so a tutor can scan the
          whole arc — current active progress plus prior outcomes —
          in one place. */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <div>
            <h2 className={s.h2}>
              <IconTile icon={ProgressIcon} palette="success" size="md" />
              Cohort progress
              <InfoTip label="cohort progress">
                Weekly cohort accuracy (line) over the last {data.windowDays}
                {' '}days, layered against attempt volume (bars). Empty weeks
                are gaps: the line skips over them rather than dipping to 0%.
              </InfoTip>
            </h2>
            <p className={s.cardHint}>SAT and ACT practice by week. The first bar covers two days.</p>
          </div>
        </div>
        {data.totalAttempts === 0 ? (
          <EmptyHint
            title="No activity yet."
            body="Once your students start answering questions, the weekly trend lights up here."
          />
        ) : (
          <WeeklyTrendChart trend={data.trend} />
        )}

        <div className={s.cohortDivider} />
        <div className={s.cohortTableHead}>
          <h3 className={s.h3}>
            Per-student summary
            <InfoTip label="the per-student summary">
              Starting / final score and impact for each student on your
              roster, computed live from official scores and practice
              tests. Same math the Roster&apos;s past-students view uses.
            </InfoTip>
          </h3>
        </div>
        <CohortStudentsTable students={data.students} />
      </section>

      {/* Skill heatmap */}
      <section className={s.card}>
        <div className={s.cardHead}>
          <div>
            <h2 className={s.h2}>
              <IconTile icon={PerformanceIcon} palette="cyan" size="md" />
              SAT skill heatmap
              <InfoTip label="the skill heatmap">
                Every skill the roster has worked on at least 5 times in the
                last {data.windowDays}{' '}days, grouped by domain, colored by
                cohort accuracy. The &ldquo;N below&rdquo; pill counts students whose
                own accuracy on the skill is under 60% (3+ attempts only).
              </InfoTip>
            </h2>
            <ul className={s.toneLegend} aria-label="Tile colors by cohort accuracy">
              <li><span className={`${s.toneSwatch} ${s.toneBad}`} />Under 60%</li>
              <li><span className={`${s.toneSwatch} ${s.toneOk}`} />60–80%</li>
              <li><span className={`${s.toneSwatch} ${s.toneGood}`} />80% and up</li>
            </ul>
          </div>
          <PerformanceSortToolbar initialSort={sort} />
        </div>

        {sortedSkills.length === 0 ? (
          <EmptyHint
            title="Not enough activity yet."
            body="Once your roster has 5+ attempts on a skill, it will appear here."
          />
        ) : (
          <div className={s.domainStack}>
            {domainGroups.map((group) => {
              const isMath = isMathDomain(group.domain_code);
              const SubIcon = subdomainIcon(group.domain_code);
              return (
                <div key={group.domain_name ?? '—'} className={s.domainBlock}>
                  <div className={s.domainHead}>
                    <IconTile
                      icon={SubIcon}
                      palette={isMath ? 'math' : 'rw'}
                      size="sm"
                    />
                    <span
                      className={isMath ? s.domainPillMath : s.domainPillRw}
                    >
                      {isMath ? 'Math' : 'RW'}
                    </span>
                    <span className={s.domainName}>{group.domain_name ?? 'Other'}</span>
                    <span className={s.domainCount}>
                      {group.skills.length} skill{group.skills.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className={s.skillGrid}>
                    {group.skills.map((sk) => (
                      <SkillTile key={sk.skill_code} skill={sk} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}

function SkillTile({ skill }) {
  const accPct = Math.round(skill.accuracy * 100);
  const tone = accuracyToneClass(accPct);
  const delta = skill.masteryDelta4w;
  return (
    <div
      className={`${s.skillTile} ${tone}`}
      title={`${skill.skill_name} · ${accPct}% on ${skill.attempts} attempts · ${skill.studentsTouched} student${skill.studentsTouched === 1 ? '' : 's'} touched${
        delta == null ? '' : ` · mastery ${delta > 0 ? '+' : ''}${delta} over 4 weeks`
      }`}
    >
      <div className={s.skillTileTop}>
        <div className={s.skillTileName}>{skill.skill_name}</div>
        {skill.studentsBelow60 > 0 && (
          <span className={s.belowPill} title={`${skill.studentsBelow60} students below 60%`}>
            {skill.studentsBelow60}
          </span>
        )}
      </div>
      <div className={s.skillTilePct}>{accPct}%</div>
      <div className={s.skillTileSub}>
        {skill.attempts} attempt{skill.attempts === 1 ? '' : 's'}
        {' · '}
        {skill.studentsTouched} student{skill.studentsTouched === 1 ? '' : 's'}
      </div>
      {/* 4-week mastery movement (§4.4) — flat and unknown both
          render as a quiet dash so tiles stay scannable. */}
      <div
        className={`${s.deltaChip} ${
          delta == null || delta === 0
            ? s.deltaFlat
            : delta > 0
              ? s.deltaUp
              : s.deltaDown
        }`}
      >
        {delta == null
          ? '— 4-wk'
          : delta === 0
            ? '± 0 4-wk'
            : `${delta > 0 ? '▲ +' : '▼ '}${delta} 4-wk`}
      </div>
    </div>
  );
}

function EmptyHint({ title, body }) {
  return (
    <div className={s.empty}>
      <div className={s.emptyTitle}>{title}</div>
      <div className={s.emptyBody}>{body}</div>
    </div>
  );
}

function accuracyToneClass(pct) {
  if (pct >= 80) return s.toneGood;
  if (pct >= 60) return s.toneOk;
  return s.toneBad;
}

// SAT domain codes are single letters; Math uses H/P/Q/S
// (Algebra, Advanced Math, Problem solving / Data analysis,
// Geometry & trig). Anything else falls into RW.
function isMathDomain(code) {
  return code === 'H' || code === 'P' || code === 'Q' || code === 'S';
}

// Pick a domain-specific glyph for the heatmap header. RW codes
// (INI / CAS / EOI / SEC) and Math single-letter codes both
// map; unknown codes fall back to the generic subject icon so
// the layout still reads as a heatmap row.
function subdomainIcon(code) {
  switch (code) {
    case 'H':   return AlgebraIcon;
    case 'P':   return AdvMathIcon;
    case 'Q':   return ProblemSolvingIcon;
    case 'S':   return GeometryIcon;
    case 'INI': return InformationIcon;
    case 'CAS': return CraftIcon;
    case 'EOI': return ExpressionIcon;
    case 'SEC': return StandardEnglishIcon;
    default:
      return isMathDomain(code) ? MathIcon : ReadingWritingIcon;
  }
}

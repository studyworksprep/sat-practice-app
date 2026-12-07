// Shapes the rows of get_student_skill_breakdown (migration
// 20261206170000) into what the Performance page draws: every SAT
// skill, domain and section with its answers split by difficulty, plus
// the same split for practice and for practice tests.
//
// Pure and unit-tested (stats-breakdown.test.mjs). The relative import
// carries its .ts extension because the tests run under plain
// `node --test`, like lib/plan/task-labels.ts.

import { SAT_TAXONOMY } from './sat-taxonomy.ts';

/** Fewer answers than this and a percentage is noise: the page shows
 *  the raw count instead, so thin evidence is visible as thin rather
 *  than hidden or dressed up as a score. */
export const MIN_SAMPLE = 5;

export type SatSection = 'math' | 'rw';

/** One row of get_student_skill_breakdown. Counts arrive as bigint,
 *  which PostgREST may serialize as a number or a string. */
export interface BreakdownRow {
  domain_code: string | null;
  domain_name: string | null;
  skill_code: string | null;
  skill_name: string | null;
  difficulty: number | null;
  from_test: boolean | null;
  attempts: number | string | null;
  correct: number | string | null;
}

export interface Tally {
  correct: number;
  total: number;
}

/** Answers overall and at each SAT difficulty (1 easy, 2 medium, 3 hard). */
export interface Split {
  all: Tally;
  easy: Tally;
  medium: Tally;
  hard: Tally;
}

export interface SkillLine extends Split {
  code: string | null;
  name: string;
  domainName: string;
  section: SatSection;
  /** One of the SAT's own skills, not an extra line for answers on
   *  questions the taxonomy doesn't place. */
  inTaxonomy: boolean;
}

export interface DomainLine extends Split {
  code: string | null;
  name: string;
  section: SatSection;
  skills: SkillLine[];
}

export interface SectionLine extends Split {
  section: SatSection;
  label: string;
  domains: DomainLine[];
}

export interface SatBreakdown {
  total: Split;
  /** Practice sets, assignments and review drills. */
  practice: Split;
  /** Practice tests. */
  tests: Split;
  /** Math, then Reading & Writing. */
  sections: SectionLine[];
  /** Counts over the SAT's own skills (taxonomy order, 29 of them). */
  skillCounts: { total: number; measured: number; thin: number; untried: number };
}

const SECTION_LABEL: Record<SatSection, string> = {
  math: 'Math',
  rw: 'Reading & Writing',
};

const RW_DOMAIN_CODES = new Set(
  SAT_TAXONOMY.filter((d) => d.subjectCode === 'rw').map((d) => d.code),
);

function emptySplit(): Split {
  return {
    all: { correct: 0, total: 0 },
    easy: { correct: 0, total: 0 },
    medium: { correct: 0, total: 0 },
    hard: { correct: 0, total: 0 },
  };
}

function add(split: Split, difficulty: number | null, correct: number, total: number): void {
  split.all.correct += correct;
  split.all.total += total;
  const bucket = difficulty === 1 ? split.easy : difficulty === 2 ? split.medium : difficulty === 3 ? split.hard : null;
  if (bucket) {
    bucket.correct += correct;
    bucket.total += total;
  }
}

function count(value: number | string | null): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Whole-number percentage, or null when nothing was answered. */
export function pct(t: Tally): number | null {
  return t.total > 0 ? Math.round((t.correct / t.total) * 100) : null;
}

/**
 * Every SAT skill appears, answered or not, in the taxonomy's order —
 * an untried skill is information too. Answers on questions outside
 * the taxonomy (a domain with no skill assigned, or a code the
 * taxonomy doesn't know) are kept: they count toward totals and show
 * as an extra line under the domain they belong to.
 */
export function buildSatBreakdown(rows: readonly BreakdownRow[]): SatBreakdown {
  const sections: Record<SatSection, SectionLine> = {
    math: { section: 'math', label: SECTION_LABEL.math, domains: [], ...emptySplit() },
    rw: { section: 'rw', label: SECTION_LABEL.rw, domains: [], ...emptySplit() },
  };
  const domains = new Map<string, DomainLine>();
  const skills = new Map<string, SkillLine>();
  const skillKey = (domainCode: string | null, skillCode: string | null) =>
    `${domainCode ?? ''}\u0000${skillCode ?? ''}`;

  for (const d of SAT_TAXONOMY) {
    const domain: DomainLine = {
      code: d.code, name: d.name, section: d.subjectCode, skills: [], ...emptySplit(),
    };
    domains.set(d.code, domain);
    sections[d.subjectCode].domains.push(domain);
    for (const sk of d.skills) {
      const line: SkillLine = {
        code: sk.code, name: sk.name, domainName: d.name, section: d.subjectCode,
        inTaxonomy: true, ...emptySplit(),
      };
      skills.set(skillKey(d.code, sk.code), line);
      domain.skills.push(line);
    }
  }
  const taxonomySkills = [...skills.values()];

  const total = emptySplit();
  const practice = emptySplit();
  const tests = emptySplit();

  for (const row of rows) {
    const answered = count(row.attempts);
    if (answered === 0) continue;
    const correct = Math.min(count(row.correct), answered);
    const difficulty = row.difficulty == null ? null : Number(row.difficulty);

    const domainId = row.domain_code ?? `name:${row.domain_name ?? ''}`;
    let domain = domains.get(domainId);
    if (!domain) {
      const section: SatSection = row.domain_code && RW_DOMAIN_CODES.has(row.domain_code) ? 'rw' : 'math';
      domain = {
        code: row.domain_code, name: row.domain_name ?? 'Other', section, skills: [], ...emptySplit(),
      };
      domains.set(domainId, domain);
      sections[section].domains.push(domain);
    }

    const key = skillKey(domainId, row.skill_code);
    let skill = skills.get(key);
    if (!skill) {
      skill = {
        code: row.skill_code,
        name: row.skill_name ?? 'No skill assigned',
        domainName: domain.name,
        section: domain.section,
        inTaxonomy: false,
        ...emptySplit(),
      };
      skills.set(key, skill);
      domain.skills.push(skill);
    }

    for (const split of [skill, domain, sections[domain.section], total, row.from_test ? tests : practice]) {
      add(split, difficulty, correct, answered);
    }
  }

  const skillCounts = { total: taxonomySkills.length, measured: 0, thin: 0, untried: 0 };
  for (const sk of taxonomySkills) {
    if (sk.all.total === 0) skillCounts.untried += 1;
    else if (sk.all.total < MIN_SAMPLE) skillCounts.thin += 1;
    else skillCounts.measured += 1;
  }

  return { total, practice, tests, sections: [sections.math, sections.rw], skillCounts };
}

/**
 * The skills with at least one answer as one flat list for the "lowest
 * accuracy first" order: skills with enough answers by accuracy (ties:
 * the larger sample first), then thin ones by how much there is to go
 * on. Thin skills never outrank measured ones — a 0 of 1 is not the
 * student's weakest skill. Untried skills have no accuracy to rank, so
 * they are left out; `skillCounts.untried` says how many there are.
 */
export function skillsByAccuracy(breakdown: SatBreakdown): SkillLine[] {
  const all = breakdown.sections.flatMap((sec) => sec.domains.flatMap((d) => d.skills));
  const measured = all
    .filter((sk) => sk.all.total >= MIN_SAMPLE)
    .sort((a, b) => a.all.correct / a.all.total - b.all.correct / b.all.total || b.all.total - a.all.total);
  const thin = all
    .filter((sk) => sk.all.total > 0 && sk.all.total < MIN_SAMPLE)
    .sort((a, b) => b.all.total - a.all.total);
  return [...measured, ...thin];
}

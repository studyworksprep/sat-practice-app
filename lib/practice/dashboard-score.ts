// The dashboard's score card: where the student stands against their
// target.
//
// Official scores outrank practice. With two or more official sittings
// the headline is the superscore (the best of each section across
// sittings), shown beside the best single sitting; with one sitting it
// is that sitting. Only a student with no official score sees a
// practice result as their score, and then it says so.
//
// PURE (no I/O), so the selection rules are unit tested in
// dashboard-score.test.mjs. A "full score" is a total: a practice test
// that ran only one section has none and is never shown here; it stays
// on Performance and in the test's own report.
//
// Self-reported official scores count here. They are the student's own
// results on their own page; only tutor-impact numbers leave them out
// (lib/practice/superscore.js).

export type ScoreTest = 'sat' | 'act';

/** A section score, by the name shown ("RW", "Math", "English"). */
export type ScoreSection = readonly [string, number | null | undefined];

export interface ScoreEntry {
  kind: 'practice' | 'official';
  /** ISO date or timestamp the score was earned. */
  at: string;
  total: number;
  /** "Practice Test 7", "Official SAT". */
  label: string;
  /** Section scores, in display order. */
  sections: readonly ScoreSection[];
  /** "RW 640 · Math 700". */
  parts: string | null;
  /** The score's report, when it has one. */
  href: string | null;
}

export interface Superscore {
  total: number;
  /** "RW 720 · Math 700". */
  parts: string | null;
  /** Each section's best, with the day it was earned. */
  best: Array<{ section: string; score: number; at: string }>;
  /** How many sittings the best sections came from. */
  sittings: number;
}

export interface OfficialStanding {
  /** Two or more sittings only: with one, the sitting is the score. */
  superscore: Superscore | null;
  /** The highest total from one test day. */
  bestSitting: ScoreEntry;
  sittings: number;
  /** Day of the most recent sitting. */
  latestAt: string;
}

export interface PracticeStanding {
  latest: ScoreEntry;
  /** Points gained (or lost) since the practice test before it. */
  change: number | null;
  /** Highest practice total, when it is not the latest one. */
  best: ScoreEntry | null;
}

export interface DashboardScore {
  test: ScoreTest;
  official: OfficialStanding | null;
  practice: PracticeStanding | null;
  /** The number measured against the target: superscore, else best
   *  official sitting, else latest practice test. */
  headline: number | null;
  target: number | null;
  /** Points still needed to reach the target; 0 once it is reached. */
  toGo: number | null;
}

/** Sections the ACT superscore averages: English, Math and Reading
 *  (Science is optional on the enhanced ACT and not part of it). */
const ACT_SUPERSCORE_SECTIONS = new Set(['English', 'Math', 'Reading']);

function isScore(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function newestFirst(a: ScoreEntry, b: ScoreEntry): number {
  return b.at.localeCompare(a.at);
}

/** SAT: best RW + best Math. ACT: rounded average (halves up) of the best
 *  English, Math and Reading. Null when a section never has a score. */
export function superscoreOf(test: ScoreTest, entries: readonly ScoreEntry[]): Superscore | null {
  if (entries.length === 0) return null;
  const order: string[] = [];
  const best = new Map<string, { section: string; score: number; at: string }>();
  for (const entry of entries) {
    for (const [section, score] of entry.sections) {
      if (test === 'act' && !ACT_SUPERSCORE_SECTIONS.has(section)) continue;
      if (!order.includes(section)) order.push(section);
      if (!isScore(score)) continue;
      const held = best.get(section);
      // Ties keep the later sitting, so a superscore that one test day
      // already holds reads as that day.
      if (!held || score > held.score || (score === held.score && entry.at > held.at)) {
        best.set(section, { section, score, at: entry.at.slice(0, 10) });
      }
    }
  }
  const parts = order.map((section) => best.get(section)).filter((p) => p != null);
  if (parts.length === 0 || parts.length < order.length) return null;
  const sum = parts.reduce((total, p) => total + p.score, 0);
  return {
    total: test === 'act' ? Math.round(sum / parts.length) : sum,
    parts: scoreParts(parts.map((p) => [p.section, p.score])),
    best: parts,
    sittings: new Set(parts.map((p) => p.at)).size,
  };
}

/** Keep a distinct single-test score visible even when all the superscore
 *  sections came from one day (e.g. a legacy ACT composite includes Science). */
export function showBestSingleTest({ superscore, bestSitting }: OfficialStanding): boolean {
  return superscore != null && (superscore.sittings > 1 || superscore.total !== bestSitting.total);
}

/** The official target basis follows the superscore when one is shown. */
export function officialScoreBasis(superscore: number | null | undefined, bestSingle: number | null | undefined): number | null {
  return superscore ?? bestSingle ?? null;
}

export function dashboardScore(
  test: ScoreTest,
  entries: readonly ScoreEntry[],
  target: number | null | undefined,
): DashboardScore {
  const scored = entries.filter((e) => isScore(e.total) && e.at);
  const officials = scored.filter((e) => e.kind === 'official').sort(newestFirst);
  const practices = scored.filter((e) => e.kind === 'practice').sort(newestFirst);

  let official: OfficialStanding | null = null;
  if (officials.length > 0) {
    // Highest total; a tie goes to the more recent sitting.
    const bestSitting = officials.reduce((best, e) => (e.total > best.total ? e : best));
    official = {
      superscore: officials.length > 1 ? superscoreOf(test, officials) : null,
      bestSitting,
      sittings: officials.length,
      latestAt: officials[0].at.slice(0, 10),
    };
  }

  let practice: PracticeStanding | null = null;
  if (practices.length > 0) {
    const [latest, previous] = practices;
    const best = practices.reduce((top, e) => (e.total > top.total ? e : top));
    practice = {
      latest,
      change: previous ? latest.total - previous.total : null,
      best: best.total > latest.total ? best : null,
    };
  }

  const headline = official
    ? officialScoreBasis(official.superscore?.total, official.bestSitting.total)
    : practice?.latest.total ?? null;
  const goal = typeof target === 'number' && Number.isFinite(target) && target > 0 ? target : null;
  return {
    test,
    official,
    practice,
    headline,
    target: goal,
    toGo: headline != null && goal != null ? Math.max(0, goal - headline) : null,
  };
}

/** "RW 640 · Math 700", skipping any section without a score. */
export function scoreParts(parts: readonly ScoreSection[]): string | null {
  const shown = parts.filter(([, value]) => isScore(value));
  return shown.length ? shown.map(([name, value]) => `${name} ${value}`).join(' · ') : null;
}

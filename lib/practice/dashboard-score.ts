// The dashboard's score card: where the student stands against their
// target, from the most recent full score they have.
//
// PURE (no I/O), so the selection rules are unit tested in
// dashboard-score.test.mjs. A "full score" is a total: a practice test
// that ran only one section has none and is never shown here; it stays
// on Performance and in the test's own report.

export type ScoreTest = 'sat' | 'act';

export interface ScoreEntry {
  kind: 'practice' | 'official';
  /** ISO date or timestamp the score was earned. */
  at: string;
  total: number;
  /** "Practice Test 7", "Official SAT". */
  label: string;
  /** "RW 640 · Math 700". */
  parts: string | null;
  /** The score's report, when it has one. */
  href: string | null;
}

export interface DashboardScore {
  test: ScoreTest;
  latest: ScoreEntry | null;
  /** Points gained (or lost) since the full score before it. */
  change: number | null;
  target: number | null;
  /** Points still needed to reach the target; 0 once it is reached. */
  toGo: number | null;
}

function byRecency(a: ScoreEntry, b: ScoreEntry): number {
  const day = b.at.slice(0, 10).localeCompare(a.at.slice(0, 10));
  if (day) return day;
  // Same day: the official sitting is the one that counts.
  if (a.kind !== b.kind) return a.kind === 'official' ? -1 : 1;
  return b.at.localeCompare(a.at);
}

export function dashboardScore(
  test: ScoreTest,
  entries: readonly ScoreEntry[],
  target: number | null | undefined,
): DashboardScore {
  const scored = entries.filter((e) => Number.isFinite(e.total) && e.at).sort(byRecency);
  const latest = scored[0] ?? null;
  const previous = scored[1] ?? null;
  const goal = typeof target === 'number' && Number.isFinite(target) && target > 0 ? target : null;
  return {
    test,
    latest,
    change: latest && previous ? latest.total - previous.total : null,
    target: goal,
    toGo: latest && goal != null ? Math.max(0, goal - latest.total) : null,
  };
}

/** "RW 640 · Math 700", skipping any section without a score. */
export function scoreParts(parts: ReadonlyArray<readonly [string, number | null | undefined]>): string | null {
  const shown = parts.filter(([, value]) => typeof value === 'number' && Number.isFinite(value));
  return shown.length ? shown.map(([name, value]) => `${name} ${value}`).join(' · ') : null;
}

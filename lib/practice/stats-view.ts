// Pure helpers for the Performance page's URL state
// (lib/practice/StudentStatsView.tsx): which tab is open, which date
// range the numbers cover, and how the skill table is ordered. All
// three are plain links (`?tab=`, `?range=`, `?sort=`), so every view
// is a server render with no client state.

export const STATS_TABS = [
  { id: 'overview',   label: 'Overview' },
  { id: 'skills',     label: 'All skills' },
  { id: 'trend',      label: 'Weekly trend' },
  { id: 'activity',   label: 'Daily activity' },
  { id: 'difficulty', label: 'By difficulty' },
] as const;

/** Student-only tab: their official test dates and scores. Shown only
 *  when the page hands StudentStatsView a panel for it. */
export const TESTS_TAB = { id: 'tests', label: 'Test dates & scores' } as const;

export type StatsTab = (typeof STATS_TABS)[number]['id'] | typeof TESTS_TAB.id;

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/** Unknown or missing → the overview. */
export function parseStatsTab(value: unknown): StatsTab {
  const v = first(value);
  if (v === TESTS_TAB.id) return TESTS_TAB.id;
  return STATS_TABS.some((t) => t.id === v) ? (v as StatsTab) : 'overview';
}

// ── Date range ────────────────────────────────────────────────────
//
// The page covers a student's whole record by default: a long history
// is the point of a statistics page, and the per-student queries stay
// fast at that size. The shorter ranges answer "how is it going
// lately".

export const STATS_RANGES = [
  { id: 'all', label: 'All time',     days: null },
  { id: '90',  label: 'Last 90 days', days: 90 },
  { id: '30',  label: 'Last 30 days', days: 30 },
] as const;

export type StatsRange = (typeof STATS_RANGES)[number]['id'];

/** Unknown or missing → all time. */
export function parseStatsRange(value: unknown): StatsRange {
  const v = first(value);
  return STATS_RANGES.some((r) => r.id === v) ? (v as StatsRange) : 'all';
}

/** Length of the range in days; null for all time. */
export function rangeDays(range: StatsRange): number | null {
  return STATS_RANGES.find((r) => r.id === range)?.days ?? null;
}

export function rangeLabel(range: StatsRange): string {
  return STATS_RANGES.find((r) => r.id === range)?.label ?? 'All time';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** ISO timestamp the range starts at; null for all time. */
export function rangeStartIso(range: StatsRange, nowMs: number): string | null {
  const days = rangeDays(range);
  return days == null ? null : new Date(nowMs - days * DAY_MS).toISOString();
}

/** The daily chart draws one bar per calendar day, so it never goes
 *  back further than this, whatever the range. */
export const ACTIVITY_MAX_DAYS = 90;

/** First calendar day (YYYY-MM-DD, UTC) the daily chart shows. */
export function activityStartDay(range: StatsRange, nowMs: number): string {
  const days = Math.min(rangeDays(range) ?? ACTIVITY_MAX_DAYS, ACTIVITY_MAX_DAYS);
  return new Date(nowMs - (days - 1) * DAY_MS).toISOString().slice(0, 10);
}

const TREND_MIN_WEEKS = 13;
const TREND_MAX_WEEKS = 104;

/** How many weekly buckets the trend chart draws. A fixed range maps to
 *  its own length; all time runs from the student's first answer, held
 *  between one quarter and two years so the chart stays readable. */
export function trendWeeks(
  range: StatsRange,
  firstDay: string | null,
  nowMs: number,
): number {
  const days = rangeDays(range);
  if (days != null) return Math.ceil(days / 7);
  if (!firstDay) return TREND_MIN_WEEKS;
  const firstMs = new Date(`${firstDay}T00:00:00Z`).getTime();
  if (Number.isNaN(firstMs)) return TREND_MIN_WEEKS;
  const weeks = Math.ceil((nowMs - firstMs) / (7 * DAY_MS));
  return Math.min(TREND_MAX_WEEKS, Math.max(TREND_MIN_WEEKS, weeks));
}

// ── Skill table order ─────────────────────────────────────────────

export const SKILL_SORTS = [
  { id: 'domain',   label: 'By domain' },
  { id: 'accuracy', label: 'Lowest accuracy first' },
] as const;

export type SkillSort = (typeof SKILL_SORTS)[number]['id'];

/** Unknown or missing → grouped by domain. */
export function parseSkillSort(value: unknown): SkillSort {
  const v = first(value);
  return SKILL_SORTS.some((o) => o.id === v) ? (v as SkillSort) : 'domain';
}

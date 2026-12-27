// The dashboard greeting's quiet facts: how long until the student's
// test, and their practice streak. Each is null when there is nothing
// worth saying (no date set, a date already past, no streak), so a new
// student sees only the greeting.

import { formatShortDate } from '../formatters.js';

const DAY_MS = 86_400_000;

/** "42 days to your test · Jan 24", from two yyyy-mm-dd days. */
export function countdownLabel(testDate: string | null, today: string): string | null {
  if (!testDate) return null;
  const days = Math.round((Date.parse(testDate) - Date.parse(today)) / DAY_MS);
  if (Number.isNaN(days) || days < 0) return null;
  if (days === 0) return 'Your test is today';
  if (days === 1) return 'Your test is tomorrow';
  return `${days} days to your test · ${formatShortDate(testDate)}`;
}

/** "5-day streak". */
export function streakLabel(currentStreak: number | null | undefined): string | null {
  return currentStreak && currentStreak > 0 ? `${currentStreak}-day streak` : null;
}

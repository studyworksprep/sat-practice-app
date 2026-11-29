import type { Json } from '@/lib/types/database';

// The session owns the live clock. The section plan's deadline is its original schedule.
export interface ActSessionCriteria {
  kind?: string;
  deadlineAt?: string | null;
  pausedAt?: string | null;
  clockVersion?: string | null;
  sectionsOnly?: string;
  [key: string]: Json | undefined;
}

export function actSessionClock(testType: unknown, criteria: unknown): ActSessionCriteria | null {
  if (testType !== 'act' || !criteria || typeof criteria !== 'object') return null;
  const clock = criteria as ActSessionCriteria;
  return clock.kind === 'practice_test' ? clock : null;
}

export function remainingActTime(clock: ActSessionCriteria, now: number): number | null {
  if (!clock.deadlineAt) return null;
  const stop = clock.pausedAt ? Date.parse(clock.pausedAt) : now;
  return Math.max(0, Date.parse(clock.deadlineAt) - stop);
}

export function matchesActRunner(clock: ActSessionCriteria, version: unknown): boolean {
  return !clock.pausedAt && (clock.clockVersion ?? '') === (version ?? '');
}

export function pauseActClock(clock: ActSessionCriteria, now: number): ActSessionCriteria | null {
  if (clock.pausedAt) return clock;
  if (remainingActTime(clock, now) === 0) return null;
  return { ...clock, pausedAt: new Date(now).toISOString() };
}

export function resumeActClock(clock: ActSessionCriteria, now: number): ActSessionCriteria {
  if (!clock.pausedAt) return clock;
  const remaining = remainingActTime(clock, now);
  return {
    ...clock,
    pausedAt: null,
    clockVersion: clock.pausedAt,
    deadlineAt: remaining === null ? null : new Date(now + remaining).toISOString(),
  };
}

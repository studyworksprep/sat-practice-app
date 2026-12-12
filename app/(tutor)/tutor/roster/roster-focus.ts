// Roster focus filters: which active students each focus tile counts.
// Plain module (no 'use client') so the Server Component page can
// validate ?focus= against FOCUS_KEYS. The tiles live in RosterFocus.tsx.

import { daysSince, daysUntil, IDLE_DAYS, TEST_SOON_DAYS } from '../../../../lib/tutor/dashboard-attention.ts';
import type { RosterStudent } from './RosterInteractive';

export type Focus = 'behind' | 'overdue' | 'idle' | 'testSoon' | 'needsSub';

export const FOCUS_KEYS: readonly Focus[] = ['behind', 'overdue', 'idle', 'testSoon', 'needsSub'];

export type RosterUnavailable = {
  plans: boolean; planDetails: boolean; assignments: boolean;
  activity: boolean; scores: boolean; access: boolean;
};

export function unavailableFocus(missing: RosterUnavailable): Focus[] {
  return FOCUS_KEYS.filter(key => {
    switch (key) {
      case 'behind':
      case 'testSoon': return missing.plans;
      case 'overdue': return missing.assignments;
      case 'idle': return missing.activity;
      case 'needsSub': return missing.access;
    }
  });
}

export function matchesFocus(st: RosterStudent, focus: Focus, nowMs: number): boolean {
  const sig = st.signals;
  switch (focus) {
    case 'behind': return sig?.planBehind === true;
    case 'overdue': return (sig?.overdueAssignments ?? 0) > 0;
    case 'idle': {
      if (!sig) return false;
      const d = daysSince(sig.lastActiveAt, nowMs);
      return d == null || d >= IDLE_DAYS;
    }
    case 'testSoon': {
      const d = daysUntil(sig?.testDate ?? null, nowMs);
      return d != null && d >= 0 && d <= TEST_SOON_DAYS;
    }
    case 'needsSub': return st.access?.tone === 'warn';
  }
}


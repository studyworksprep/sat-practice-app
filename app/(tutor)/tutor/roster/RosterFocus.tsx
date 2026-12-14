// Roster focus tiles — the tinted count tiles above the roster, each a
// toggle that narrows the Active list to the students it counts: behind
// on their plan, overdue work, a week without practice, a test in the
// next 30 days, and (only when any) students who need a subscription.
//
// The definitions match the dashboard's (lib/tutor/dashboard-attention),
// so its "Behind on their plan → Roster" button lands here with the
// same students showing (?focus=behind).

'use client';

import type { ComponentType } from 'react';
import { IDLE_DAYS, TEST_SOON_DAYS } from '@/lib/tutor/dashboard-attention';
import { ArrowIcon } from '@/lib/ui/ActionLink';
import { IconTile } from '@/lib/ui/IconTile';
import { CalendarIcon, ClipboardCheckIcon, ClockIcon, EnrolledIcon, GoalIcon } from '@/lib/ui/icons';
import type { RosterStudent } from './RosterInteractive';
import { FOCUS_KEYS, matchesFocus, type Focus } from './roster-focus';
import s from './Roster.module.css';

type Palette = 'violet' | 'danger' | 'amber' | 'cyan' | 'pink';

const FOCUS: Record<Focus, { label: string; short: string; icon: ComponentType<{ size?: number }>; palette: Palette }> = {
  behind:   { label: 'Behind on their plan', short: 'Behind on plan', icon: GoalIcon, palette: 'violet' },
  overdue:  { label: 'Overdue assignments', short: 'Overdue work', icon: ClipboardCheckIcon, palette: 'danger' },
  idle:     { label: `No practice in ${IDLE_DAYS}+ days`, short: `Idle ${IDLE_DAYS}+ days`, icon: ClockIcon, palette: 'amber' },
  testSoon: { label: `Test in the next ${TEST_SOON_DAYS} days`, short: 'Test soon', icon: CalendarIcon, palette: 'cyan' },
  needsSub: { label: 'Need a subscription', short: 'Need a subscription', icon: EnrolledIcon, palette: 'pink' },
};

export function focusLabel(focus: Focus): string {
  return FOCUS[focus].short;
}

export function FocusTiles({ students, focus, onFocus, nowMs, unavailable }: {
  /** Active students only. */
  students: RosterStudent[];
  unavailable: Focus[];
  focus: Focus | null;
  onFocus: (focus: Focus | null) => void;
  nowMs: number;
}) {
  const counts = Object.fromEntries(
    FOCUS_KEYS.map((key) => [key, students.filter((st) => matchesFocus(st, key, nowMs)).length]),
  ) as Record<Focus, number>;
  const keys = FOCUS_KEYS.filter((key) => key !== 'needsSub' || counts.needsSub > 0 || unavailable.includes(key));

  return (
    <section aria-label="Show only" className={s.focusTiles}>
      {keys.map((key) => {
        const { label, icon, palette } = FOCUS[key];
        const missing = unavailable.includes(key);
        const n = missing ? 0 : counts[key];
        const pressed = focus === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={pressed}
            disabled={missing || (n === 0 && !pressed)}
            onClick={() => onFocus(pressed ? null : key)}
            title={missing ? 'Unavailable' : pressed ? 'Show everyone again' : `Show only these students`}
            className={[s.focusTile, s[`tint_${palette}`], pressed ? s.focusTileOn : null].filter(Boolean).join(' ')}
          >
            <span className={s.focusHead}>
              <IconTile icon={icon} palette={palette} size="sm" />
              <span className={s.focusLabel}>{label}</span>
            </span>
            <span className={s.focusFoot}>
              {missing ? <span className={s.muted}>Unavailable</span> : <span className={s.focusValue}>{n}</span>}
              {(n > 0 || pressed) && (
                <span className={s.focusGo} aria-hidden="true">
                  {pressed ? <span className={s.focusClear}>×</span> : <ArrowIcon />}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </section>
  );
}

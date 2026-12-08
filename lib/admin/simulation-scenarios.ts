import type { Selection } from './simulation-catalog';

export const profiles = {
  recent: 'Recent performance',
  math: 'Strong math, weaker reading',
  verbal: 'Strong reading, weaker math',
  uneven: 'Inconsistent performance',
  pace: 'Runs low on time',
};
export type Profile = keyof typeof profiles;
export type Scenario = 'complete' | 'partial' | 'series' | 'overdue';
export type Plan = {
  mode: Scenario; profile: Profile; progress: number; count: number; weeks: number; gain: number;
};
export type Receipt = {
  id: string; date: string; label: string; mode: Scenario; copied: boolean;
  assignment: string | null; kind: Selection['kind'] | 'overdue'; run: string;
};

export function scenariosFor(c: Selection) {
  const modes: { value: Scenario; label: string }[] = [{ value: 'complete', label: 'Completed attempt' }];
  if (c.count !== 1) modes.push({ value: 'partial', label: c.sections.length ? 'Paused test' : 'Partially completed' });
  if (!c.assignment || c.kind === 'set') modes.push({ value: 'series', label: 'Progress over time' });
  if (c.assignment) modes.push({ value: 'overdue', label: 'Overdue copy' });
  return modes;
}

export function defaultTargets(c: Selection, profile: Profile) {
  return Object.fromEntries(c.sections.map(section => {
    const strong = (section === 'math') === (profile === 'math');
    const contrast = (profile === 'math' || profile === 'verbal') && section !== 'science';
    const value = c.bank === 'sat' ? (contrast ? strong ? 720 : 530 : 600)
      : (contrast ? strong ? 31 : 21 : 25);
    return [section, String(value)];
  }));
}

export function gainOptions(c: Selection) {
  if (c.kind === 'set') return [10, 20, 30, 40];
  return c.bank === 'sat' ? [50, 100, 150, 200] : [2, 4, 6, 8];
}

export function timeline(plan: Plan, end: Record<string, number>, c: Selection) {
  const step = c.kind !== 'set' && c.bank === 'sat' ? 10 : 1;
  const min = c.kind === 'set' ? 0 : c.bank === 'sat' ? 200 : 1;
  return Array.from({ length: plan.count }, (_, index) => {
    const fraction = plan.count > 1 ? (plan.count - 1 - index) / (plan.count - 1) : 0;
    const targets = Object.fromEntries(Object.entries(end).map(([key, value]) => {
      const change = Math.min(plan.gain, value - min);
      return [key, value - Math.round(change * fraction / step) * step];
    }));
    return { targets, daysAgo: Math.round(plan.weeks * 7 * fraction) };
  });
}

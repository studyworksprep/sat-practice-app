// URLs of the tutor's student page. Each tab is its own route under
// /tutor/students/[studentId]; Settings is a route too, reached from the
// header rather than the tab bar. No server-only imports: the client
// tab bar reads this as well.

export const PROFILE_TABS = [
  { id: 'overview', label: 'Overview', segment: '' },
  { id: 'assignments', label: 'Assignments', segment: 'assignments' },
  { id: 'tests', label: 'Tests & scores', segment: 'tests' },
  { id: 'practice', label: 'Practice', segment: 'practice' },
  { id: 'coverage', label: 'Coverage', segment: 'coverage' },
  { id: 'stats', label: 'Statistics', segment: 'stats' },
  { id: 'plan', label: 'Study plan', segment: 'plan' },
] as const;

export type ProfileSection = (typeof PROFILE_TABS)[number]['id'] | 'settings';

export function profileHref(studentId: string, section: ProfileSection = 'overview'): string {
  const base = `/tutor/students/${studentId}`;
  if (section === 'overview') return base;
  if (section === 'settings') return `${base}/settings`;
  return `${base}/${PROFILE_TABS.find((t) => t.id === section)!.segment}`;
}

/** The section a pathname is on, or null for a page outside the tabs
 *  (a practice-test report). */
export function sectionFromPath(studentId: string, pathname: string): ProfileSection | null {
  const base = `/tutor/students/${studentId}`;
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
  const rest = pathname.slice(base.length).split('/').filter(Boolean);
  if (rest.length === 0) return 'overview';
  if (rest.length > 1) return null;
  if (rest[0] === 'settings') return 'settings';
  return PROFILE_TABS.find((t) => t.segment === rest[0])?.id ?? null;
}

/** Old `?tab=` links (the tabs were query-string views of one page). */
export function legacyTabHref(studentId: string, tab: string | undefined, scale?: string): string | null {
  if (tab === 'assignments' || tab === 'practice' || tab === 'settings') return profileHref(studentId, tab);
  if (tab === 'tests') return `${profileHref(studentId, 'tests')}${scale === 'act' ? '?scale=act' : ''}`;
  return null;
}

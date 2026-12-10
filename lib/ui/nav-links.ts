// Shared navigation config for the route-group layouts — the single
// source of truth for both chromes:
//
//   - AppNav (legacy top bar): consumes the flat link lists
//     (STUDENT_LINKS, tutorLinksForRole) exactly as it always has.
//   - AppSidebar (Phase 6.1 shell, behind the `sidebar_shell` flag):
//     consumes the sectioned variants (studentSections,
//     tutorSectionsForRole), which group the same links under titled
//     clusters and add icons.
//
// The student tree and tutor tree each render their own chrome, but a
// few surfaces (the practice-test instruction page, runner, and
// results) are shared infra under the (student) route group. When a
// tutor takes a test there, the (student) layout needs to render
// TUTOR-style nav so the buttons link back into the tutor surfaces
// instead of /dashboard, /review, etc.
//
// Admin navigation: admins need access to *all three* roles' tools
// — admin platform tools (Operate), tutor/manager surfaces (Teach),
// and the student-side practice runner (Train) for dogfooding +
// content review. Rather than swap navs as the admin moves between
// route groups (which made "Dashboard" mean different things on
// different pages), the admin nav is one unified union exposed by
// `adminLinks()` / the 'admin' branch of the section builders. All
// three layouts render this same union for role === 'admin', so the
// nav is identical regardless of which subtree the page lives under.
//
// Icons are string keys, not component references — this module is
// imported by `node --test` (lib/ui/nav-links.test.mjs), which can
// strip TS types but cannot parse the JSX in lib/ui/icons.jsx.
// AppSidebar owns the key → component map.

export type NavIconName =
  | 'plan'
  | 'dashboard'
  | 'practice'
  | 'test'
  | 'inbox'
  | 'notes'
  | 'review'
  | 'learn'
  | 'help'
  | 'roster'
  | 'performance'
  | 'train'
  | 'teachers'
  | 'users'
  | 'questions'
  | 'lessons'
  | 'contribute';

export interface NavLink {
  href: string;
  label: string;
  /** Extra pathname prefixes that light this link up (the layouts are
   *  Server Components, so matchers must be serializable strings). */
  matchPrefix?: string | readonly string[];
  /** Nested route handled by a separate navigation link. */
  excludePrefix?: string;
  /** Sidebar icon key (resolved by AppSidebar). AppNav ignores it. */
  icon?: NavIconName;
}

export interface NavDivider {
  kind: 'divider';
}

export type NavItem = NavLink | NavDivider;

/** A titled cluster of links in the sidebar. `title: null` renders
 *  the links without a heading (used for standalone anchors like
 *  Dashboard and Help). */
export interface NavSection {
  title: string | null;
  links: readonly NavLink[];
}

// ── Individual links ─────────────────────────────────────────────
// Defined once and composed into both the flat lists (AppNav) and
// the sections (AppSidebar) so a route change edits one place.

// Today is the study plan's daily surface (§2.3) and the sidebar's
// anchor item. Sidebar-only, like Learn — the flag-off AppNav must stay
// byte-identical to the pre-sidebar chrome — and only offered when the
// student actually has an active plan (studentSections's hasPlan).
// The landing page and command center: the one thing to do next, the
// rest of the open work, the latest score, recent results.
const STUDENT_DASHBOARD: NavLink = {
  href: '/dashboard', label: 'Dashboard', icon: 'dashboard',
};
// The plan hub (design doc §6): the whole plan, progress, adjust.
const STUDENT_PLAN: NavLink = {
  href: '/plan', label: 'Study Plan', icon: 'plan',
};
// The full statistics (the dashboard's Progress box links here too).
const STUDENT_PERFORMANCE: NavLink = {
  href: '/performance', label: 'Performance', icon: 'performance',
};
// "Practice" owns self-guided sessions; matchPrefix picks up the
// session runner (/practice/s/...) + history too.
const STUDENT_PRACTICE: NavLink = {
  href: '/practice/start', label: 'Practice Questions', icon: 'practice',
  matchPrefix: ['/practice/start', '/practice/s', '/practice/history', '/practice/review'],
};
// "Practice tests" owns full-length simulations. The launch hub
// lives at the plural /practice/tests; the per-test instruction
// page and the runner/results live under the singular
// /practice/test — both need to keep this tab highlighted.
const STUDENT_TESTS: NavLink = {
  href: '/practice/tests', label: 'Practice Tests', icon: 'test',
  matchPrefix: ['/practice/tests', '/practice/test'],
};
const STUDENT_ASSIGNMENTS: NavLink = {
  href: '/assignments', label: 'Assignments', icon: 'inbox',
};
// Notes is the management hub for the three kinds of notes the
// student keeps: rich-text notes, error-log entries, flashcards.
// matchPrefix lights the tab on every /notes/* subroute (manage)
// plus the per-note detail page (/notes/[id]).
const STUDENT_NOTES: NavLink = {
  href: '/notes', label: 'Notes', icon: 'notes', matchPrefix: '/notes',
};
// Review is the study hub — Common Errors / Weak Queue drills,
// SAT countdown, and the three review-mode entry points back
// into the note kinds.
const STUDENT_REVIEW: NavLink = {
  href: '/review', label: 'Review', icon: 'review',
};
// Learn is the lesson library. Sidebar-only for now — it has never
// had a top-nav tab, and the flag-off AppNav must stay byte-identical
// to the pre-sidebar chrome.
const STUDENT_LEARN: NavLink = {
  href: '/learn', label: 'Lessons', icon: 'learn', matchPrefix: '/learn',
};
// Help is the new-student onboarding hub. Last so it doesn't
// displace the daily-driver tabs above, but always present so a
// stuck student is one click away from a guide.
const STUDENT_HELP: NavLink = {
  href: '/help', label: 'Help', icon: 'help', matchPrefix: '/help',
};

export const STUDENT_LINKS: readonly NavLink[] = [
  STUDENT_DASHBOARD,
  STUDENT_PRACTICE,
  STUDENT_TESTS,
  STUDENT_ASSIGNMENTS,
  STUDENT_NOTES,
  STUDENT_REVIEW,
  STUDENT_HELP,
];

const TUTOR_DASHBOARD: NavLink = {
  href: '/tutor/dashboard', label: 'Dashboard', icon: 'dashboard',
};
// Roster is the management surface for the tutor's student cohort —
// searchable / filterable / sortable list with quick-edit affordances
// on each row. Distinct from Dashboard, which is a "find a student"
// landing page; Roster is "manage them".
const TUTOR_ROSTER: NavLink = {
  href: '/tutor/roster', label: 'Roster', icon: 'roster',
  matchPrefix: ['/tutor/roster', '/tutor/students'],
};
const TUTOR_ASSIGNMENTS: NavLink = {
  href: '/tutor/assignments', label: 'Assignments', icon: 'inbox',
  matchPrefix: '/tutor/assignments',
};
const TUTOR_LESSONS: NavLink = {
  href: '/tutor/lessons', label: 'Lessons', icon: 'lessons',
  matchPrefix: '/tutor/lessons',
};
// Lesson packs — sidebar-only. The surface has existed at
// /tutor/lesson-packs since the rebuild but never had a top-nav tab
// (upgrade plan §6.1 calls it "currently orphaned off-nav").
const TUTOR_LESSON_PACKS: NavLink = {
  href: '/tutor/lesson-packs', label: 'Lesson packs', icon: 'lessons',
  matchPrefix: '/tutor/lesson-packs',
};
const TUTOR_PERFORMANCE: NavLink = {
  href: '/tutor/performance', label: 'Performance', icon: 'performance',
};
// The Train context is the teacher's own SAT practice and review —
// kept separate from the rosters they teach. The matchPrefix lights
// up for the practice and review routes under /tutor/training and the shared-infra
// /practice/test/* surfaces a tutor reaches via /tutor/training/tests
// → "Launch test".
export const TRAINING_ASSIGNMENTS_HREF = '/tutor/training/assignments';

const TUTOR_TRAIN: NavLink = {
  href: '/tutor/training', label: 'Train', icon: 'train',
  matchPrefix: ['/tutor/training', '/practice/test', '/flashcards'],
  excludePrefix: TRAINING_ASSIGNMENTS_HREF,
};
const TUTOR_TRAINING_ASSIGNMENTS: NavLink = {
  href: TRAINING_ASSIGNMENTS_HREF, label: 'Assigned to me', icon: 'plan',
};
const MANAGER_TEACHERS: NavLink = {
  href: '/tutor/teachers', label: 'Teachers', icon: 'teachers',
  matchPrefix: '/tutor/teachers',
};
// Technique tagging: managers help tag the question bank unit by unit
// (docs/foundations-and-question-patterns.md §8.5 step B). Lives in
// the tutor tree because the admin tree redirects managers.
const MANAGER_TAGGING: NavLink = {
  href: '/tutor/tagging', label: 'Tag questions', icon: 'questions',
  matchPrefix: '/tutor/tagging',
};

const BASE_TUTOR_LINKS: readonly NavLink[] = [
  TUTOR_DASHBOARD,
  TUTOR_ROSTER,
  TUTOR_LESSONS,
  TUTOR_ASSIGNMENTS,
  TUTOR_PERFORMANCE,
  TUTOR_TRAIN,
  TUTOR_TRAINING_ASSIGNMENTS,
];

// ── Admin navigation: three clusters ─────────────────────────────
// The top bar joins them with dividers; the sidebar renders them as
// titled sections.

const ADMIN_OVERVIEW: NavLink = {
  href: '/admin', label: 'Overview', icon: 'dashboard',
};
const ADMIN_USERS: NavLink = {
  href: '/admin/users', label: 'Users', icon: 'users',
  matchPrefix: '/admin/users',
};
// Questions tab also lights up for /admin/content (drafts, score
// curves, thresholds) and for /tutor/review/<id> in case a stray
// cross-tree link bounces the admin into the tutor question detail
// page — the tab still reads as "you are in Questions".
const ADMIN_QUESTIONS: NavLink = {
  href: '/admin/questions', label: 'Questions', icon: 'questions',
  matchPrefix: ['/admin/questions', '/admin/content', '/admin/concept-tags', '/tutor/review'],
};
// The curriculum editor: each unit's syllabus (lessons in teaching
// order with their practice sets), built in-app by a non-technical
// admin (docs/foundations-and-question-patterns.md §7.4).
const ADMIN_CURRICULUM: NavLink = {
  href: '/admin/curriculum', label: 'Curriculum', icon: 'plan',
  matchPrefix: '/admin/curriculum',
};
// The technique catalog: how questions are solved (graphing, regression,
// Good Cop Bad Cop…), cutting across skills; lessons teach techniques
// and practice sets narrow to them (docs/foundations-and-question-
// patterns.md §8).
const ADMIN_TECHNIQUES: NavLink = {
  href: '/admin/techniques', label: 'Techniques', icon: 'lessons',
  // The tagging screens are technique work too, so the tab stays lit
  // while an admin tags.
  matchPrefix: ['/admin/techniques', '/tutor/tagging'],
};
const ADMIN_LESSONS: NavLink = {
  href: '/admin/lessons', label: 'Lessons', icon: 'lessons',
  matchPrefix: '/admin/lessons',
};
const ADMIN_READING_COACH: NavLink = {
  href: '/admin/reading-coach', label: 'Reading Coach', icon: 'learn',
  matchPrefix: '/admin/reading-coach',
};
const ADMIN_PERFORMANCE: NavLink = {
  href: '/admin/performance', label: 'Performance', icon: 'performance',
  matchPrefix: '/admin/performance',
};

// The admin's window onto contributed submissions: the review queue,
// plus the older batch-upload tool it sits next to.
const ADMIN_SUBMISSIONS: NavLink = {
  href: '/admin/bluebook-submissions', label: 'Submissions', icon: 'contribute',
  matchPrefix: ['/admin/bluebook-submissions', '/admin/bluebook-batch'],
};

const OPERATE_LINKS: readonly NavLink[] = [
  ADMIN_OVERVIEW,
  ADMIN_USERS,
  ADMIN_QUESTIONS,
  ADMIN_CURRICULUM,
  ADMIN_TECHNIQUES,
  ADMIN_LESSONS,
  ADMIN_READING_COACH,
  ADMIN_PERFORMANCE,
  ADMIN_SUBMISSIONS,
];

// Teach cluster: the tutor/manager surfaces an admin needs day-to-
// day. /tutor/dashboard and /tutor/performance are intentionally
// omitted — the admin already has /admin (Overview) and
// /admin/performance (cohort-wide) for those purposes — but both
// remain reachable via direct URL or by drilling into a teacher
// from /tutor/teachers/[id].
const TEACH_LINKS_FOR_ADMIN: readonly NavLink[] = [
  TUTOR_ROSTER,
  TUTOR_ASSIGNMENTS,
  { ...MANAGER_TEACHERS, icon: 'teachers' },
];

const TRAIN_LINKS: readonly NavLink[] = [TUTOR_TRAIN, TUTOR_TRAINING_ASSIGNMENTS];

/** Admin top-bar union. Dividers are { kind: 'divider' } sentinels —
 *  AppNav renders them as a thin vertical hairline between clusters
 *  and skips matchPrefix logic on them. */
export function adminLinks(): NavItem[] {
  return [
    ...OPERATE_LINKS,
    { kind: 'divider' },
    ...TEACH_LINKS_FOR_ADMIN,
    { kind: 'divider' },
    ...TRAIN_LINKS,
  ];
}

// Bluebook contributions. Staff reach it from their own nav; outside
// contributors have a nav made of this and nothing else, because
// everything else in the app would redirect or 403 for them and a nav
// full of dead ends is worse than a short one.
const CONTRIBUTE: NavLink = {
  href: '/contribute', label: 'Contribute', icon: 'contribute',
  matchPrefix: '/contribute',
};

/** Nav for the `contributor` role — an outside account with no roster
 *  and no subscription, whose whole reason to be here is /contribute. */
export function contributorLinks(): NavItem[] {
  return [CONTRIBUTE, STUDENT_HELP];
}

export function contributorSections(): NavSection[] {
  return [{ title: null, links: [CONTRIBUTE, STUDENT_HELP] }];
}

/** Top-bar links for the tutor tree (AppNav). Admins get the unified
 *  admin nav (Operate · Teach · Train) on every tree — keeps
 *  "Dashboard" pointing at /admin instead of silently rebinding to
 *  /tutor/dashboard when an admin drills into a tutor surface. */
/** Options for the tutor navs. `studyworks: false` marks an outside
 *  (paying, non-exempt) teacher: Contribute is a Studyworks-internal
 *  tool, so it drops out of their nav (migration 20261114160750 closes
 *  it in the database too). Managers and admins are always staff. */
export interface TutorNavOptions {
  studyworks?: boolean;
}

function showsContribute(role: string, { studyworks = true }: TutorNavOptions): boolean {
  return role !== 'teacher' || studyworks;
}

export function tutorLinksForRole(role: string, opts: TutorNavOptions = {}): NavItem[] {
  if (role === 'admin') return adminLinks();
  if (role === 'manager') {
    return [...BASE_TUTOR_LINKS, MANAGER_TEACHERS, MANAGER_TAGGING, CONTRIBUTE];
  }
  return showsContribute(role, opts) ? [...BASE_TUTOR_LINKS, CONTRIBUTE] : [...BASE_TUTOR_LINKS];
}

// ── Sidebar sections (Phase 6.1) ─────────────────────────────────
// Same links, grouped. Section titles follow the upgrade plan §6.1
// structure, mapped onto the surfaces that exist today ("Today" joins
// the top of the student list when Phase 2.3 ships it).

/** Student sidebar. `hasTutor: false` drops the Assignments link —
 *  self-studying students never see assignments (mirrors the AppNav
 *  behavior in app/(student)/layout.js). `hasPlan: true` puts Today at
 *  the top as the anchor item (§2.3); without an active plan the link
 *  would open an empty surface, so it stays hidden. */
export function studentSections(
  { hasTutor = true, hasPlan = false }: { hasTutor?: boolean; hasPlan?: boolean } = {},
): NavSection[] {
  const practice = hasTutor
    ? [STUDENT_PRACTICE, STUDENT_TESTS, STUDENT_ASSIGNMENTS]
    : [STUDENT_PRACTICE, STUDENT_TESTS];
  // Plan joins the anchor only with an active plan — without one the
  // link would open an empty hub; the dashboard's Tasks box carries
  // the setup callout instead.
  const anchor = hasPlan
    ? [STUDENT_DASHBOARD, STUDENT_PLAN, STUDENT_PERFORMANCE]
    : [STUDENT_DASHBOARD, STUDENT_PERFORMANCE];
  return [
    { title: null, links: anchor },
    { title: 'Practice', links: practice },
    { title: 'Study', links: [STUDENT_REVIEW, STUDENT_NOTES, STUDENT_LEARN] },
    { title: null, links: [STUDENT_HELP] },
  ];
}

// ── Phone tab bar (student shell, <768px) ────────────────────────
// Four destinations plus a "More" button that opens the full drawer.
// Labels are short so five fit across a 320px phone. Practice spans
// both question sets and full tests, so the tab stays lit on either.

const TAB_HOME: NavLink = { ...STUDENT_DASHBOARD, label: 'Home' };
const TAB_PLAN: NavLink = { ...STUDENT_PLAN, label: 'Plan' };
const TAB_PERFORMANCE: NavLink = { ...STUDENT_PERFORMANCE, label: 'Progress' };
const TAB_PRACTICE: NavLink = {
  ...STUDENT_PRACTICE,
  label: 'Practice',
  matchPrefix: [
    ...(STUDENT_PRACTICE.matchPrefix as readonly string[]),
    ...(STUDENT_TESTS.matchPrefix as readonly string[]),
  ],
};
const TAB_REVIEW: NavLink = { ...STUDENT_REVIEW };

/** Student phone tabs. With an active plan the plan hub takes the
 *  second slot; without one, Performance does (Plan would be empty). */
export function studentTabs({ hasPlan = false }: { hasPlan?: boolean } = {}): NavLink[] {
  return hasPlan
    ? [TAB_HOME, TAB_PLAN, TAB_PRACTICE, TAB_REVIEW]
    : [TAB_HOME, TAB_PRACTICE, TAB_PERFORMANCE, TAB_REVIEW];
}

/** Which tab a pathname lights: the first matching tab, or null —
 *  null means "More", whose drawer holds every other surface. */
export function activeTabHref(pathname: string, tabs: readonly NavLink[]): string | null {
  return tabs.find((t) => isActive(pathname, t))?.href ?? null;
}

const TEACHER_SECTIONS: readonly NavSection[] = [
  { title: 'Teach', links: [TUTOR_DASHBOARD, TUTOR_ROSTER, TUTOR_LESSONS] },
  { title: 'Assign', links: [TUTOR_ASSIGNMENTS, TUTOR_LESSON_PACKS] },
  { title: 'Analyze', links: [TUTOR_PERFORMANCE] },
  { title: 'Train', links: TRAIN_LINKS },
  { title: 'Contribute', links: [CONTRIBUTE] },
];

const ADMIN_SECTIONS: readonly NavSection[] = [
  { title: 'Operate', links: OPERATE_LINKS },
  { title: 'Teach', links: TEACH_LINKS_FOR_ADMIN },
  { title: 'Train', links: TRAIN_LINKS },
];

/** Sidebar sections for the tutor/admin trees. Mirrors
 *  tutorLinksForRole's role semantics. */
export function tutorSectionsForRole(role: string, opts: TutorNavOptions = {}): NavSection[] {
  if (role === 'admin') return [...ADMIN_SECTIONS];
  // Team leads the manager sidebar: checking on the teachers is the
  // manager's first job, their own teaching second.
  if (role === 'manager') {
    return [{ title: 'Team', links: [MANAGER_TEACHERS, MANAGER_TAGGING] }, ...TEACHER_SECTIONS];
  }
  if (!showsContribute(role, opts)) {
    return TEACHER_SECTIONS.filter((section) => !section.links.includes(CONTRIBUTE));
  }
  return [...TEACHER_SECTIONS];
}

// ── Active-link matching ─────────────────────────────────────────
// Unless the route is excluded, a link is active for an exact match, when the
// pathname starts with `${href}/` (so a nested route like
// /practice/s/abc/0 highlights its parent), or when the link supplies
// a matchPrefix that the pathname starts with. Shared by AppNav and
// AppSidebar so the two chromes can never disagree about which tab a
// URL belongs to.

export function isActive(pathname: string, link: NavLink): boolean {
  const excluded = link.excludePrefix;
  if (excluded && (pathname === excluded || pathname.startsWith(`${excluded}/`))) return false;

  const prefixes = Array.isArray(link.matchPrefix)
    ? link.matchPrefix
    : link.matchPrefix
      ? [link.matchPrefix]
      : [];
  for (const prefix of prefixes) {
    if (!prefix) continue;
    if (pathname === prefix) return true;
    if (pathname.startsWith(`${prefix}/`)) return true;
  }
  if (pathname === link.href) return true;
  if (pathname.startsWith(`${link.href}/`)) return true;
  return false;
}

// ── Focus-mode shell suppression (Phase 6.1) ─────────────────────
// The live runner surfaces suppress the sidebar entirely so the
// question canvas keeps its full width (upgrade plan §6.1 "runner and
// presenter routes suppress the shell"). Deliberately narrow: the
// attempt lobby, instruction, and results pages keep the shell — only
// the timed/positioned question surfaces go bare. The legacy top-nav
// chrome never suppresses (it never did).

const SHELL_SUPPRESSED_PATTERNS: readonly RegExp[] = [
  /^\/welcome$/,                            // onboarding intake: one thing at a time, no nav
  /^\/practice\/s\//,                       // student session runner
  /^\/tutor\/training\/practice\/s\//,      // tutor training runner
  /^\/practice\/test\/attempt\/[^/]+\/m\//, // test module runner + module review
  /^\/learn\/(?!getting-started$)[^/]+$/,  // student lesson runner (not its report)
  /^\/tutor\/lessons\/[^/]+\/preview$/,   // tutor lesson preview (student view / review)
];

export function isShellSuppressedPath(pathname: string): boolean {
  return SHELL_SUPPRESSED_PATTERNS.some((re) => re.test(pathname));
}

// Nav-config integrity + matcher tests. nav-links.ts deliberately
// stays JSX-free (icons are string keys) precisely so this file can
// import it under `node --test`.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STUDENT_LINKS,
  adminLinks,
  isActive,
  activeTabHref,
  isShellSuppressedPath,
  studentSections,
  studentTabs,
  tutorLinksForRole,
  tutorSectionsForRole,
} from './nav-links.ts';

// ── isActive ─────────────────────────────────────────────────────

test('isActive: exact href and nested-path matches', () => {
  const link = { href: '/tutor/assignments', label: 'Assignments' };
  assert.equal(isActive('/tutor/assignments', link), true);
  assert.equal(isActive('/tutor/assignments/abc/report', link), true);
  assert.equal(isActive('/tutor/assignment', link), false); // no partial-segment match
  assert.equal(isActive('/tutor', link), false);
});

test('isActive: matchPrefix string and array forms', () => {
  const single = { href: '/notes', label: 'Notes', matchPrefix: '/notes' };
  assert.equal(isActive('/notes/123', single), true);

  const multi = {
    href: '/practice/tests',
    label: 'Practice tests',
    matchPrefix: ['/practice/tests', '/practice/test'],
  };
  assert.equal(isActive('/practice/test/attempt/xyz', multi), true);
  assert.equal(isActive('/practice/testing', multi), false); // prefix is segment-bounded
});

test('isActive: the session runner lights up the Practice tab', () => {
  const practice = STUDENT_LINKS.find((l) => l.label === 'Practice Questions');
  assert.ok(practice);
  assert.equal(isActive('/practice/s/abc123/4', practice), true);
});

// ── link-list / section parity ───────────────────────────────────

test('ACT section reviews highlight Practice Tests, not Practice Questions, and retain the shell', () => {
  const path = '/practice/test/act/attempt/example/review/english';
  assert.equal(isActive(path, STUDENT_LINKS.find((link) => link.label === 'Practice Tests')), true);
  assert.equal(isActive(path, STUDENT_LINKS.find((link) => link.label === 'Practice Questions')), false);
  assert.equal(isShellSuppressedPath(path), false);
});

function flatLinks(sections) {
  return sections.flatMap((s) => s.links);
}

function hrefs(links) {
  return links.filter((l) => !('kind' in l)).map((l) => l.href);
}

test('student sections cover every top-nav link (plus sidebar-only Learn)', () => {
  const sectionHrefs = new Set(hrefs(flatLinks(studentSections())));
  for (const href of hrefs([...STUDENT_LINKS])) {
    assert.ok(sectionHrefs.has(href), `missing ${href} from student sections`);
  }
  assert.ok(sectionHrefs.has('/learn'), 'sidebar adds the Learn library');
});

test('studentSections({hasTutor:false}) drops Assignments and nothing else', () => {
  const withTutor = hrefs(flatLinks(studentSections({ hasTutor: true })));
  const without = hrefs(flatLinks(studentSections({ hasTutor: false })));
  assert.deepEqual(
    withTutor.filter((h) => h !== '/assignments'),
    without,
  );
});

test('Dashboard anchors the student sidebar; Plan joins it only with an active plan', () => {
  const withoutPlan = hrefs(flatLinks(studentSections()));
  assert.equal(withoutPlan[0], '/dashboard', 'Dashboard is the first link');
  assert.ok(!withoutPlan.includes('/plan'), 'no Plan link without a plan');
  assert.ok(!withoutPlan.includes('/today'), 'Today is no longer a page');
  assert.ok(withoutPlan.includes('/performance'), 'Performance is always on-nav');

  const withPlan = hrefs(flatLinks(studentSections({ hasPlan: true })));
  assert.equal(withPlan[0], '/dashboard', 'Dashboard stays first with a plan');
  assert.equal(withPlan[1], '/plan', 'the plan hub sits right after Dashboard');
  assert.equal(withPlan[2], '/performance', 'Performance closes the anchor group');
  assert.deepEqual(withPlan.filter((h) => h !== '/plan'), withoutPlan);
});

test('training assignments have their own link and active state', () => {
  const sections = tutorSectionsForRole('teacher');
  const training = sections.find((section) => section.title === 'Train').links;
  const [overview, assignments] = training;
  assert.equal(assignments.label, 'Assigned to me');
  assert.equal(assignments.href, '/tutor/training/assignments');
  assert.equal(isActive('/tutor/training/assignments', assignments), true);
  assert.equal(isActive('/tutor/training/assignments/abc', assignments), true);
  assert.equal(isActive('/tutor/training/assignments/abc', overview), false);
  assert.equal(isActive('/tutor/training/practice', overview), true);
});

test('tutor sections cover every tutor top-nav link, lesson library, and lesson packs', () => {
  for (const role of ['teacher', 'manager']) {
    const sectionHrefs = new Set(hrefs(flatLinks(tutorSectionsForRole(role))));
    for (const href of hrefs(tutorLinksForRole(role))) {
      assert.ok(sectionHrefs.has(href), `${role}: missing ${href}`);
    }
    assert.ok(sectionHrefs.has('/tutor/lesson-packs'), `${role}: lesson packs on-nav`);
    assert.ok(sectionHrefs.has('/tutor/lessons'), `${role}: lesson library on-nav`);
  }
});

test('manager gets the Team section; teacher does not', () => {
  const managerHrefs = hrefs(flatLinks(tutorSectionsForRole('manager')));
  const teacherHrefs = hrefs(flatLinks(tutorSectionsForRole('teacher')));
  assert.ok(managerHrefs.includes('/tutor/teachers'));
  assert.ok(!teacherHrefs.includes('/tutor/teachers'));
});

test('Team leads the manager sidebar', () => {
  const sections = tutorSectionsForRole('manager');
  assert.equal(sections[0].title, 'Team');
  assert.equal(sections[0].links[0].href, '/tutor/teachers');
  assert.equal(sections[1].title, 'Teach', 'their own teaching follows');
});

test('admin sections mirror the admin top-nav union', () => {
  const sectionHrefs = hrefs(flatLinks(tutorSectionsForRole('admin')));
  const barHrefs = hrefs(adminLinks());
  assert.deepEqual(sectionHrefs, barHrefs);
});

test('no duplicate hrefs within any role\'s sections', () => {
  for (const [label, sections] of [
    ['student', studentSections()],
    ['teacher', tutorSectionsForRole('teacher')],
    ['manager', tutorSectionsForRole('manager')],
    ['admin', tutorSectionsForRole('admin')],
  ]) {
    const all = hrefs(flatLinks(sections));
    assert.equal(new Set(all).size, all.length, `${label} has duplicate hrefs`);
  }
});

test('every section link carries an icon key', () => {
  for (const sections of [
    studentSections(),
    tutorSectionsForRole('teacher'),
    tutorSectionsForRole('manager'),
    tutorSectionsForRole('admin'),
  ]) {
    for (const link of flatLinks(sections)) {
      assert.ok(link.icon, `${link.href} is missing an icon key`);
    }
  }
});

// ── shell suppression ────────────────────────────────────────────

test('live runner surfaces suppress the shell', () => {
  assert.equal(isShellSuppressedPath('/welcome'), true, 'the intake renders bare');
  assert.equal(isShellSuppressedPath('/practice/s/abc/1'), true);
  assert.equal(isShellSuppressedPath('/tutor/training/practice/s/abc/2'), true);
  assert.equal(
    isShellSuppressedPath('/practice/test/attempt/att1/m/mod1/3'), true,
  );
  assert.equal(
    isShellSuppressedPath('/practice/test/attempt/att1/m/mod1/review'), true,
  );
  assert.equal(isShellSuppressedPath('/learn/lesson-1'), true, 'the lesson runner renders bare');
  assert.equal(isShellSuppressedPath('/tutor/lessons/lesson-1/preview'), true);
});

test('lobby, instruction, and results surfaces keep the shell', () => {
  assert.equal(isShellSuppressedPath('/learn'), false);
  assert.equal(isShellSuppressedPath('/learn/lesson-1/report'), false);
  assert.equal(isShellSuppressedPath('/learn/getting-started'), false);
  assert.equal(isShellSuppressedPath('/tutor/lessons'), false);
  assert.equal(isShellSuppressedPath('/tutor/lessons/drafts/rev-1'), false);
  assert.equal(isShellSuppressedPath('/practice/start'), false);
  assert.equal(isShellSuppressedPath('/practice/tests'), false);
  assert.equal(isShellSuppressedPath('/practice/test/tid'), false);
  assert.equal(isShellSuppressedPath('/practice/test/attempt/att1'), false);
  assert.equal(isShellSuppressedPath('/practice/test/attempt/att1/results'), false);
  assert.equal(isShellSuppressedPath('/tutor/dashboard'), false);
  assert.equal(isShellSuppressedPath('/dashboard'), false);
});

// ── phone tab bar ────────────────────────────────────────────────

test('phone tabs: Plan takes slot two only with an active plan', () => {
  assert.deepEqual(studentTabs({ hasPlan: true }).map((t) => t.label), ['Home', 'Plan', 'Practice', 'Review']);
  assert.deepEqual(studentTabs().map((t) => t.label), ['Home', 'Practice', 'Progress', 'Review']);
});

test('phone tabs: Practice covers sets and tests; unmatched paths fall to More', () => {
  const tabs = studentTabs({ hasPlan: true });
  assert.equal(activeTabHref('/practice/s/abc/2', tabs), '/practice/start');
  assert.equal(activeTabHref('/practice/tests', tabs), '/practice/start');
  assert.equal(activeTabHref('/practice/test/attempt/x/results', tabs), '/practice/start');
  assert.equal(activeTabHref('/practice/history', tabs), '/practice/start');
  assert.equal(activeTabHref('/dashboard', tabs), '/dashboard');
  assert.equal(activeTabHref('/notes', tabs), null);
  assert.equal(activeTabHref('/performance', tabs), null, 'Performance lives under More when Plan has the slot');
});

test('every phone tab points at a link the student sidebar also carries', () => {
  for (const hasPlan of [true, false]) {
    const sidebar = new Set(hrefs(flatLinks(studentSections({ hasPlan }))));
    for (const tab of studentTabs({ hasPlan })) assert.ok(sidebar.has(tab.href), tab.href);
  }
});

// Outside (non-Studyworks) teachers don't get Contribute — a
// Studyworks-internal tool (migration 20261114160750).
test('an outside teacher has no Contribute link; a Studyworks teacher does', () => {
  const outside = { studyworks: false };
  assert.ok(!hrefs(tutorLinksForRole('teacher', outside)).includes('/contribute'));
  assert.ok(!hrefs(flatLinks(tutorSectionsForRole('teacher', outside))).includes('/contribute'));
  assert.ok(!tutorSectionsForRole('teacher', outside).some((s) => s.title === 'Contribute'));

  assert.ok(hrefs(tutorLinksForRole('teacher', { studyworks: true })).includes('/contribute'));
  assert.ok(hrefs(flatLinks(tutorSectionsForRole('teacher'))).includes('/contribute'), 'default keeps it');
  // Managers are staff whatever the flag says.
  assert.ok(hrefs(tutorLinksForRole('manager', outside)).includes('/contribute'));
});

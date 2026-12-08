import test from 'node:test';
import assert from 'node:assert/strict';
import { PROFILE_TABS, legacyTabHref, profileHref, sectionFromPath } from './student-page-paths.ts';

const ID = '33333333-3333-3333-3333-333333333333';
const BASE = `/tutor/students/${ID}`;

test('every tab has its own URL under the student, and the overview is the bare one', () => {
  assert.equal(profileHref(ID), BASE);
  assert.equal(profileHref(ID, 'overview'), BASE);
  assert.equal(profileHref(ID, 'tests'), `${BASE}/tests`);
  assert.equal(profileHref(ID, 'stats'), `${BASE}/stats`);
  assert.equal(profileHref(ID, 'plan'), `${BASE}/plan`);
  assert.equal(profileHref(ID, 'settings'), `${BASE}/settings`);
  const hrefs = PROFILE_TABS.map((t) => profileHref(ID, t.id));
  assert.equal(new Set(hrefs).size, PROFILE_TABS.length);
});

test('the open section is read back from the pathname', () => {
  for (const t of PROFILE_TABS) assert.equal(sectionFromPath(ID, profileHref(ID, t.id)), t.id);
  assert.equal(sectionFromPath(ID, `${BASE}/settings`), 'settings');
  // A practice-test report sits under the student but outside the tabs.
  assert.equal(sectionFromPath(ID, `${BASE}/tests/abc/results`), null);
  assert.equal(sectionFromPath(ID, `${BASE}/unknown`), null);
  // Another student, or a prefix that only looks like this one.
  assert.equal(sectionFromPath(ID, '/tutor/students/other/tests'), null);
  assert.equal(sectionFromPath(ID, `${BASE}0/tests`), null);
  assert.equal(sectionFromPath(ID, '/tutor/roster'), null);
});

test('old ?tab= links map to the tab routes; anything else stays on the overview', () => {
  assert.equal(legacyTabHref(ID, 'assignments'), `${BASE}/assignments`);
  assert.equal(legacyTabHref(ID, 'practice'), `${BASE}/practice`);
  assert.equal(legacyTabHref(ID, 'settings'), `${BASE}/settings`);
  assert.equal(legacyTabHref(ID, 'tests'), `${BASE}/tests`);
  assert.equal(legacyTabHref(ID, 'tests', 'act'), `${BASE}/tests?scale=act`);
  assert.equal(legacyTabHref(ID, 'tests', 'sat'), `${BASE}/tests`);
  assert.equal(legacyTabHref(ID, 'overview'), null);
  assert.equal(legacyTabHref(ID, undefined), null);
  // Statistics has its own ?tab= views; none of them is a student tab.
  assert.equal(legacyTabHref(ID, 'skills'), null);
});

// The tutor's student page: every tab is its own route under one shared
// header and tab bar (app/(tutor)/tutor/students/[studentId]/(profile)).
// Read-only against the dev seed: teacher → student1 (on the roster),
// student2 (not).

import { test, expect } from '@playwright/test';
import { USERS } from './helpers/fixtures';

const BASE = `/tutor/students/${USERS.student1.id}`;
const NAV_TIMEOUT = 20_000;

// Tab label → its URL and something only that tab shows.
const TABS: Array<{ label: string; path: string; fingerprint: RegExp }> = [
  { label: 'Assignments', path: `${BASE}/assignments`, fingerprint: /^(Ready to review · \d+|Assignments)$/ },
  { label: 'Tests & scores', path: `${BASE}/tests`, fingerprint: /^Recent practice tests$/ },
  { label: 'Practice', path: `${BASE}/practice`, fingerprint: /^Recent practice sessions$/ },
  { label: 'Coverage', path: `${BASE}/coverage`, fingerprint: /^(Coverage & trend|ACT · last 90 days)$/ },
  { label: 'Study plan', path: `${BASE}/plan`, fingerprint: /^(Build or regenerate a draft|Create a plan)$/ },
  { label: 'Overview', path: BASE, fingerprint: /^Not yet reviewed$/ },
];

test('each tab is a route, and the header stays put between them', async ({ page }) => {
  // Seven first-visit route compiles in dev can exceed the 30s default.
  test.setTimeout(120_000);
  await page.goto(BASE);
  const tabs = page.getByRole('navigation', { name: 'Student sections' });
  const name = await page.getByRole('heading', { level: 1 }).textContent();
  expect(name).toBeTruthy();

  for (const tab of TABS) {
    await tabs.getByRole('link', { name: tab.label, exact: true }).click();
    // The dev server compiles each tab's route on its first visit, which
    // can take longer than the default 5s before the URL commits.
    await expect(page).toHaveURL(new RegExp(`${tab.path}$`), { timeout: NAV_TIMEOUT });
    await expect(tabs.getByRole('link', { name: tab.label, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { name: tab.fingerprint }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name!);
  }

  // Statistics keeps its own views inside the tab.
  await tabs.getByRole('link', { name: 'Statistics', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/stats$`), { timeout: NAV_TIMEOUT });
  await page.getByRole('navigation', { name: 'Statistics views' }).getByRole('link', { name: 'All skills' }).click();
  await expect(page).toHaveURL(/\/stats\?tab=skills$/, { timeout: NAV_TIMEOUT });
  await expect(tabs.getByRole('link', { name: 'Statistics', exact: true })).toHaveAttribute('aria-current', 'page');

  // Settings is reached from the header, not the tab bar.
  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BASE}/settings$`), { timeout: NAV_TIMEOUT });
  await expect(page.getByRole('heading', { name: 'Goal and start date' })).toBeVisible();
  await expect(tabs.locator('[aria-current="page"]')).toHaveCount(0);
});

test('old ?tab= links and the retired session page land on the new routes', async ({ page }) => {
  await page.goto(`${BASE}?tab=assignments`);
  await expect(page).toHaveURL(new RegExp(`${BASE}/assignments$`));
  await page.goto(`${BASE}?tab=tests&scale=act`);
  await expect(page).toHaveURL(new RegExp(`${BASE}/tests\\?scale=act$`));
  await page.goto(`/tutor/session/${USERS.student1.id}`);
  await expect(page).toHaveURL(new RegExp(`${BASE}$`));
  await expect(page.getByRole('heading', { name: 'Not yet reviewed', exact: true })).toBeVisible();
});

test('a student who is not on the roster 404s on every tab', async ({ page }) => {
  test.setTimeout(120_000);
  // The shared layout does not re-run between tabs, so each tab's page
  // has to make the check itself. See page-auth.teacher.spec.ts for why
  // the status may be 200 in dev.
  for (const tab of ['', '/assignments', '/tests', '/practice', '/coverage', '/stats', '/plan', '/settings']) {
    const res = await page.goto(`/tutor/students/${USERS.student2.id}${tab}`);
    await expect(page.getByRole('navigation', { name: 'Student sections' }), `tab bar on ${tab || '/'}`).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: /Stu|student2/i }), `student name on ${tab || '/'}`).toHaveCount(0);
    // Without a 404 status, wait for the not-found copy to stream in
    // rather than sampling it once: a single isVisible() raced the render.
    if (res?.status() !== 404) {
      await expect(page.getByText(/not found|could not be found/i).first(), `not-found on ${tab || '/'}`)
        .toBeVisible({ timeout: NAV_TIMEOUT });
    }
  }
});

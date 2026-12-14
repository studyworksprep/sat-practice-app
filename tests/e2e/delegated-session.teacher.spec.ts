// Runs under the existing staff project with independent, empty browser jars.
// Do not save login forms, request bodies or session cookies in test artifacts.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { delegationFixture, QUESTION } from './helpers/delegation-fixture';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function login(browser: Browser, baseURL: string, user: { email: string; password: string }) {
  const page = await browser.newPage({ baseURL, storageState: { cookies: [], origins: [] } });
  await page.goto('/login');
  await page.getByLabel(/email/i).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: /^log in$/i }).click();
  await page.waitForURL(url => ['/dashboard', '/tutor/dashboard'].includes(url.pathname),
    { timeout: 30_000 });
  return page;
}

const pdfButton = (page: Page) => page.getByRole('button', { name: /Export PDF/i });

async function visibleReport(page: Page, score: number) {
  await expect(pdfButton(page)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(String(score), { exact: true })).toBeVisible();
}

async function unavailable(page: Page, path: string, score: number) {
  const response = await page.goto(path);
  if (response?.status() !== 404) {
    // Next's development server can stream its not-found screen with HTTP 200.
    await expect(page.getByText(/could not be found|not found/i).first()).toBeVisible();
  }
  await expect(page.getByText(String(score), { exact: true })).toHaveCount(0);
  await expect(pdfButton(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Sign in as /i })).toHaveCount(0);
}

test('manager and tutor lose delegated saves and reports when each relationship ends', async ({
  browser, baseURL,
}) => {
  test.setTimeout(240_000);
  test.skip(!process.env.CI && !process.env.SUPABASE_SERVICE_ROLE_KEY,
    'Provide the seeded development environment for the local roster test.');
  const fixture = delegationFixture(baseURL);
  const pages: Page[] = [];
  const open = async (user: { email: string; password: string }) => {
    const page = await login(browser, baseURL!, user);
    pages.push(page);
    return page;
  };

  try {
    const { manager, tutor, colleague, student, other, own, outside } = await fixture.setup();
    const profile = `/tutor/students/${student.id}`;
    const owner = await open(student);
    const reportPath = `/practice/test/attempt/${own.id}/results`;
    async function checkStudentReport() {
      // Reopen from the student's own SAT history on each side of the change.
      // This catches a missing list row as well as a broken report link.
      await owner.goto('/practice/tests?test=sat');
      await expect(owner).toHaveURL(/\/practice\/tests(?:\?|$)/);
      const link = owner.locator(`a[href="${reportPath}"]`);
      await expect(link).toBeVisible({ timeout: 20_000 });
      await expect(owner.getByRole('row').filter({ has: link })).toContainText(String(own.score));
      await link.click();
      await expect(owner).toHaveURL(url => url.pathname === reportPath, { timeout: 20_000 });
      await expect(owner.getByText('Composite score', { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(owner.getByText(String(own.score), { exact: true })).toBeVisible();
      await expect(owner.getByRole('region', { name: /signed in as/i })).toHaveCount(0);
    }
    await test.step('the student opens their own SAT score before staff delegation', checkStudentReport);
    await owner.goto('about:blank');
    const managerPage = await open(manager);
    await test.step('a manager can download only the supervised report', async () => {
      await managerPage.goto(`${profile}/tests`);
      await managerPage.locator(`a[href="${own.path}"]`).click({ timeout: 20_000 });
      await visibleReport(managerPage, own.score);
      const [download] = await Promise.all([
        managerPage.waitForEvent('download', { timeout: 30_000 }),
        pdfButton(managerPage).click(),
      ]);
      expect(download.suggestedFilename()).toMatch(/-Score-Report\.pdf$/);
      const pdf = (await readFile(await download.path())).toString('latin1');
      // The current jsPDF export writes the student and score in plain text.
      expect(pdf.startsWith('%PDF-')).toBe(true);
      expect(pdf.includes(student.email)).toBe(true);
      expect(pdf.includes(`(${own.score})`)).toBe(true);
      expect(pdf.includes(other.email)).toBe(false);
      await unavailable(managerPage, `/tutor/students/${other.id}/tests`, outside.score);
      await unavailable(managerPage, outside.path, outside.score);
    });

    async function revoke(page: Page, actor: string, remove: () => Promise<void>) {
      await page.goto(profile);
      await page.getByRole('button', { name: /^Sign in as /i }).click();
      await expect(page.getByRole('region', { name: /signed in as/i }))
        .toBeVisible({ timeout: 30_000 });
      // Stop the dashboard polling. The context keeps its active session.
      // The queued note must be the first request after the roster change.
      await page.goto('about:blank');
      const save = (body: string) => page.request.post('/api/practice/error-notes', {
        data: { questionId: QUESTION, body },
      });
      const original = `before-${actor}`;
      expect((await save(original)).status()).toBe(200);
      const before = [{ user_id: student.id, body: original }];
      expect(await fixture.notes()).toEqual(before);
      const pending = () => save(`pending-${actor}`);
      await remove();
      const response = await pending();
      expect(response.status()).toBe(409);
      expect((await response.json()).error).toMatch(/session has ended/i);
      expect(await fixture.notes()).toEqual(before);
      expect((await page.context().cookies()).some(c => c.name === 'sw-act-as')).toBe(false);
      expect(await fixture.audit(actor, student.id)).toMatchObject({
        end_reason: 'revoked', ended_at: expect.any(String),
      });
      await page.goto('/tutor/dashboard');
      await expect(page).toHaveURL(/\/tutor\/dashboard$/);
      await expect(page.getByRole('region', { name: /signed in as/i })).toHaveCount(0);
      await unavailable(page, `${profile}/tests`, own.score);
      await unavailable(page, own.path, own.score);
    }

    await test.step('team removal ends the manager session', async () => {
      await revoke(managerPage, manager.id, () => fixture.removeManager(manager.id, tutor.id));
    });
    await test.step('roster removal ends the direct tutor session', async () => {
      const staff = await open(tutor);
      await staff.goto(own.path);
      await visibleReport(staff, own.score);
      await revoke(staff, tutor.id, () => fixture.removeTutor(tutor.id, student.id));
    });
    await test.step('both reports still exist for their assigned tutor and the owner keeps access', async () => {
      const retained = await open(colleague);
      for (const report of [own, outside]) {
        await retained.goto(report.path);
        await visibleReport(retained, report.score);
      }
      await checkStudentReport();
      await owner.reload();
      await expect(owner).toHaveURL(url => url.pathname === reportPath);
      await visibleReport(owner, own.score);
    });
  } finally {
    await Promise.allSettled(pages.map(page => page.close()));
    await fixture.cleanup();
  }
});

// Per-question timing in the practice session runner.
//
// Drives the full loop the 2026-08 timing feature added: the runner's
// stopwatch rides on submitAnswer (attempts.time_spent_ms lands on the
// insert), the post-submit reading segment flushes through the
// /api/practice/time-ping beacon on unmount, and the session review
// page renders its timing band only when at least one question has a
// measured time (ReviewInteractive gates on timing.measuredCount > 0).
// So "timing band visible on review" is an end-to-end assertion that
// a nonzero time_spent_ms actually reached the database.
//
// Runs as student1 (storage state from auth.setup.ts) against the
// dev seed.

import { test, expect } from '@playwright/test';

test('practice session records per-question time and review shows the timing band', async ({ page }) => {
  test.setTimeout(60_000);
  // Warm the review route first (dev server compiles on demand; a
  // cold compile otherwise stalls the finish navigation so long that
  // the runner never unmounts inside the beacon-wait window below).
  await page.goto('/practice/review/00000000-0000-0000-0000-000000000000');

  // Two questions exercise both post-submit actions before the review.
  await page.goto('/practice/start');
  const sizeInput = page.getByLabel('How many', { exact: true });
  await sizeInput.fill('2');
  const startBtn = page.getByRole('button', { name: /^start \d+ questions?$/i });
  await expect(startBtn).toBeEnabled();
  await startBtn.click();
  await page.waitForURL(/\/practice\/s\/[0-9a-f-]+\/0$/, { timeout: 15_000 });

  // ── Spend measurable time, then answer ────────────────────────
  // The stopwatch bills wall-clock active time; sit on the question
  // long enough that the recorded value is comfortably nonzero.
  await page.waitForTimeout(1_100);

  // The prefetched question can already be mounted in a hidden pane.
  // Click the visible label because the radio itself is visually hidden.
  async function chooseAnswer(index: number) {
    const options = page.locator('label:has(input[type=radio]):visible');
    if (await options.count()) {
      await options.nth(index).click();
    } else {
      await page.locator('#spr-input:visible').fill(String(index + 1));
    }
  }
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  const next = page.getByRole('button', { name: 'Next question →', exact: true });
  const recheck = page.getByRole('button', { name: 'Check new answer' });
  await chooseAnswer(0);
  await submit.click();
  await expect(next).toBeVisible({ timeout: 10_000 });
  await expect(recheck).toHaveCount(0);
  await chooseAnswer(1);
  await expect(recheck).toBeEnabled();
  await chooseAnswer(0);
  await expect(recheck).toHaveCount(0);
  await next.click();
  await page.waitForURL(/\/practice\/s\/[0-9a-f-]+\/1$/);
  await expect(submit).toBeVisible();
  await chooseAnswer(0);
  await submit.click();
  const finish = page.getByRole('button', { name: 'Finish set →', exact: true });
  await expect(finish).toBeVisible({ timeout: 10_000 });
  // Resume with the saved answer. A failed Finish keeps the question open
  // and allows a retry without answering again or revealing the solution.
  await page.reload();
  await expect(finish).toBeVisible();
  await page.route(page.url(), async route => {
    if (route.request().headers()['next-action']) {
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await finish.click();
  const retry = page.getByRole('button', { name: 'Retry finish' });
  await expect(retry).toBeVisible();
  await page.unroute(page.url());

  // ── Post-submit segment flushes via the beacon ────────────────
  // Wait past the beacon's 500ms noise threshold, then leave the
  // question. Finishing the set unmounts the runner; the unmount
  // flush must POST the reading-time delta to the time-ping route.
  await page.waitForTimeout(700);
  const beacon = page.waitForResponse(
    (res) => res.url().includes('/api/practice/time-ping') && res.request().method() === 'POST',
    { timeout: 20_000 },
  );
  await retry.click();
  const beaconRes = await beacon;
  const beaconBody = await beaconRes.json().catch(() => null);
  expect(beaconRes.status()).toBe(200);
  expect(beaconBody?.data?.recorded).toBe(true);

  // ── Review page shows the timing band ─────────────────────────
  await page.waitForURL(/\/practice\/review\//, { timeout: 15_000 });
  await expect(page.getByText(/timing — hover a segment/i)).toBeVisible({ timeout: 10_000 });
});

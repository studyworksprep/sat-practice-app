import { expect, test } from '@playwright/test';

test('a teacher can retry feedback from the current page without losing the draft', async ({ page }) => {
  const attempts: Record<string, unknown>[] = [];
  await page.route('**/api/teacher/feedback', async route => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) await route.abort();
    else await route.fulfill({ json: { ok: true, data: {} } });
  });
  await page.goto('/tutor/roster?search=private');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send feedback' });
  await expect(dialog).toContainText('/tutor/roster');
  await expect(dialog).not.toContainText('private');
  const submit = dialog.getByRole('button', { name: 'Send feedback' });
  await expect(submit).toBeDisabled();
  await dialog.getByRole('radio', { name: 'Feature request' }).check();
  await dialog.getByLabel('What would you like to do?').fill('Pin a student to my roster.');
  await submit.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveValue('Pin a student to my roster.');
  await submit.click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Feedback sent');
  expect(attempts[0]).toMatchObject({ category: 'feature', pagePath: '/tutor/roster' });
  expect(attempts[1]).toEqual(attempts[0]);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the desktop rail and mobile drawer both open the feedback dialog', async ({ page }) => {
  await page.goto('/tutor/dashboard');
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  test.skip(await collapse.count() === 0, 'This deployment uses the legacy top navigation.');
  await collapse.click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Send feedback' })).toBeFocused();
});

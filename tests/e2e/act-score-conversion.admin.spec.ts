import { expect, test } from '@playwright/test';

test('ACT conversion drafts stay with their form and section', async ({ page }) => {
  await page.goto('/admin/act/score-conversion');
  const sections = page.getByRole('navigation', { name: 'Section', exact: true });
  const forms = page.locator('main li a[href*="score-conversion?form="]');
  const csv = page.locator('main textarea');
  const cells = page.getByRole('table').getByRole('spinbutton');

  // Change only the working copy. Never submit the fixture to the database.
  async function makeDraft() {
    await page.getByText('Paste a CSV instead', { exact: true }).click();
    await csv.fill('0, 1\n1, 2');
    await page.getByRole('button', { name: 'Load into table' }).click();
    await expect(cells).toHaveCount(4);
    await csv.fill('# unsaved draft');
  }

  async function checkSelectedTable() {
    await expect(csv).toHaveValue('');
    const active = sections.locator('a[aria-current="page"]');
    const count = await active.locator('span').innerText();
    await expect(cells).toHaveCount(2 * Number(count));
  }

  await expect(sections).toBeVisible();
  await makeDraft();
  await sections.getByRole('link', { name: /^Math/ }).click();
  await expect(page.getByText(/^Math · /)).toBeVisible();
  await checkSelectedTable();

  await makeDraft();
  const nextForm = forms.nth(1);
  const href = await nextForm.getAttribute('href');
  await nextForm.click();
  await expect(page).toHaveURL(new URL(href!, page.url()).href);
  await checkSelectedTable();
});

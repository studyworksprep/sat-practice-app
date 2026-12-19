import { expect, test } from '@playwright/test';

// Also runs in the anonymous CI suite. No sign-in, account writes or demo state.
for (const [name, width, height] of [
  ['phone', 390, 844],
  ['desktop', 1440, 900],
] as const) {
  test(`public login is usable on ${name}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height });
    const response = await page.goto('/login');
    expect(response?.ok()).toBe(true);
    await expect(page).toHaveURL(new URL('/login', baseURL).href);
    await expect(page.getByLabel(/email/i)).toBeEditable();
    await expect(page.getByLabel('Password', { exact: true })).toBeEditable();
    const login = page.getByRole('button', { name: /^log in$/i });
    await expect(login).toBeVisible();
    await login.focus();
    await expect(login).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

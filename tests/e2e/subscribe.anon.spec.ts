import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import * as plans from '../../lib/billing/plan-for-role';
import { studentPriceLabel } from '../../lib/billing/student-pricing.mjs';
import { teacherPriceLabel } from '../../lib/billing/teacher-pricing.mjs';

const css = ['app/styles/next-tokens.css', 'app/subscribe/Subscribe.module.css']
  .map(file => readFileSync(file, 'utf8')).join('\n');
const before = '2026-11-08T04:59:59.999Z';
const cutoff = '2026-11-08T05:00:00.000Z';
const repoRequire = createRequire(resolve('package.json'));

// Render the real server and client components with a synthetic session.
// CSS module names map to the actual stylesheet. No checkout or login is invoked.
function load<T>(file: string, dependencies: Record<string, unknown> = {}): T {
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  const resolveImport = (id: string) => dependencies[id] ?? repoRequire(id);
  const Now = class extends Date { constructor() { super(cutoff); } };
  new Function('require', 'exports', 'Date', outputText)(resolveImport, exports, Now);
  return exports as T;
}

const client = load('app/subscribe/SubscribeClient.jsx', {
  '@/lib/ui/StudyworksWordmark': load('lib/ui/StudyworksWordmark.tsx'),
  './Subscribe.module.css': { __esModule: true, default: new Proxy({}, { get: (_, key) => key }) },
});

async function mount(page: Page, role?: string, createdAt?: string) {
  async function requireUser() {
    if (!role) throw new Error('Signed out');
    return {
      user: { id: 'fixture' }, profile: { role, created_at: before },
      supabase: { auth: { getUser: async () => ({ data: { user: { created_at: createdAt } } }) } },
    };
  }
  const { default: SubscribePage } = load<typeof import('../../app/subscribe/page.js')>('app/subscribe/page.js', {
    './SubscribeClient': client,
    '@/lib/api/auth': { requireUser },
    '@/lib/subscription': { userHasAccess: async () => ({ hasAccess: false }) },
    '@/lib/billing/plan-for-role': plans,
    '@/lib/billing/student-pricing.mjs': { studentPriceLabel },
    '@/lib/billing/teacher-pricing.mjs': { teacherPriceLabel },
    '@/lib/act-as/ActAsBanner': { ActAsBanner: () => null },
    '@/lib/config/site': { publicPageMetadata: () => ({}) },
    'next/navigation': { redirect: () => { throw new Error('Unexpected redirect'); } },
  });
  const markup = renderToStaticMarkup(await SubscribePage({ searchParams: {} }));
  await page.setContent(`<style>${css}*{box-sizing:border-box}body{margin:0}</style>${markup}`);
  return page.locator('.planCard');
}

for (const [role, label, legacy, current] of [
  ['student', 'Student', '$12.99', '$28.99'],
  ['teacher', 'Teacher', '$29.99', '$39.99'],
]) {
  test(`earlier ${role} signups see their own monthly price alongside the standard price`, async ({ page }) => {
    const card = await mount(page, role, before);
    await expect(card).toHaveCount(1);
    await expect(card.locator('.planEyebrow')).toHaveText(label);
    await expect(card).toContainText(`Standard rate ${current}/month`);
    await expect(card).toContainText('Your rate');
    await expect(card.locator('.planPrice')).toHaveText(legacy);
    await expect(card).toContainText('per month after your 7-day free trial');
    await expect(card.getByRole('button', { name: 'Start Free Trial' })).toBeVisible();
    await expect(card).toHaveCSS('width', '360px');
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  test(`a ${role} who signs up at the cutoff sees just the current rate`, async ({ page }) => {
    const card = await mount(page, role, cutoff);
    await expect(card).toHaveCount(1);
    await expect(card.locator('.planEyebrow')).toHaveText(label);
    expect((await card.innerText()).match(/\$[\d.]+/g)).toEqual([current]);
  });
}

test('visitors see the full wordmark and both current plans with login buttons', async ({ page }) => {
  const cards = await mount(page);
  await expect(page.locator('header svg[aria-label="Studyworks"] text')).toHaveText('Studyworks');
  await expect(cards.locator('.planEyebrow')).toHaveText(['Student', 'Teacher']);
  await expect(cards.locator('.planPrice')).toHaveText(['$28.99', '$39.99']);
  await expect(cards.getByRole('button', { name: 'Log in to start' })).toHaveCount(2);
  for (const card of await cards.all()) await expect(card).toHaveCSS('width', '340px');
  await page.setViewportSize({ width: 375, height: 800 });
  for (const card of await cards.all()) await expect(card).toHaveCSS('width', '335px');
});

test('without a verified signup date, the profile date cannot promise a legacy rate', async ({ page }) => {
  const card = await mount(page, 'student');
  await expect(card).toContainText('Confirm your monthly rate at checkout.');
  await expect(card).not.toContainText('$12.99');
});

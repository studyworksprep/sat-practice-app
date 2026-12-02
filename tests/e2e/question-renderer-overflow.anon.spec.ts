import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import React, { type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadBindings, transform } from 'next/dist/build/swc/index.js';
import { test, expect } from '@playwright/test';
import { renderHtml } from '../../lib/content/render-math.mjs';
import { questionDisplayHtml } from '../../lib/sanitize';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { CHTML } from 'mathjax-full/js/output/chtml.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { MATH_SCALE } from '../../lib/content/math-svg-units';
import sharp from 'sharp';
import ts from 'typescript';

// Render the actual shared component and CSS without a database or login.
// CSS Modules use their source class names in this isolated browser fixture.
let QuestionRenderer: ComponentType<Record<string, unknown>>;
test.beforeAll(async () => {
  let source = readFileSync(resolve('lib/ui/QuestionRenderer.js'), 'utf8');
  source = source.replace("'@/lib/sanitize'", JSON.stringify(resolve('lib/sanitize.ts')))
    .replace("'@/lib/content/act-passage'", JSON.stringify(resolve('lib/content/act-passage.ts')))
    .replace("'@/lib/ui/preview-effects'", JSON.stringify(resolve('lib/ui/preview-effects.js')))
    .replace("import s from './QuestionRenderer.module.css';", 'const s = new Proxy({}, { get: (_, key) => key });');
  await loadBindings();
  const compiled = await transform(source, {
    filename: 'QuestionRenderer.jsx',
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } }, target: 'es2022' },
    module: { type: 'commonjs' },
  });
  const compiledModule = { exports: {} as { QuestionRenderer: typeof QuestionRenderer } };
  new Function('require', 'module', 'exports', compiled.code)(createRequire(resolve('package.json')), compiledModule, compiledModule.exports);
  QuestionRenderer = compiledModule.exports.QuestionRenderer;
});

const css = ['app/styles/next-tokens.css', 'app/styles/next-prose.css', 'lib/ui/QuestionRenderer.module.css']
  .map(file => readFileSync(resolve(file), 'utf8')).join('\n');
const equation = renderHtml(String.raw`\(\frac{123456789}{987654321}+\frac{234567891}{876543219}+\frac{345678912}{765432198}+\frac{456789123}{654321987}=\frac{567891234}{543219876}\)`);
const adaptor = liteAdaptor();
const chtml = new CHTML({ fontURL: 'https://mathjax.test/fonts', matchFontHeight: false, scale: MATH_SCALE });
let chtmlStyles = '';
function renderCHTML(html: string) {
  const doc = mathjax.document(html, { InputJax: new TeX({ inlineMath: [['\\(', '\\)']] }), OutputJax: chtml });
  doc.render();
  chtmlStyles = adaptor.outerHTML(chtml.styleSheet(doc) as ReturnType<typeof adaptor.node>);
  return adaptor.innerHTML(adaptor.body(doc.document));
}
const chtmlEquation = renderCHTML(questionDisplayHtml(String.raw`<p>This follows because \(9\left(\frac{x}{9}-9\right)+9=\frac{9x+9}{9}-9=x\).</p>`));
const fitScript = ts.transpileModule(readFileSync(resolve('lib/ui/answer-choice-math.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText
  .replace('export function observeAnswerChoiceMath', 'function observeAnswerChoiceMath')
  + '\nwindow.choiceMathObserver = observeAnswerChoiceMath(document.querySelector("main"));';

test.beforeEach(async ({ page }) => {
  await page.route('https://mathjax.test/fonts/*', route => route.fulfill({
    contentType: 'font/woff',
    headers: { 'access-control-allow-origin': '*' },
    body: readFileSync(resolve('node_modules/mathjax-full/es5/output/chtml/fonts/woff-v2', basename(new URL(route.request().url()).pathname))),
  }));
});

function fixture(layout: string, reveal: boolean, contentHtml = equation, mode = 'practice', stemHtml = '<p>Which expression is equivalent?</p>') {
  const question = {
    questionId: 'overflow-fixture', questionType: 'mcq',
    stemHtml,
    stimulusHtml: layout === 'two-column' ? '<p>A short passage that wraps normally.</p>' : null,
    options: [{ id: 'A', label: 'A', content_html: contentHtml }, { id: 'B', label: 'B', content_html: '<p>2</p>' }],
  };
  const content = renderToStaticMarkup(React.createElement(QuestionRenderer, {
    question, layout, mode, onSelectOption: () => {}, onToggleCross: () => {},
    result: reveal ? { isCorrect: true, correctOptionId: 'A', rationaleHtml: '<p>Use the following equation.</p><p>' + equation + '</p><p>The conclusion remains visible.</p>' } : null,
  }));
  return chtmlStyles + '<style>' + css + '*{box-sizing:border-box}body{margin:0;font:16px Arial}main{max-width:1000px;margin:auto;padding:20px}</style><main>' + content + '</main>';
}

test('projected inline equations enclose their glyphs at every presentation size', async ({ page }) => {
  const stem = renderCHTML(questionDisplayHtml(String.raw`The height is 4 cm, and \(BC=AE=15\) cm. The area of pentagon \(ABCDE\) is 200 square centimeters. Find \(\overline{CE}\)?`));
  const presenterCSS = readFileSync(resolve('lib/practice/PresenterMode.module.css'), 'utf8');
  await page.setViewportSize({ width: 760, height: 600 });
  await page.setContent(fixture('single', false, '1', 'review'));
  await page.addStyleTag({ content: presenterCSS });
  // Exercise MathJax 3's Safari-only opacity hint in Chromium CI as well.
  await page.addStyleTag({ content: ':root mjx-container { will-change: opacity; }' });
  await page.locator('main').evaluate(el => el.classList.add('content'));
  await page.locator('.stem').evaluate((el, html) => { el.innerHTML = html; }, stem);
  await page.evaluate(() => document.fonts.ready);

  const formulas = page.locator('.stem mjx-container[jax="CHTML"]');
  await expect(formulas).toHaveCount(3);
  for (const scale of [1, 1.15, 1.3, 1.5]) {
    await page.locator('main').evaluate((el, zoom) => el.style.setProperty('--presenter-scale', String(zoom)), scale);
    for (const formula of await formulas.all()) {
      await expect(formula).toHaveCSS('display', 'inline-block');
      await expect(formula).toHaveCSS('will-change', 'auto');
      const enclosesMath = await formula.evaluate(el => {
        const box = el.getBoundingClientRect();
        const math = el.querySelector('mjx-math')!.getBoundingClientRect();
        return math.height > 0 && math.width > 0
          && math.top >= box.top - 1 && math.bottom <= box.bottom + 1
          && math.left >= box.left - 1 && math.right <= box.right + 1;
      });
      expect(enclosesMath).toBe(true);
      // The reported crop left the bottoms of the first letters visible.
      // Check actual painted pixels in the upper left of each expression.
      const capture = await formula.screenshot({ scale: 'css' });
      const { width, height } = await sharp(capture).metadata();
      const ink = await sharp(capture).extract({
        left: 0, top: 0, width: Math.floor(width! / 2), height: Math.floor(height! / 2),
      }).removeAlpha().greyscale().raw().toBuffer();
      expect(ink.filter(value => value < 120).length).toBeGreaterThan(3);
    }
  }
});

for (const viewport of [320, 1440]) {
  test('circle question keeps punctuation on the equation line at ' + viewport + 'px', async ({ page }) => {
    const stem = renderHtml(String.raw`<p>In the \(xy\)-plane, the graph of the equation above is a circle. Point \(P\) is on the circle and has coordinates \((10,-5)\). If \(\overline{PQ}\) is a diameter of the circle, what are the coordinates of point \(Q\)?</p>`);
    await page.setViewportSize({ width: viewport, height: 1000 });
    await page.setContent(fixture('single', false, '1', 'practice', stem));
    const paragraph = page.locator('.stem p');
    await expect(paragraph.locator('.sw-math-with-punctuation > span:last-child')).toHaveText(['.', '?']);
    const outcome = await paragraph.evaluate(p => {
      const groups = [...p.querySelectorAll('.sw-math-with-punctuation')];
      const fullWidth = Math.floor(p.getBoundingClientRect().width);
      const coordinateLines = new Set<number>();
      for (let width = 180; width <= fullWidth; width++) {
        p.style.width = width + 'px';
        for (const group of groups) {
          const math = group.querySelector('svg')!.getBoundingClientRect();
          const marks = group.lastElementChild!.getBoundingClientRect();
          if (Math.abs(math.right - marks.left) > 1 || marks.bottom <= math.top || math.bottom <= marks.top) {
            return { splitAt: width, lines: 0 };
          }
          if (group === groups[0]) coordinateLines.add(Math.round(marks.top));
        }
      }
      return { splitAt: null, lines: coordinateLines.size };
    });
    expect(outcome.splitAt).toBeNull();
    expect(outcome.lines).toBeGreaterThan(1);
  });
}

for (const mode of ['practice', 'review', 'teacher']) for (const layout of ['single', 'two-column']) {
  test(`live math fits without scrolling and restores its size when widened (${mode}, ${layout})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 1000 });
    await page.setContent(fixture(layout, mode !== 'practice', '<p>Math is typeset after mounting.</p>', mode));
    // Runtime MathJax inserts CHTML after the source crosses the sanitizer.
    await page.locator('.optionContent').first().evaluate((el, html) => { el.innerHTML = html; }, chtmlEquation);
    await page.evaluate(() => document.fonts.ready);
    const math = page.locator('.optionContent mjx-container');
    const original = await math.evaluate((el: HTMLElement) => el.style.fontSize);
    await page.addScriptTag({ content: fitScript });
    for (const width of [320, 400, 820, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await expect.poll(() => page.locator('.optionContent').first().evaluate(el => {
        const math = el.querySelector('mjx-container')!.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && math.right <= box.right + 1;
      })).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
      await expect(page.locator('.optionContent').first()).toHaveCSS('overflow-x', 'visible');
      await expect(page.locator('.optionContent').first()).toHaveCSS('font-size', '15px');
      if (mode === 'review' && width === 320) await page.locator('.optionsFieldset').screenshot({ path: testInfo.outputPath('fitted-choices-mobile.png') });
    }
    await expect.poll(() => math.evaluate((el: HTMLElement) => el.style.fontSize)).toBe(original);
    if (mode === 'review' && layout === 'two-column') {
      // Pane dragging can change the choice width without resizing the window.
      await page.locator('.twoCol').evaluate((el: HTMLElement) => el.style.setProperty('--sw-pane-split', '70%'));
      await expect.poll(() => math.evaluate((el: HTMLElement) => el.style.fontSize)).not.toBe(original);
      await expect.poll(() => page.locator('.optionContent').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.locator('.twoCol').evaluate((el: HTMLElement) => el.style.removeProperty('--sw-pane-split'));
      await expect.poll(() => math.evaluate((el: HTMLElement) => el.style.fontSize)).toBe(original);
      await page.locator('main').evaluate(el => { el.style.zoom = '1.25'; });
      await expect.poll(() => page.locator('.optionContent').first().evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await page.locator('main').evaluate(el => { el.style.zoom = ''; });
      await expect.poll(() => math.evaluate((el: HTMLElement) => el.style.fontSize)).toBe(original);
    }
    const style = await math.getAttribute('style');
    await page.addScriptTag({ content: 'window.choiceMathObserver.refresh();' });
    await expect(math).toHaveAttribute('style', style!);
    await page.addScriptTag({ content: 'window.choiceMathObserver.dispose();' });
    await expect.poll(() => math.evaluate((el: HTMLElement) => el.style.fontSize)).toBe(original);
  });
}

for (const width of [320, 400, 820, 1440]) {
  for (const layout of ['single', 'two-column']) {
    test(`wide choices and explanations stay reachable at ${width}px (${layout})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setContent(fixture(layout, true));
      const result = await page.evaluate(() => {
        const regions = [...document.querySelectorAll<HTMLElement>('.rationale')];
        const choice = document.querySelector<HTMLElement>('.optionContent')!;
        const svg = choice.querySelector('svg')!.getBoundingClientRect();
        const box = choice.getBoundingClientRect();
        return {
          pageOverflow: document.documentElement.scrollWidth > innerWidth + 2,
          escapingFields: [...document.querySelectorAll('.result,.optionsFieldset')].filter(e => e.scrollWidth > e.clientWidth + 2).length,
          choiceScroll: choice.scrollWidth > choice.clientWidth + 2,
          choiceOverflow: getComputedStyle(choice).overflowX,
          equationVisible: svg.left >= box.left - 2 && svg.right <= box.right + 2,
          scrolls: regions.filter(e => e.scrollWidth > e.clientWidth + 2).map(e => {
            const svg = e.querySelector('svg')!;
            const size = svg.getBoundingClientRect();
            e.scrollLeft = e.scrollWidth - e.clientWidth;
            const end = svg.getBoundingClientRect(), box = e.getBoundingClientRect();
            return { reached: Math.abs(e.scrollLeft - (e.scrollWidth - e.clientWidth)) < 2, rightVisible: end.right <= box.right + 2, topVisible: end.top >= box.top - 2, bottomVisible: end.bottom <= box.bottom + 2, widthPreserved: size.width === end.width };
          }),
        };
      });
      expect(result.pageOverflow).toBe(false);
      expect(result.escapingFields).toBe(0);
      expect(result.choiceScroll).toBe(false);
      expect(['auto', 'scroll']).not.toContain(result.choiceOverflow);
      expect(result.equationVisible).toBe(true);
      if (width <= 400) expect(result.scrolls.length).toBe(1);
      for (const scroll of result.scrolls) expect(Object.values(scroll).every(Boolean)).toBe(true);
      await expect(page.getByText('The conclusion remains visible.')).toBeVisible();

      // In answering mode the choice label and cross-out target must still fit.
      await page.setContent(fixture(layout, false));
      await page.locator('.optionBadge').first().click();
      await expect(page.locator('input[value="A"]')).toBeChecked();
      await expect(page.getByRole('button', { name: 'Cross out option A' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Cross out option B' })).toBeVisible();
    });
  }
}

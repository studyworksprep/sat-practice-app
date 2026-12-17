import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import sharp from 'sharp';
import { questionDisplayHtml } from '../../lib/sanitize';

const css = ['app/globals.css', 'app/styles/next-tokens.css', 'lib/ui/LessonSlideshow.module.css']
  .map(file => readFileSync(file, 'utf8')).join('\n');

for (const width of [360, 1280]) {
  test(`lesson lists keep their markers and wide equations remain scrollable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    // The editor wraps the contents of each list item in a paragraph.
    const body = questionDisplayHtml(`
      <blockquote><ol>
        <li><p>Graph the expression.</p></li>
        <li><p>Find the <strong>intercepts</strong>.</p></li>
      </ol></blockquote>
      <ul><li><p>Check the signs.</p></li></ul>
      <ol class="lesson-answer-choices"><li><p>Seven</p></li></ol>
      <p class="equation"><span style="display:inline-block;width:1600px">x + y = 5</span></p>
    `);
    await page.setContent(`<style>${css}</style>
      <div class="viewer"><div class="card"><div class="prose lesson-prose prosePane">${body}</div></div></div>`);

    // Chromium may still paint markers when WebKit clips them. Check both
    // the scrolling trigger and the ink in the ordered list's left padding.
    const items = page.locator('li > p');
    await expect(items).toHaveCount(4);
    for (const item of await items.all()) await expect(item).toHaveCSS('overflow-x', 'visible');
    await expect(page.locator('.lesson-answer-choices li')).toHaveCSS('list-style-type', 'upper-alpha');
    const list = page.locator('blockquote ol');
    const gutters = await list.evaluate(ol => {
      const box = ol.getBoundingClientRect();
      return Array.from(ol.children, li => {
        const item = li.getBoundingClientRect();
        return {
          left: 0, top: Math.ceil(item.top - box.top),
          width: Math.floor(item.left - box.left), height: Math.floor(item.height) - 1,
        };
      });
    });
    const capture = await list.screenshot({ scale: 'css' });
    expect(gutters).toHaveLength(2);
    for (const gutter of gutters) {
      const ink = await sharp(capture).extract(gutter).removeAlpha().greyscale().raw().toBuffer();
      expect(ink.filter(tone => tone < 140).length).toBeGreaterThan(3);
    }

    const equation = page.locator('.equation');
    await expect(equation).toHaveCSS('overflow-x', 'auto');
    expect(await equation.evaluate(el => {
      el.scrollLeft = 80;
      return el.scrollLeft;
    })).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

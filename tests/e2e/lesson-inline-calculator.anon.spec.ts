import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const css = [
  'app/globals.css', 'app/styles/next-tokens.css',
  'lib/ui/LessonSlideshow.module.css', 'lib/ui/LessonCalculatorPane.module.css',
  'lib/ui/DesmosPanel.module.css',
].map(file => readFileSync(file, 'utf8')).join('\n');

for (const width of [360, 800]) {
  test(`inline calculator leaves the question and navigation accessible at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    // Use the real panel/flex hierarchy with a synthetic graph host. No API key is needed.
    await page.setContent(`<style>${css}</style>
      <main class="viewer viewerRunner">
        <div class="workspace workspacePromptAboveLesson">
          <aside class="promptCard">What is the value of x?</aside>
          <div class="lessonColumn">
            <div class="card"><input aria-label="Answer"><button>Check Answer</button></div>
            <aside class="pane paneOpen inline">
              <div class="header">
                <div class="headingGroup">
                  <span class="badge">Preset graph</span>
                  <strong class="title">Find the intersection of the two graphs</strong>
                </div>
                <div class="actions"><button>Reset</button><button>Hide</button></div>
              </div>
              <div class="body"><aside class="panel panelFit"><div class="host"></div></aside></div>
            </aside>
            <div class="navFooter"><button>Continue</button></div>
          </div>
        </div>
      </main>`);
    const pane = page.locator('.pane');
    await expect(pane).toHaveCSS('position', 'static');
    expect(await pane.locator('.title').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const rects = await page.locator('.card, .pane, .host, .navFooter').evaluateAll(
      elements => elements.map(el => el.getBoundingClientRect().toJSON()),
    );
    const [question, graph, host, navigation] = rects;
    expect(graph.top).toBeGreaterThanOrEqual(question.bottom);
    expect(host.height).toBeGreaterThan(300);
    expect(host.bottom).toBeLessThanOrEqual(graph.bottom);
    expect(navigation.top).toBeGreaterThanOrEqual(graph.bottom);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByLabel('Answer').fill('3');
    await page.getByText('Check Answer').click();
    await page.getByText('Continue').click();

    // A legacy slide still uses its overlay at the same width.
    await pane.evaluate(el => el.classList.remove('inline'));
    await expect(pane).toHaveCSS('position', 'fixed');
    await page.setViewportSize({ width: 1280, height: 850 });
    await expect(pane).toHaveCSS('position', 'sticky');
  });
}

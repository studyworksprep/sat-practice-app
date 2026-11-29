import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { keepMathPunctuation } from './inline-math-punctuation.ts';
import { renderHtml } from './render-math.mjs';
import { questionDisplayHtml, sanitizeQuestionHtml } from '../sanitize.ts';

const circle = String.raw`<p>In the \(xy\)-plane, the graph of the equation above is a circle. Point \(P\) is on the circle and has coordinates \((10,-5)\). If \(\overline{PQ}\) is a diameter of the circle, what are the coordinates of point \(Q\)?</p>`;
const group = '.sw-math-with-punctuation';
const documentFor = html => parseHTML('<html><body>' + html + '</body></html>').document;

for (const [format, source] of [['TeX', circle], ['cached SVG', renderHtml(circle)]]) {
  test(format + ' keeps both punctuation marks with the math in M-01690', () => {
    const display = questionDisplayHtml(source);
    const doc = documentFor(display);
    const groups = [...doc.querySelectorAll(group)];
    assert.deepEqual(groups.map(el => el.lastElementChild.textContent), ['.', '?']);
    if (format === 'TeX') {
      assert.deepEqual(groups.map(el => el.firstElementChild.textContent), [String.raw`\((10,-5)\)`, String.raw`\(Q\)`]);
      const typeset = documentFor(renderHtml(display));
      assert.equal(typeset.querySelectorAll(group + ' > span > mjx-container svg').length, 2);
    } else {
      assert.ok(groups.every(el => el.firstElementChild.querySelector('svg path')));
    }
    assert.equal(groups[0].nextSibling.textContent.slice(0, 4), ' If ');
    assert.equal(doc.body.textContent, documentFor(sanitizeQuestionHtml(source)).body.textContent);
    assert.equal(questionDisplayHtml(display), display);
  });
}

test('inline MathML and math images keep closing marks in their original order', () => {
  const display = questionDisplayHtml('<math><mi>x</mi></math>,” then <img role="math" src="/x.png">).');
  const groups = [...documentFor(display).querySelectorAll(group)];
  assert.deepEqual(groups.map(el => el.lastElementChild.textContent), [',”', ').']);
  assert.ok(groups[0].querySelector('math mi'));
  assert.ok(groups[1].querySelector('img[role="math"]'));
});

test('display equations, diagrams, spaced punctuation, and other markup keep their formatting', () => {
  const block = String.raw`\[x+y\]`;
  const source = [
    block + '.', renderHtml(block) + '.', '<math display="block"><mi>x</mi></math>.',
    '<svg><text>(x).</text></svg>!', '<img src="/diagram.png">.', '<p>Ordinary words (and parentheses).</p>',
    String.raw`<p title="\(label\).">\(x\) . <code>\(y\)?</code></p>`,
  ].join(' ');
  assert.equal(keepMathPunctuation(source), source);
});

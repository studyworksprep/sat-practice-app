import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinMathText, splitMathText } from './math-text.ts';

test('plain text is one text piece per line', () => {
  assert.deepEqual(splitMathText('What is 2 + 2?'), [[{ kind: 'text', text: 'What is 2 + 2?' }]]);
  assert.deepEqual(splitMathText(''), [[]]);
  assert.deepEqual(splitMathText('a\n\nb'), [[{ kind: 'text', text: 'a' }], [], [{ kind: 'text', text: 'b' }]]);
});

test('inline and display equations become math pieces', () => {
  assert.deepEqual(splitMathText('Solve \\(x^2 = 4\\) for x.'), [
    [
      { kind: 'text', text: 'Solve ' },
      { kind: 'math', latex: 'x^2 = 4', display: false },
      { kind: 'text', text: ' for x.' },
    ],
  ]);
  assert.deepEqual(splitMathText('\\[\\frac{1}{2}\\]'), [[{ kind: 'math', latex: '\\frac{1}{2}', display: true }]]);
  assert.deepEqual(splitMathText('$$y=mx+b$$'), [[{ kind: 'math', latex: 'y=mx+b', display: true }]]);
});

test('a newline inside an equation stays in the equation', () => {
  const lines = splitMathText('Step 1\n\\[a\nb\\]\nStep 2');
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[1], [{ kind: 'math', latex: 'a\nb', display: true }]);
});

test('split then join gives back the stored string', () => {
  for (const value of [
    '',
    'plain',
    '  leading and trailing  ',
    'Solve \\(x^2 = 4\\) for x.',
    '\\(a\\)\\(b\\)',
    'Line one\nLine \\(2\\)\n\n\\[\\sqrt{9}\\]\n',
    'Price is $5 and $6',
    'unclosed \\( x',
    '<b>bold</b> and \\(x\\)',
  ]) {
    assert.equal(joinMathText(splitMathText(value)), value, JSON.stringify(value));
  }
});

test('$$ display equations come back as \\[ \\]', () => {
  assert.equal(joinMathText(splitMathText('a $$x$$ b')), 'a \\[x\\] b');
});

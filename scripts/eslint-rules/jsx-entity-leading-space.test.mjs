// Run: node --test scripts/eslint-rules/jsx-entity-leading-space.test.mjs
//
// Each "invalid" case is a shape the bundled SWC was observed to
// miscompile (leading space dropped); each "valid" case is a nearby
// shape it compiles correctly, so the rule must stay quiet on it.

import { describe, it } from 'node:test';
import { RuleTester } from 'eslint';
import rule from './jsx-entity-leading-space.mjs';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const jsx = (children) => `const x = <p>${children}</p>;`;
const dropped = [{ messageId: 'dropped' }];

tester.run('jsx-entity-leading-space', rule, {
  valid: [
    // Multi-line, leading space, no entity.
    jsx('last {n} days, grouped by domain. Each tile is\n  colored by accuracy'),
    // Entity, leading space, but all on one line.
    jsx('Once {name} sends an assignment it&apos;ll show up.'),
    jsx('{status} — students won&rsquo;t get it'),
    // Multi-line with an entity, but the text does not start with a space.
    jsx('\n  it isn&apos;t so and\n  more text {n} tail\n'),
    jsx('{n}\n  isn&apos;t so'),
    // The space is before the expression, at the END of the text.
    jsx('it isn&apos;t so and\n  more text {n}'),
    // A bare ampersand or literal punctuation is not an entity.
    jsx('{a} this & that and\n  more text'),
    jsx('{a} this — that and\n  more text'),
    // Already fixed.
    jsx("last {n}{' '}days, grouped by domain. Each tile is\n  colored — red &lt; 60%"),
  ],
  invalid: [
    {
      // After an expression, entity on a later line.
      code: jsx('last {n} days, grouped by domain. Each tile is\n  colored — red &lt; 60%'),
      output: jsx("last {n}{' '}days, grouped by domain. Each tile is\n  colored — red &lt; 60%"),
      errors: dropped,
    },
    {
      // After an element rather than an expression.
      code: jsx('<b>Full test</b> — Reading &amp; Writing\n'),
      output: jsx("<b>Full test</b>{' '}— Reading &amp; Writing\n"),
      errors: dropped,
    },
    {
      // Only a trailing line break makes it multi-line.
      code: jsx("{n === 1 ? '' : 's'} don&rsquo;t match\n"),
      output: jsx("{n === 1 ? '' : 's'}{' '}don&rsquo;t match\n"),
      errors: dropped,
    },
    {
      // Numeric entity; a run of leading whitespace collapses to one space.
      code: jsx('{a}  \tisn&#39;t so and\n  more text'),
      output: jsx("{a}{' '}isn&#39;t so and\n  more text"),
      errors: dropped,
    },
  ],
});

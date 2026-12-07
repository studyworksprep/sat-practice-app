// ESLint rule: studyworks/jsx-entity-leading-space
//
// The SWC build bundled with Next.js 16.2.x drops the whitespace at the
// START of a JSX text node when that node both spans more than one line
// and contains an HTML entity. So
//
//     last {days} days, grouped by domain. Each tile is
//     colored by accuracy — red &lt; 60%
//
// compiles to [ "last ", days, "days, grouped…" ] and renders "30days".
// The same text without the entity, or kept on one line, is fine.
//
// Only the server compile is affected. Client bundles go through the
// React Compiler (Babel) first, which rewrites the text before SWC sees
// it, so a Server Component shows the wrong text for good and a Client
// Component server-renders the wrong text, then fails hydration and
// re-renders. `next dev` and `next build` behave the same.
//
// The fix is an explicit {' '} in place of the leading space, which this
// rule's autofix writes (`npx eslint --fix <file>`).
//
// Any entity-shaped reference (&name; &#39; &#x27;) counts. SWC only
// trips on names it can decode, so an unknown name is flagged as well;
// the fix is harmless there.
//
// This is a regression in the 16.2 line: 16.2.3 through 16.2.12 drop the
// space, 16.1.7 and 16.3.0 onward do not (checked 2026-12-07 by running
// the example through each release's @next/swc binary). Delete this
// rule, its test, and its entry in eslint.config.mjs once the app is on
// Next 16.3 or later. The {' '} already in the source can stay.

const ENTITY = /&(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/;
const LINE_BREAK = /[\n\r\u2028\u2029]/;
const LEADING_SPACE = /^[ \t]+/;

/**
 * Length of the leading whitespace the compiler will drop from this raw
 * JSX text, or 0 when the text is compiled correctly.
 *
 * @param {string} raw JSX text exactly as written in the source file.
 * @returns {number}
 */
export function droppedLeadingSpace(raw) {
  const firstBreak = raw.search(LINE_BREAK);
  if (firstBreak === -1) return 0; // single-line text is compiled correctly
  const firstLine = raw.slice(0, firstBreak);
  const leading = LEADING_SPACE.exec(firstLine);
  // No leading space to lose, or the first line is blank (JSX discards
  // a blank first line by design).
  if (!leading || leading[0].length === firstLine.length) return 0;
  return ENTITY.test(raw) ? leading[0].length : 0;
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    fixable: 'code',
    schema: [],
    docs: {
      description:
        'Require an explicit {\' \'} where the compiler would drop the leading space of multi-line JSX text that contains an HTML entity.',
    },
    messages: {
      dropped:
        'The space at the start of this text is dropped when the page is server-rendered, because the text spans lines and contains an HTML entity. Replace the space with {\' \'}.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    return {
      JSXText(node) {
        const length = droppedLeadingSpace(sourceCode.getText(node));
        if (length === 0) return;
        const [start] = node.range;
        context.report({
          node,
          // Point at the space itself, not the whole paragraph.
          loc: {
            start: sourceCode.getLocFromIndex(start),
            end: sourceCode.getLocFromIndex(start + length),
          },
          messageId: 'dropped',
          fix: (fixer) => fixer.replaceTextRange([start, start + length], "{' '}"),
        });
      },
    };
  },
};

export default rule;

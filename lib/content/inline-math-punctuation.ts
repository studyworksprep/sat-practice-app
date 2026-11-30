import { parseDocument } from 'htmlparser2';

const groupClass = 'sw-math-with-punctuation';
const punctuation = /^[.,;:!?…)\]’”"']+/u;

/** Group only the formula and its adjacent punctuation in the display HTML.
 * Use source offsets so SVG paths, case-sensitive names and entities survive
 * byte-for-byte. The question sanitizer still processes the complete result. */
export function keepMathPunctuation(html: string): string {
  if (!/[)>][.,;:!?…)\]’”"']/u.test(html)) return html;
  const doc = parseDocument(html, { withStartIndices: true, withEndIndices: true, decodeEntities: false });
  const parts: string[] = [];
  let cursor = 0;
  function group(start: number, end: number) {
    const marks = punctuation.exec(html.slice(end))?.[0];
    if (!marks) return;
    parts.push(html.slice(cursor, start), '<span class="' + groupClass + '"><span>',
      html.slice(start, end), '</span><span>', marks, '</span></span>');
    cursor = end + marks.length;
  }

  function visit(nodes: typeof doc.children) {
    for (const node of nodes) {
      if (node.startIndex == null || node.endIndex == null) continue;
      if (node.type === 'text') {
        for (const match of node.data.matchAll(/(?<!\\)\\\([\s\S]*?(?<!\\)\\\)/g)) {
          const start = node.startIndex + match.index;
          group(start, start + match[0].length);
        }
      } else if (node.type === 'tag') {
        const { name, attribs } = node;
        if (name === 'mjx-container' || name === 'math' || name === 'img') {
          if ((name === 'mjx-container' && attribs.display !== 'true')
            || (name === 'math' && attribs.display !== 'block')
            || (name === 'img' && attribs.role === 'math')) {
            group(node.startIndex, node.endIndex + 1);
          }
        } else if (!['svg', 'code', 'pre', 'textarea'].includes(name) && !attribs.class?.split(/\s+/).includes(groupClass)) {
          visit(node.children);
        }
      }
    }
  }
  visit(doc.children);
  return parts.length ? parts.join('') + html.slice(cursor) : html;
}

// Plain text with embedded TeX, split into lines of text and equation
// pieces and joined back.
//
// Lesson block fields (quick-question prompts, choices, explanations,
// hints, feedback messages) are stored as plain strings in which an
// equation is written \( … \) (inline) or \[ … \] (display). MathText
// and HtmlBlock typeset those spans for students. The editor shows the
// same string with each equation drawn as math, so it needs to turn
// the string into lines of pieces and back again without changing
// anything it does not understand.
//
// joinMathText(splitMathText(s)) === s for every string whose display
// equations use \[ … \]. A $$ … $$ equation comes back as \[ … \],
// which MathJax renders the same way.

export type MathTextPiece =
  | { kind: 'text'; text: string }
  | { kind: 'math'; latex: string; display: boolean };

/** One line of the field: its text and equation pieces, in order. */
export type MathTextLine = MathTextPiece[];

const MATH = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$/g;

/** Split a stored field value into lines of text and equation pieces.
 *  Newlines inside an equation stay in that equation. */
export function splitMathText(value: string): MathTextLine[] {
  const lines: MathTextLine[] = [[]];
  const pushText = (text: string) => {
    const parts = text.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ kind: 'text', text: part });
    });
  };

  let last = 0;
  for (const match of value.matchAll(MATH)) {
    const at = match.index ?? 0;
    if (at > last) pushText(value.slice(last, at));
    if (match[1] !== undefined) {
      lines[lines.length - 1].push({ kind: 'math', latex: match[1], display: false });
    } else {
      lines[lines.length - 1].push({ kind: 'math', latex: match[2] ?? match[3] ?? '', display: true });
    }
    last = at + match[0].length;
  }
  if (last < value.length) pushText(value.slice(last));
  return lines;
}

/** Join lines of pieces back into the stored string. */
export function joinMathText(lines: MathTextLine[]): string {
  return lines
    .map((line) =>
      line
        .map((piece) =>
          piece.kind === 'text'
            ? piece.text
            : piece.display
              ? `\\[${piece.latex}\\]`
              : `\\(${piece.latex}\\)`,
        )
        .join(''),
    )
    .join('\n');
}

// Math-aware text inputs for lesson block forms.
//
// Used by the admin lesson editor and the tutor lesson builder for the
// short fields that may hold an equation: quick-question prompts and
// choices, explanations, hints and feedback messages.
//
// The stored value stays a plain string in which an equation is
// written \( … \) or \[ … \]; MathText (plain-text fields) and
// HtmlBlock (HTML fields) typeset it for students. In the editor the
// field is a small TipTap editor that shows each equation drawn as
// math instead of as TeX: √x / √x⏎ open the MathLive equation box and
// insert the equation at the cursor, and clicking an equation opens
// the box to change it. lib/lesson/math-text.ts turns the string into
// the editor's lines and back, so text the editor does not understand
// is kept exactly as it was.
//
// Each field is a <div>, never a <label>. A label sends a click on any
// of its plain content to its first control, which here was the √x
// button: clicking the label, the hint or the equation box reopened a
// fresh equation box, so it could not be closed.

'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useEditor, EditorContent, NodeViewWrapper, ReactNodeViewRenderer, type Editor } from '@tiptap/react';
import type { NodeViewProps, JSONContent } from '@tiptap/core';
import { Extension, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { joinMathText, splitMathText, type MathTextLine } from '@/lib/lesson/math-text';
import { MathField } from '../../questions/new/MathField';
import f from '../../../forms.module.css';
import m from './math-fields.module.css';

type Props = {
  label: string;
  value: string | undefined;
  onChange: (next: string) => void;
  rows?: number;
  hint?: string;
  placeholder?: string;
  required?: boolean;
};

type Popover = { pos: number | null; latex: string; display: boolean };

export function MathTextArea(props: Props) {
  return <MathTextBox {...props} multiline />;
}

export function MathTextField(props: Props) {
  return <MathTextBox {...props} multiline={false} />;
}

// ── Equation node ────────────────────────────────────────────────────

type FieldMathOptions = { open: (p: Popover) => void };

function renderKatex(latex: string, display: boolean): string | null {
  try {
    return katex.renderToString(latex.trim() ? latex : '\\square', {
      displayMode: display,
      throwOnError: false,
      errorColor: 'var(--color-red-700)',
    });
  } catch {
    return null;
  }
}

// Clicks on an equation are handled by the editor (handleClickOn
// below), not here: ProseMirror redraws the node as it selects it on
// mousedown, so the browser never sends the click to this element.
function FieldMathView({ node }: NodeViewProps) {
  const latex = String(node.attrs.latex ?? '');
  const display = Boolean(node.attrs.display);
  const html = renderKatex(latex, display);
  return (
    <NodeViewWrapper
      as="span"
      className={display ? `${m.math} ${m.mathDisplay}` : m.math}
      title="Click to change this equation"
    >
      {html ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <span>{latex}</span>}
    </NodeViewWrapper>
  );
}

const FieldMath = Node.create<FieldMathOptions>({
  name: 'fieldMath',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addOptions() {
    return { open: () => {} };
  },
  addAttributes() {
    return { latex: { default: '' }, display: { default: false } };
  },
  // Only reached by copy and paste inside the editor; the stored value
  // is written by joinMathText, never from this HTML.
  parseHTML() {
    return [{ tag: 'span[data-field-math]' }];
  },
  renderHTML({ node }) {
    const latex = String(node.attrs.latex ?? '');
    return ['span', { 'data-field-math': '' }, node.attrs.display ? `\\[${latex}\\]` : `\\(${latex}\\)`];
  },
  addNodeView() {
    return ReactNodeViewRenderer(FieldMathView);
  },
  // Enter on a selected equation opens it, ahead of the one-line
  // field's Enter rule.
  priority: 101,
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type.name !== this.name) return false;
        this.options.open({
          pos: selection.from,
          latex: String(selection.node.attrs.latex ?? ''),
          display: Boolean(selection.node.attrs.display),
        });
        return true;
      },
    };
  },
});

// A one-line field (an answer choice) has no line breaks.
const SingleLine = Extension.create({
  name: 'singleLine',
  addKeyboardShortcuts() {
    return { Enter: () => true, 'Shift-Enter': () => true, 'Mod-Enter': () => true };
  },
});

// ── Stored string ⇄ editor document ──────────────────────────────────

function linesToContent(lines: MathTextLine[]): JSONContent[] {
  return lines.map((line) => ({
    type: 'paragraph',
    content: line.length
      ? line.map((piece) =>
          piece.kind === 'text'
            ? { type: 'text', text: piece.text }
            : { type: 'fieldMath', attrs: { latex: piece.latex, display: piece.display } },
        )
      : undefined,
  }));
}

function toDoc(value: string): JSONContent {
  return { type: 'doc', content: linesToContent(splitMathText(value)) };
}

function fromDoc(editor: Editor): string {
  const lines: MathTextLine[] = [];
  editor.state.doc.forEach((paragraph) => {
    const line: MathTextLine = [];
    paragraph.forEach((child) => {
      if (child.isText) line.push({ kind: 'text', text: child.text ?? '' });
      else if (child.type.name === 'fieldMath') {
        line.push({ kind: 'math', latex: String(child.attrs.latex ?? ''), display: Boolean(child.attrs.display) });
      }
    });
    lines.push(line);
  });
  return joinMathText(lines);
}

// ── Field ────────────────────────────────────────────────────────────

function MathTextBox({
  label,
  value,
  onChange,
  rows = 3,
  hint,
  placeholder,
  required,
  multiline,
}: Props & { multiline: boolean }) {
  const labelId = useId();
  const [popover, setPopover] = useState<Popover | null>(null);
  // The equation being typed in the box; null until the author types,
  // so an untouched box keeps the equation it opened with.
  const draft = useRef<string | null>(null);
  const text = value ?? '';

  // The last value this field reported, so a change from outside (an
  // undo, an assist fill-in) is told apart from the author's typing.
  const emitted = useRef(text);
  // Whether the author has put the cursor in the field yet. Until they
  // have, an inserted equation goes at the end rather than the start.
  const placedCursor = useRef(false);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });


  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bold: false,
        bulletList: false,
        code: false,
        codeBlock: false,
        dropcursor: false,
        gapcursor: false,
        hardBreak: false,
        heading: false,
        horizontalRule: false,
        italic: false,
        listItem: false,
        listKeymap: false,
        link: false,
        orderedList: false,
        strike: false,
        underline: false,
        trailingNode: false,
      }),
      FieldMath.configure({ open: setPopover }),
      ...(multiline ? [] : [SingleLine]),
    ],
    content: toDoc(text),
    editorProps: {
      attributes: {
        role: 'textbox',
        'aria-labelledby': labelId,
        'aria-multiline': multiline ? 'true' : 'false',
        ...(required ? { 'aria-required': 'true' } : {}),
        class: m.editable,
      },
      // Pasted text keeps its equations: \( … \) in the clipboard comes
      // in drawn as math, and a one-line field joins pasted lines.
      handleClickOn: (_view, _pos, node, nodePos) => {
        if (node.type.name !== 'fieldMath') return false;
        setPopover({ pos: nodePos, latex: String(node.attrs.latex ?? ''), display: Boolean(node.attrs.display) });
        return true;
      },
      handlePaste: (view, event) => {
        const pasted = event.clipboardData?.getData('text/plain');
        if (!pasted) return false;
        const source = multiline ? pasted.replace(/\r\n?/g, '\n') : pasted.replace(/\s*[\r\n]+\s*/g, ' ');
        const { schema } = view.state;
        const paragraphs = linesToContent(splitMathText(source)).map((p) => schema.nodeFromJSON(p));
        // Open on both sides, so the first and last pasted lines join
        // the line the cursor is on.
        const slice = new Slice(Fragment.fromArray(paragraphs), 1, 1);
        view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
        return true;
      },
    },
    onFocus: () => {
      placedCursor.current = true;
    },
    onUpdate: ({ editor: ed }) => {
      const next = fromDoc(ed);
      if (next === emitted.current) return;
      emitted.current = next;
      onChangeRef.current(next);
    },
  });

  useEffect(() => {
    if (!editor || text === emitted.current) return;
    emitted.current = text;
    editor.commands.setContent(toDoc(text), { emitUpdate: false });
  }, [editor, text]);

  function openInsert(display: boolean) {
    draft.current = null;
    setPopover({ pos: null, latex: '', display });
  }

  function closePopover() {
    draft.current = null;
    setPopover(null);
    editor?.commands.focus();
  }

  // Enter passes the box's current value: MathLive can report the last
  // keystroke after the keydown, so the draft may lag by a character.
  function confirm(fromBox?: string) {
    const latex = (fromBox ?? draft.current ?? popover?.latex ?? '').trim();
    draft.current = null;
    if (!editor || !popover || !latex) {
      closePopover();
      return;
    }
    if (popover.pos == null) {
      editor
        .chain()
        .focus(placedCursor.current ? undefined : 'end')
        .insertContent({ type: 'fieldMath', attrs: { latex, display: popover.display } })
        .run();
    } else {
      const pos = popover.pos;
      editor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setNodeAttribute(pos, 'latex', latex);
          return true;
        })
        .run();
    }
    setPopover(null);
  }

  const empty = text === '';
  const minHeight = multiline ? `calc(${rows} * 1.5em + 16px)` : undefined;

  return (
    <div className={f.label}>
      <span className={m.labelRow}>
        <span id={labelId} className={f.labelText} onClick={() => editor?.commands.focus()}>
          {label}
          {required ? ' *' : ''}
        </span>
        <span className={m.controls}>
          <button
            type="button"
            className={m.miniBtn}
            title="Insert an equation in the line"
            aria-label={`Insert an equation in ${label}`}
            onClick={() => openInsert(false)}
          >
            √x
          </button>
          <button
            type="button"
            className={m.miniBtn}
            title="Insert an equation on its own line"
            aria-label={`Insert an equation on its own line in ${label}`}
            onClick={() => openInsert(true)}
          >
            √x⏎
          </button>
        </span>
      </span>
      <div className={`${f.input} ${m.box}`} style={{ minHeight }}>
        {editor ? <EditorContent editor={editor} /> : <div className={m.editable}>{text}</div>}
        {empty && placeholder ? (
          <span className={m.placeholder} aria-hidden="true">
            {placeholder}
          </span>
        ) : null}
      </div>
      {popover ? (
        <div className={m.popover} role="group" aria-label={popover.pos == null ? 'Insert an equation' : 'Change the equation'}>
          <span className={m.popoverLabel}>
            {popover.pos == null ? 'Insert' : 'Change'} {popover.display ? 'equation on its own line' : 'equation'}
          </span>
          <MathField
            value={popover.latex}
            onChange={(v: string) => {
              draft.current = v;
            }}
            onEnter={(v: string) => confirm(v)}
            onEscape={closePopover}
          />
          <div className={m.popoverBtns}>
            <button type="button" className={`${m.miniBtn} ${m.primary}`} onClick={() => confirm()}>
              {popover.pos == null ? 'Insert' : 'Update'}
            </button>
            <button type="button" className={m.miniBtn} onClick={closePopover}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {hint ? (
        <span className={f.muted} style={{ fontSize: 11 }}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

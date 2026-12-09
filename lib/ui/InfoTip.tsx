'use client';

// InfoTip — a small "?" button that holds explanatory text (survey
// 2026-12). Long "how to read this" paragraphs inside features made
// pages read as walls of text; they move here instead.
//
// Opens on mouse hover, on keyboard focus and on tap/click (a click
// pins it open until the next click, Escape or a click outside). The
// text is always in the DOM and wired with aria-describedby, so screen
// readers announce it with the button.
//
// Keep warnings and anything people must read before acting OUT of
// an InfoTip: hidden text is for explanation, not consequences.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import s from './InfoTip.module.css';

export function InfoTip({
  label,
  children,
  align = 'start',
}: {
  /** What the tip explains, for the button's accessible name ("About <label>"). */
  label: string;
  children: ReactNode;
  /** Which edge of the button the card lines up with. Use 'end' near the right edge. */
  align?: 'start' | 'end';
}) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const open = hover || focus || pinned;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setPinned(false);
        setHover(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setHover(false);
        setFocus(false);
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span
      ref={ref}
      className={s.wrap}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setHover(true); }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setHover(false); }}
    >
      <button
        type="button"
        className={`${s.btn} ${open ? s.btnOpen : ''}`}
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-describedby={id}
        onClick={() => setPinned((p) => !p)}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) setFocus(true); }}
        onBlur={() => { setFocus(false); }}
      >
        ?
      </button>
      <span id={id} role="tooltip" className={`${s.card} ${align === 'end' ? s.alignEnd : ''} ${open ? s.open : ''}`}>
        {children}
      </span>
    </span>
  );
}

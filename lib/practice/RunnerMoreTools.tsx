'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import s from './PracticeInteractive.module.css';

interface RunnerMoreToolsProps {
  /** Toolbar controls revealed by the "More" trigger. */
  children: ReactNode;
}

export function RunnerMoreTools({ children }: RunnerMoreToolsProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function dismissOutside(event: Event) {
      // Pointer and focus events target elements in practice; `closest?.`
      // below still tolerates a non-Element target.
      const target = event.target as Element;
      if (root.current?.contains(target)) return;
      // The notes editor mounts its math keyboard outside the toolbar.
      if (target.closest?.('math-field, math-virtual-keyboard, [class*="ML__"], dialog[open]')) return;
      setOpen(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (root.current?.querySelector('[role="dialog"]:not([aria-hidden="true"]), dialog[open]')) return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [open]);

  return (
    <div ref={root} className={s.toolsWrap}>
      <button ref={trigger} type="button" className={s.moreBtn} aria-label="More tools"
        aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
        </svg>
        <span>More</span>
      </button>
      <div id={id} className={s.toolsMenu} data-open={open} role="group" aria-label="More tools">
        {children}
      </div>
    </div>
  );
}

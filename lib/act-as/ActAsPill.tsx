'use client';

// Sign in as — the marker itself: a thin stripe along the top of the
// window and a small pill naming who you are signed in as, with Exit.
//
// It floats over the page instead of taking a row of its own, so the
// page underneath is laid out exactly as the target sees it. Because it
// has to appear on every surface — including the test runners, where
// each edge already holds controls — the pill can be dragged out of the
// way; where it was left is remembered for the browser session.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { exitActAs } from './exit-client';
import s from './ActAsPill.module.css';

const POSITION_KEY = 'sw:act-as-pill';
const EDGE = 8;

interface Position {
  x: number;
  y: number;
}

interface ActAsPillProps {
  name: string;
  role: string;
  exitAction: () => Promise<void>;
}

function clamp(pos: Position, el: HTMLElement | null): Position {
  const width = el?.offsetWidth ?? 0;
  const height = el?.offsetHeight ?? 0;
  const maxX = Math.max(EDGE, window.innerWidth - width - EDGE);
  const maxY = Math.max(EDGE, window.innerHeight - height - EDGE);
  return {
    x: Math.min(Math.max(pos.x, EDGE), maxX),
    y: Math.min(Math.max(pos.y, EDGE), maxY),
  };
}

export function ActAsPill({ name, role, exitAction }: ActAsPillProps) {
  const ref = useRef<HTMLDivElement>(null);
  // null = the default spot (top right; centred on a phone — CSS).
  const [position, setPosition] = useState<Position | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const [leaving, setLeaving] = useState(false);

  // Restore after mount; reading storage during render would desync
  // hydration.
  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(POSITION_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<Position>;
      if (typeof saved.x === 'number' && typeof saved.y === 'number') {
        setPosition(clamp({ x: saved.x, y: saved.y }, ref.current));
      }
    } catch {
      // storage unavailable or unreadable — keep the default spot
    }
  }, []);

  // Keep a dragged pill on screen when the window shrinks.
  useEffect(() => {
    function onResize() {
      setPosition((prev) => (prev ? clamp(prev, ref.current) : prev));
    }
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // The Exit button is not a drag handle.
    if ((event.target as HTMLElement).closest('button')) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    drag.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    el.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    setPosition(
      clamp({ x: event.clientX - drag.current.dx, y: event.clientY - drag.current.dy }, ref.current),
    );
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!drag.current) return;
    drag.current = null;
    ref.current?.releasePointerCapture(event.pointerId);
    try {
      if (position) window.sessionStorage.setItem(POSITION_KEY, JSON.stringify(position));
    } catch {
      // the spot just won't survive a reload
    }
  }

  return (
    <>
      <div className={s.stripe} aria-hidden="true" />
      <div
        ref={ref}
        className={position ? `${s.pill} ${s.pillMoved}` : s.pill}
        style={position ? { left: position.x, top: position.y } : undefined}
        role="region"
        aria-label={`Signed in as ${name}`}
        title="Drag to move"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <span className={s.grip} aria-hidden="true" />
        <span className={s.text}>
          Signed in as <strong className={s.name}>{name}</strong>
          <span className={s.role}> · {role}</span>
        </span>
        {/* The action is the no-JavaScript path; with JavaScript the
            submit goes through exitActAs, which also copes with a
            session that has already ended. */}
        <form
          action={exitAction}
          className={s.form}
          onSubmit={(event) => {
            event.preventDefault();
            setLeaving(true);
            void exitActAs();
          }}
        >
          <button type="submit" className={s.exit} disabled={leaving}>
            {leaving ? 'Exiting…' : 'Exit'}
          </button>
        </form>
      </div>
    </>
  );
}

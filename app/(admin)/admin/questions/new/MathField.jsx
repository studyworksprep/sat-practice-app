'use client';

// Visual equation input backed by MathLive's <math-field> web
// component. The admin builds an equation by typing / using the
// MathLive toolbar; the component reports the equation as a LaTeX
// string (MathLive's native value format), which the editor stores
// in a math node's `latex` attribute and the serializer wraps in
// \( … \) / \[ … \].
//
// MathLive registers a custom element and touches `window` /
// `customElements` at import time, so it is loaded lazily inside an
// effect (never during SSR). Until it resolves we render a small
// placeholder.

import { useEffect, useRef, useState } from 'react';

let mathlivePromise = null;
function loadMathlive() {
  if (!mathlivePromise) mathlivePromise = import('mathlive');
  return mathlivePromise;
}

export function MathField({ value, onChange, onEnter, onEscape }) {
  const ref = useRef(null);
  const [ready, setReady] = useState(false);

  // Hosts pass fresh callbacks on every render. They are read through a
  // ref so a parent re-render never re-runs the setup below: that setup
  // used to call focus() again on each re-render, which pulled the
  // cursor back into the equation box whenever anything else on the
  // page changed (typing in another field, an autosave), so the box
  // could not be left while it was open.
  const handlers = useRef({ onChange, onEnter, onEscape });
  useEffect(() => {
    handlers.current = { onChange, onEnter, onEscape };
  });

  useEffect(() => {
    let mounted = true;
    loadMathlive().then(() => { if (mounted) setReady(true); });
    return () => { mounted = false; };
  }, []);

  // Push external value into the field without clobbering an
  // in-progress edit (only write when they actually differ).
  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    if (el.value !== (value ?? '')) el.value = value ?? '';
  }, [value, ready]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !ready) return undefined;
    const onInput = () => handlers.current.onChange?.(el.value);
    const onKeyDown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handlers.current.onEnter?.(el.value);
      } else if (e.key === 'Escape' && handlers.current.onEscape) {
        e.preventDefault();
        handlers.current.onEscape();
      }
    };
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', onKeyDown);
    // Focus the field once, when it first appears, so the author can type.
    el.focus();
    return () => {
      el.removeEventListener('input', onInput);
      el.removeEventListener('keydown', onKeyDown);
    };
  }, [ready]);

  if (!ready) {
    return <span style={{ fontSize: '0.85rem', color: 'var(--color-gray-500)' }}>Loading math editor…</span>;
  }

  return (
    <math-field
      ref={ref}
      style={{
        fontSize: '1.15rem',
        padding: '0.35rem 0.6rem',
        border: '1px solid var(--color-gray-400)',
        borderRadius: 6,
        minWidth: '20rem',
        display: 'block',
        background: 'white',
      }}
    />
  );
}

'use client';

// Sign in as — the button that starts a session. Render it only when
// the page has asked the database (canActAs in ./server.ts) and the
// answer was yes; the action checks again regardless.

import { useActionState } from 'react';
import { Button } from '@/lib/ui/Button';
import { startActAs } from './actions';
import s from './ActAsButton.module.css';

type StartState = { ok: false; error: string } | { ok: true } | null;
type FormAction<S> = (prev: S, fd: FormData) => Promise<S>;

interface ActAsButtonProps {
  targetId: string;
  /** Button text, e.g. "Sign in as Maya". */
  label: string;
  /** Page to come back to on Exit — normally the page this sits on. */
  returnTo: string;
  /** Style hook for page headers that have their own button look.
   *  Without it the shared small secondary Button is used. */
  className?: string;
}

export function ActAsButton({ targetId, label, returnTo, className }: ActAsButtonProps) {
  const [state, formAction, pending] = useActionState<StartState, FormData>(
    startActAs as unknown as FormAction<StartState>,
    null,
  );
  const title = 'See and use the app as they do. Exit from the bar at the top of the screen.';

  return (
    <form action={formAction} className={s.form}>
      <input type="hidden" name="target_id" value={targetId} />
      <input type="hidden" name="return_to" value={returnTo} />
      {className ? (
        <button type="submit" className={`${className} ${s.plain}`} disabled={pending} title={title}>
          {pending ? 'Signing in…' : label}
        </button>
      ) : (
        <Button type="submit" variant="secondary" size="sm" disabled={pending} title={title}>
          {pending ? 'Signing in…' : label}
        </Button>
      )}
      {state?.ok === false && !pending && (
        <span className={s.error} role="alert">
          {state.error}
        </span>
      )}
    </form>
  );
}

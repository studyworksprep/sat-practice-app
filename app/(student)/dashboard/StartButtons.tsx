// Dashboard · the two buttons that need to know a request is in flight.
//
// Starting work from the dashboard posts a Server Action and then
// redirects into the runner. Without a pending state the button looks
// dead for as long as that takes, and a second tap starts a second
// request. Both islands are as small as they can be: the cards around
// them stay Server Components.

'use client';

import { useActionState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';

type StartState = { ok: boolean; error?: string } | null | undefined;
type StartAction = (prev: StartState, formData: FormData) => Promise<StartState>;

/** One-step start for a tutor-assigned question set. The action opens
 *  the student's unfinished session for the assignment if there is one,
 *  otherwise creates it, and redirects into the runner either way. */
export function StartAssignmentForm({
  action,
  assignmentId,
  label,
  buttonClassName,
  errorClassName,
  ariaLabel,
}: {
  action: StartAction;
  assignmentId: string;
  label: string;
  buttonClassName: string;
  errorClassName: string;
  ariaLabel?: string;
}) {
  const [state, submit, pending] = useActionState(action, null);
  return (
    <form action={submit}>
      <input type="hidden" name="assignment_id" value={assignmentId} />
      <button
        type="submit"
        className={buttonClassName}
        disabled={pending}
        aria-busy={pending}
        aria-label={pending ? undefined : ariaLabel}
      >
        {pending ? 'Starting…' : label}
      </button>
      {state && !state.ok && (
        <p role="alert" className={errorClassName}>
          {state.error}
        </p>
      )}
    </form>
  );
}

/** Submit button for a plain `<form action>` (the Study Plan's Start and
 *  Mark done), showing that the post is under way. */
export function PendingButton({
  className,
  pendingLabel = 'Starting…',
  children,
}: {
  className: string;
  pendingLabel?: string;
  children: ReactNode;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}

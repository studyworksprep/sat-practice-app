'use client';

// Sign in as — leaving a session from the browser.
//
// Normally endActAs() ends the session and redirects back to where it
// started. But the session may already be over when Exit is clicked
// (two hours passed, or it was ended elsewhere): the proxy then
// refuses the request and drops the cookie, and the action call
// rejects. The staff member is already themselves again at that
// point, so send them to their own side of the app instead of
// showing an error.

import { unstable_rethrow } from 'next/navigation';
import { endActAs } from './actions';

/**
 * Is this rejection Next's own control flow rather than a failure? A
 * Server Action that redirects rejects its promise with a redirect
 * error and then navigates; unstable_rethrow is the public way to tell
 * those apart (it throws for them and returns for everything else).
 */
function isNextNavigation(error: unknown): boolean {
  try {
    unstable_rethrow(error);
    return false;
  } catch {
    return true;
  }
}

export async function exitActAs(): Promise<void> {
  try {
    await endActAs();
  } catch (error) {
    // The redirect back to the starting page: Next is already on it.
    if (isNextNavigation(error)) return;
    // /tutor/dashboard takes every role that can start a session. A
    // full page load on purpose: everything on screen was rendered as
    // the other person, so nothing cached client-side may survive.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/tutor/dashboard');
  }
}

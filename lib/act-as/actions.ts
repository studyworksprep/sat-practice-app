// Sign in as — start and exit (see ./core.ts for the design).
//
//   startActAs  a tutor, manager, or admin begins using the app as
//               someone they supervise. Needs the service role for one
//               thing: minting the target's session (auth.admin). The
//               permission rule itself is the database's can_act_as().
//   endActAs    leave the session and go back to the page it started
//               from.
//
// Minting uses the same mechanism as the marketing demo sign-in
// (app/auth/demo/[persona]/route.js): an admin-generated magic-link
// token, verified server-side. Two side effects on the target's auth
// record follow from that and cannot be avoided: `last_sign_in_at`
// moves, and a "Forgot password?" link the target has not clicked yet
// stops working (the token slot is shared). The admin Login section
// marks sign-ins that were staff sessions; see docs/runbook.md.

'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requireServiceRole, requireUser, type ServiceRoleContext } from '@/lib/api/auth';
import { logger } from '@/lib/api/logger';
import { rateLimit } from '@/lib/api/rateLimit';
import { actionFail, ApiError } from '@/lib/api/response';
import type { ActionResult } from '@/lib/types';
import {
  ACT_AS_COOKIE,
  ACT_AS_TTL_SECONDS,
  SessionCookieJar,
  actAsHomePath,
  formatActAsCookie,
  isUuid,
  newActAsSecret,
  parseActAsCookie,
  safeReturnPath,
  sealSession,
  sha256Hex,
} from './core';
import { createJarClient } from './overlay';

const ACTOR_ROLES = ['teacher', 'manager', 'admin'] as const;

/**
 * Start a session as `target_id`. On success this never returns: it
 * sets the `sw-act-as` cookie and redirects to the target's home.
 * Form: target_id, return_to (the page to come back to on Exit).
 */
export async function startActAs(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const targetId = formData.get('target_id');
  if (!isUuid(targetId)) return actionFail('target_id required');
  const returnPath = safeReturnPath(formData.get('return_to'));

  let ctx: ServiceRoleContext;
  try {
    ctx = await requireServiceRole(`act-as: start a session as user ${targetId}`, {
      allowedRoles: ACTOR_ROLES,
    });
  } catch (e) {
    if (e instanceof ApiError) return e.toActionResult();
    return actionFail('Unexpected error');
  }
  // One level only: a manager acting as a tutor does not go on to act
  // as that tutor's student. They can do that directly as themselves.
  if (ctx.actingAs) return actionFail('Exit the current sign-in-as session first.');

  const rl = await rateLimit(`act-as-start:${ctx.user.id}`, { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return actionFail('Too many sign-in-as attempts in a minute. Wait and try again.');

  // The rule lives in the database, asked as the caller: admin ->
  // anyone, manager -> their tutors and those tutors' students,
  // tutor -> their students. Checked before anything is minted, and
  // again inside act_as_begin.
  const { data: allowed, error: ruleErr } = await ctx.supabase.rpc('can_act_as', {
    p_target: targetId,
  });
  if (ruleErr) return actionFail(`Could not check permission: ${ruleErr.message}`);
  if (allowed !== true) return actionFail('You can’t sign in as this user.');

  // The login address is the auth account's, which can differ from
  // profiles.email (the profile form edits only the latter).
  const { data: authData, error: authErr } = await ctx.service.auth.admin.getUserById(targetId);
  const authUser = authData?.user;
  if (authErr || !authUser) {
    return actionFail(`Could not read the login account: ${authErr?.message ?? 'not found'}`);
  }
  if (!authUser.email) return actionFail('This account has no login email.');
  if (!authUser.email_confirmed_at) {
    // Verifying a token would confirm the address on their behalf.
    return actionFail(
      'This account has not confirmed its email yet. Signing in as it would confirm the email for them, so it is not allowed.',
    );
  }
  const bannedUntil = (authUser as { banned_until?: string | null }).banned_until;
  if (bannedUntil && new Date(bannedUntil).getTime() > Date.now()) {
    return actionFail('This account is deactivated.');
  }

  const { data: link, error: linkErr } = await ctx.service.auth.admin.generateLink({
    type: 'magiclink',
    email: authUser.email,
  });
  const tokenHash = link?.properties?.hashed_token;
  if (linkErr || !tokenHash) {
    return actionFail(`Could not start the session: ${linkErr?.message ?? 'no token'}`);
  }

  // The target's session is written into this jar and from there into
  // the database. It never touches this response's cookies.
  const jar = new SessionCookieJar();
  const targetClient = createJarClient(jar);
  const { data: otp, error: otpErr } = await targetClient.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'email',
  });
  if (otpErr || !otp?.user) {
    return actionFail(`Could not start the session: ${otpErr?.message ?? 'verification failed'}`);
  }
  const discardSession = async () => {
    try {
      await targetClient.auth.signOut({ scope: 'local' });
    } catch {
      // The session is unreachable either way once the jar is dropped.
    }
  };
  if (otp.user.id !== targetId || jar.size === 0) {
    await discardSession();
    return actionFail('Could not start the session.');
  }

  // Stored sealed: opening it takes this secret (which only the cookie
  // will hold; the database gets its hash) and the server key.
  const secret = newActAsSecret();
  const serverSecret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serverSecret) {
    await discardSession();
    return actionFail('Could not start the session: the server has no key to protect it with.');
  }
  const { data: sessionId, error: beginErr } = await ctx.supabase.rpc('act_as_begin', {
    p_target: targetId,
    p_secret_hash: await sha256Hex(secret),
    p_session_cookies: [await sealSession(jar.toJSON(), secret, serverSecret)],
    p_return_path: returnPath ?? undefined,
  });
  if (beginErr || !isUuid(sessionId)) {
    await discardSession();
    return actionFail(`Could not start the session: ${beginErr?.message ?? 'not recorded'}`);
  }

  const cookieStore = await cookies();
  cookieStore.set(ACT_AS_COOKIE, formatActAsCookie(sessionId, secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: ACT_AS_TTL_SECONDS,
  });

  const targetRole =
    typeof otp.user.app_metadata?.role === 'string' ? otp.user.app_metadata.role : null;
  logger.info(
    {
      event: 'act_as_started',
      session_id: sessionId,
      actor_id: ctx.user.id,
      actor_role: ctx.profile.role,
      target_id: targetId,
      target_role: targetRole,
    },
    'act_as_started',
  );

  redirect(actAsHomePath(targetRole));
}

/**
 * Leave the session: end it in the database, revoke the target session
 * that was minted for it, drop the cookie, and go back to where it
 * started. Safe to call when no session is active.
 */
export async function endActAs(): Promise<void> {
  const cookieStore = await cookies();
  const parsed = parseActAsCookie(cookieStore.get(ACT_AS_COOKIE)?.value);
  let returnPath: string | null = null;

  if (parsed) {
    try {
      // Inside a session this request runs as the target (the proxy
      // swapped their session in); act_as_end accepts either party.
      const ctx = await requireUser();
      const { data } = await ctx.supabase.rpc('act_as_end', {
        p_id: parsed.id,
        p_secret: parsed.secret,
        p_reason: 'exit',
      });
      returnPath = safeReturnPath(data);
      if (ctx.actingAs) {
        logger.info(
          {
            event: 'act_as_ended',
            session_id: parsed.id,
            actor_id: ctx.actingAs.actorId,
            target_id: ctx.user.id,
          },
          'act_as_ended',
        );
        // Revoke the minted session. Only when the swap is in effect:
        // otherwise this client is the staff member's own, and this
        // would sign THEM out. (While it is in effect, the server
        // client drops the cookie-clearing that follows — see
        // lib/supabase/server.ts — so their browser is untouched.)
        await ctx.supabase.auth.signOut({ scope: 'local' });
      }
    } catch {
      // Still drop the cookie below.
    }
  }

  cookieStore.delete(ACT_AS_COOKIE);
  // /tutor/dashboard takes every role that can start a session.
  redirect(returnPath ?? '/tutor/dashboard');
}

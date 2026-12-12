'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { Database } from '@/lib/types/database';
import { requireUser } from '@/lib/api/auth';
import { invalidatePracticeTests } from './invalidate';
import { actSessionClock, pauseActClock, resumeActClock } from './act-session-clock';

type SessionUpdate = Database['public']['Tables']['practice_sessions']['Update'];

async function loadActSession(sessionId: string) {
  const { supabase, user } = await requireUser();
  const { data: session, error } = await supabase.from('practice_sessions')
    .select('id, test_type, filter_criteria, current_position, question_ids, expires_at')
    .eq('id', sessionId)
    .eq('user_id', user.id)
    .eq('status', 'in_progress')
    .maybeSingle();
  if (error) throw new Error('Could not load the ACT section.');
  const clock = actSessionClock(session?.test_type, session?.filter_criteria);
  if (!session || !clock) return null;
  // Only one tab can change this clock generation. Saving the cursor with the
  // pause in one write also prevents a pending question prefetch from moving it.
  const write = (values: SessionUpdate) => supabase.from('practice_sessions')
    .update(values)
    .eq('id', sessionId)
    .eq('user_id', user.id)
    .eq('status', 'in_progress')
    .eq('filter_criteria', JSON.stringify(clock))
    .select('id')
    .maybeSingle();
  return { session, clock, write };
}

export async function pauseActSession(sessionId: string, position: number, version: string) {
  const context = await loadActSession(sessionId);
  if (!context) return { ok: false, error: 'This section is no longer in progress.' };
  const { session, clock, write } = context;
  if ((clock.clockVersion ?? '') !== version) {
    return { ok: false, error: 'This section was resumed elsewhere. Refresh to see its current time.' };
  }
  if (clock.pausedAt) return { ok: true };
  if (!Array.isArray(session.question_ids) || !Number.isInteger(position)
    || position < 0 || position >= session.question_ids.length) {
    return { ok: false, error: 'Could not save this question position.' };
  }
  const now = Date.now();
  const paused = pauseActClock(clock, now);
  if (!paused) return { ok: false, expired: true, error: 'Time is up for this section.' };
  const { data, error } = await write({
    current_position: position,
    filter_criteria: paused,
    last_activity_at: new Date(now).toISOString(),
  });
  if (error || !data) return { ok: false, error: 'Could not confirm the pause. Refresh and try again.' };
  invalidatePracticeTests();
  revalidatePath(`/practice/s/${sessionId}/${position}`);
  return { ok: true };
}

export async function resumeActSession(sessionId: string, pausedAt: string) {
  const context = await loadActSession(sessionId);
  if (!context) return { ok: false, error: 'This section is no longer in progress.' };
  const { session, clock, write } = context;
  const href = `/practice/s/${sessionId}/${session.current_position ?? 0}`;
  if (clock.pausedAt) {
    if (clock.pausedAt !== pausedAt) return { ok: false, error: 'The pause has changed. Refresh to continue.' };
    const now = Date.now();
    const pausedFor = Math.max(0, now - Date.parse(pausedAt));
    const { data, error } = await write({
      filter_criteria: resumeActClock(clock, now),
      last_activity_at: new Date(now).toISOString(),
      expires_at: new Date(Date.parse(session.expires_at) + pausedFor).toISOString(),
    });
    if (error || !data) return { ok: false, error: 'Could not confirm the resume. Refresh and try again.' };
    invalidatePracticeTests();
  }
  revalidatePath(href);
  redirect(href);
}

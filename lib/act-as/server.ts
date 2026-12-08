// Sign in as — server-side reads for pages (see ./core.ts).

import { headers } from 'next/headers';
import type { TypedSupabaseClient } from '@/lib/supabase/server';
import { ACT_AS_ACTOR_HEADER } from './core';

/**
 * Should this page offer "Sign in as" for `targetId`? Asks the
 * database's can_act_as() as the caller. Any failure reads as "no" —
 * including an environment where the migration has not been applied
 * yet — so the button simply does not render. Also "no" inside a
 * session: sessions do not nest (a manager acting as a tutor would
 * otherwise be offered that tutor's students).
 */
export async function canActAs(
  supabase: TypedSupabaseClient,
  targetId: string,
): Promise<boolean> {
  try {
    if ((await headers()).has(ACT_AS_ACTOR_HEADER)) return false;
    const { data, error } = await supabase.rpc('can_act_as', { p_target: targetId });
    return !error && data === true;
  } catch {
    return false;
  }
}

export interface ActAsHistoryEntry {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  startedAt: string;
  endedAt: string | null;
  endReason: string | null;
  /** Not ended and inside its two hours when this was read. A row can
   *  also be open on paper but past its time: abandoned, never resolved. */
  inProgress: boolean;
}

/**
 * Recent sessions in which someone signed in as `targetId`, newest
 * first. Admin-only by RLS; anyone else (or a failed read) gets [].
 */
export async function loadActAsHistory(
  supabase: TypedSupabaseClient,
  targetId: string,
  limit = 10,
): Promise<ActAsHistoryEntry[]> {
  // Explicit columns: the grant on this table covers only these, so
  // `select *` would be refused.
  const { data: rows, error } = await supabase
    .from('act_as_sessions')
    .select('id, actor_id, actor_role, started_at, ended_at, expires_at, end_reason')
    .eq('target_id', targetId)
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error || !rows || rows.length === 0) return [];

  const actorIds = [...new Set(rows.map((r) => r.actor_id))];
  const { data: actors } = await supabase
    .from('profiles')
    .select('id, first_name, last_name, email')
    .in('id', actorIds);
  const names = new Map(
    (actors ?? []).map((a) => [
      a.id,
      [a.first_name, a.last_name].filter(Boolean).join(' ') || a.email || 'Unknown',
    ]),
  );

  const now = Date.now();
  return rows.map((r) => ({
    id: r.id,
    actorId: r.actor_id,
    actorName: names.get(r.actor_id) ?? 'Unknown',
    actorRole: r.actor_role,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    endReason: r.end_reason,
    inProgress: r.ended_at == null && new Date(r.expires_at).getTime() > now,
  }));
}

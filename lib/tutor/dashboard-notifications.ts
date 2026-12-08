import type { TypedSupabaseClient } from '@/lib/supabase/server';

export type TutorNotificationKind = 'student' | 'assignment';

export interface TutorNotification {
  kind: TutorNotificationKind;
  subject_id: string;
  occurred_at: string;
  label: string;
}

export function isTutorNotificationKind(kind: unknown): kind is TutorNotificationKind {
  return kind === 'student' || kind === 'assignment';
}

export function tutorNotificationHref(kind: TutorNotificationKind, subjectId: string): string {
  return kind === 'student' ? `/tutor/students/${subjectId}` : `/tutor/training/assignments/${subjectId}`;
}

export async function loadTutorNotifications(supabase: TypedSupabaseClient): Promise<TutorNotification[]> {
  const { data, error } = await supabase.rpc('get_tutor_dashboard_notifications');
  if (error) throw error;

  return (data ?? []).flatMap((row) =>
    isTutorNotificationKind(row.kind) ? [{ ...row, kind: row.kind }] : [],
  );
}

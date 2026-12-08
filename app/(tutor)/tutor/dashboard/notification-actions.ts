'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireRole } from '@/lib/api/auth';
import { isUuid } from '@/lib/act-as/core';
import { isTutorNotificationKind, tutorNotificationHref } from '@/lib/tutor/dashboard-notifications';

export async function openTutorNotification(
  _previous: { error: string } | null,
  formData: FormData,
) {
  const { user, profile, supabase, actingAs } = await requireRole(['teacher', 'manager', 'admin']);
  const kind = formData.get('kind');
  const subjectId = formData.get('subject_id');
  const occurredAt = formData.get('occurred_at');

  if (!isTutorNotificationKind(kind) || typeof subjectId !== 'string' || !isUuid(subjectId)
    || typeof occurredAt !== 'string' || !Number.isFinite(Date.parse(occurredAt))) {
    return { error: 'This notification could not be opened. Refresh the dashboard and try again.' };
  }

  if (!profile.is_demo && !actingAs) {
    const { error } = await supabase.from('tutor_notification_reads').upsert({
      tutor_id: user.id,
      kind,
      subject_id: subjectId,
      occurred_at: occurredAt,
    }, {
      onConflict: 'tutor_id,kind,subject_id,occurred_at',
      ignoreDuplicates: true,
    });

    if (error) return { error: 'This notification could not be cleared. Try opening it again.' };

    revalidatePath('/tutor/dashboard');
  }

  redirect(tutorNotificationHref(kind, subjectId));
}

import 'server-only';
import { isOutsideTeacher, requireServiceRole, type AuthContext } from '@/lib/api/auth';
import { publicationFor, revisionLessonId, type Publication, type RevisionRef } from './revision-history';

// Only pass rows already loaded under the caller's revision policies.
// Review history itself is admin-only. An internal author needs the latest
// release marker even if a different author published the replacement.
export async function loadPublications(ctx: AuthContext, rows: RevisionRef[]) {
  const results = new Map<string, Publication>();
  const { profile, user } = ctx;
  if (profile.is_demo || isOutsideTeacher(profile) ||
      !['teacher', 'manager', 'admin'].includes(profile.role)) return results;
  const approved = rows.filter(row => row.state === 'approved' &&
    (profile.role === 'admin' || row.owner_id === user.id));
  const ids = [...new Set(approved.map(revisionLessonId).filter((id): id is string => !!id))];
  if (!ids.length) return results;
  const db = profile.role === 'admin' ? ctx.supabase : (await requireServiceRole(
    'lesson: check latest release markers for the author’s approved revisions',
    { allowedRoles: ['manager', 'teacher'] },
  )).service;

  // Only read the release ID and date for visible lessons, never snapshots,
  // student progress, other authors' submissions or their identities.
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const { data, error } = await db.from('lessons')
      .select('id,updated_at,history:lesson_publication_history(revision_id,created_at)')
      .in('id', batch).eq('status', 'published').eq('visibility', 'shared')
      .order('created_at', { referencedTable: 'history', ascending: false })
      .limit(1, { referencedTable: 'history' });
    // Never imply an edition was retired when its status couldn't be read.
    if (error || !data) continue;
    const live = new Map(data.map(lesson => [lesson.id, lesson]));
    const requested = new Set(batch);
    for (const row of approved) {
      if (requested.has(revisionLessonId(row) ?? '')) results.set(row.id, publicationFor(row, live));
    }
  }
  return results;
}

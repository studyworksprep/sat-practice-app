// Service access is confined to disposable setup, direct outcome checks and cleanup.
// The app only receives normal logins. Never borrow the persistent seed rosters.
import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';

const DEVELOPMENT = 'https://ikzhizgsawzjpuuznfid.supabase.co';
const SAT_TEST = 'c0000001-0000-0000-0000-000000000001';
export const QUESTION = 'a0000001-0000-0000-0000-000000000001';

export function delegationFixture(baseURL: string | undefined) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!baseURL || !['localhost', '127.0.0.1'].includes(new URL(baseURL).hostname)
      || process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== DEVELOPMENT || !key) {
    throw new Error('Delegation fixtures require a local app and the seeded development project.');
  }
  const db = createClient(DEVELOPMENT, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const users: string[] = [];
  const attempts: string[] = [];

  async function person(role: 'manager' | 'teacher' | 'student') {
    const email = `roster-${randomUUID()}@test.studyworks`;
    const password = randomUUID() + 'Q9!';
    const { data, error } = await db.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { user_type: role === 'student' ? 'student' : 'teacher' },
    });
    if (error) throw error;
    const id = data.user.id;
    users.push(id);
    await db.from('profiles').update({
      role, first_name: 'Test', last_name: role, is_active: true,
      subscription_exempt: true, welcome_email_sent_at: new Date().toISOString(),
    }).eq('id', id).select('id').single().throwOnError();
    if (role === 'student') {
      // Preserve the student's own subscription eligibility independently
      // of staff visibility. A plain roster link does not grant a plan.
      await db.from('entitlements').insert({
        user_id: id, plan: 'full', source: 'manual', status: 'active',
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        note: 'Temporary delegated-session browser fixture',
      }).throwOnError();
      const { data } = await db.rpc('has_plan', { p_user: id, p_min_plan: 'full' }).throwOnError();
      if (data !== true) throw new Error('Synthetic student needs an active full plan');
    }
    return { id, email, password };
  }

  async function report(student: string, score: number) {
    const id = randomUUID();
    const now = new Date().toISOString();
    await db.from('practice_test_attempts_v2').insert({
      id, user_id: student, practice_test_id: SAT_TEST, status: 'completed',
      source: 'app', started_at: now, finished_at: now, composite_score: score,
      rw_scaled: 660, math_scaled: score - 660,
    }).throwOnError();
    attempts.push(id);
    return { id, score, path: `/tutor/students/${student}/tests/${id}/results` };
  }

  async function setup() {
    const manager = await person('manager');
    const tutor = await person('teacher');
    const colleague = await person('teacher');
    const student = await person('student');
    const other = await person('student');
    await db.from('manager_teacher_assignments')
      .insert({ manager_id: manager.id, teacher_id: tutor.id }).throwOnError();
    await db.from('teacher_student_assignments').insert([
      { teacher_id: tutor.id, student_id: student.id },
      { teacher_id: colleague.id, student_id: student.id },
      { teacher_id: colleague.id, student_id: other.id },
    ]).throwOnError();
    const own = await report(student.id, 1340);
    const outside = await report(other.id, 1420);
    return { manager, tutor, colleague, student, other, own, outside };
  }

  async function removeManager(manager: string, tutor: string) {
    await db.from('manager_teacher_assignments').delete()
      .eq('manager_id', manager).eq('teacher_id', tutor).select('teacher_id').single().throwOnError();
  }

  async function removeTutor(tutor: string, student: string) {
    await db.from('teacher_student_assignments').delete()
      .eq('teacher_id', tutor).eq('student_id', student).select('student_id').single().throwOnError();
  }

  async function notes() {
    const { data } = await db.from('question_error_notes').select('user_id, body')
      .eq('question_id', QUESTION).in('user_id', users).throwOnError();
    return data;
  }

  async function audit(actor: string, student: string) {
    const { data } = await db.from('act_as_sessions').select('end_reason, ended_at')
      .eq('actor_id', actor).eq('target_id', student).single().throwOnError();
    return data;
  }

  async function cleanup() {
    const errors: unknown[] = [];
    // Attempts have no user FK. Profiles, notes, entitlements, sessions and links
    // cascade on removal of these fresh auth identities.
    if (attempts.length) {
      try {
        await db.from('practice_test_attempts_v2').delete()
          .in('id', attempts).in('user_id', users).throwOnError();
      } catch (e) { errors.push(e); }
    }
    for (const id of users.reverse()) {
      try {
        const { error } = await db.auth.admin.deleteUser(id);
        if (error) errors.push(error);
      } catch (e) { errors.push(e); }
    }
    if (errors.length) throw new AggregateError(errors, 'Delegation fixture cleanup failed');
  }

  return { setup, removeManager, removeTutor, notes, audit, cleanup };
}

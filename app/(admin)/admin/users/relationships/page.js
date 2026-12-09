// Admin users → Relationships. Bulk-wiring page for the assignment
// hierarchy: pick any teacher + any student (or any manager + any
// teacher) and connect them. The user-detail page covers the
// per-person workflow; this is the bulk view.
//
// Server Component shell. Add forms post directly to Server Actions;
// remove buttons same. No client island.

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/api/auth';
import { UsersNav } from '../UsersNav';
import { Button } from '@/lib/ui/Button';
import { Table, Th, Td } from '@/lib/ui/Table';
import {
  assignTeacherStudent,
  unassignTeacherStudent,
  assignManagerTeacher,
  unassignManagerTeacher,
} from '../[userId]/actions';
import a from '../../../admin.module.css';
import { BackLink } from '@/lib/ui/ActionLink';

export const dynamic = 'force-dynamic';

export default async function AdminUserRelationshipsPage() {
  const { profile, supabase } = await requireUser();

  if (profile.role !== 'admin') {
    if (profile.role === 'teacher' || profile.role === 'manager') redirect('/tutor/dashboard');
    if (profile.role === 'student') redirect('/dashboard');
    redirect('/');
  }

  // Fan out: candidate lists + current assignments. Admin RLS lets
  // us read everything, so plain queries suffice.
  // Tutors = teachers and managers: both tutor students directly through
  // teacher_student_assignments (a manager's own roster), so both belong
  // in the Tutor → Student picker. Manager → Teacher stays teachers only.
  const [
    { data: tutors },
    { data: students },
    { data: managers },
    { data: tsa },
    { data: mta },
  ] = await Promise.all([
    supabase.from('profiles').select('id, first_name, last_name, email, role').in('role', ['teacher', 'manager']).order('role', { ascending: false }).order('email').limit(1000),
    supabase.from('profiles').select('id, first_name, last_name, email').eq('role', 'student').order('email').limit(2000),
    supabase.from('profiles').select('id, first_name, last_name, email').eq('role', 'manager').order('email').limit(1000),
    supabase
      .from('teacher_student_assignments')
      .select('teacher_id, student_id, teacher:profiles!teacher_student_assignments_teacher_id_fkey(id, first_name, last_name, email, role), student:profiles!teacher_student_assignments_student_id_fkey(id, first_name, last_name, email)')
      .order('teacher_id'),
    supabase
      .from('manager_teacher_assignments')
      .select('manager_id, teacher_id, manager:profiles!manager_teacher_assignments_manager_id_fkey(id, first_name, last_name, email), teacher:profiles!manager_teacher_assignments_teacher_id_fkey(id, first_name, last_name, email)')
      .order('manager_id'),
  ]);

  const teachers = (tutors ?? []).filter((t) => t.role === 'teacher');

  return (
    <main className={a.container}>
      <nav className={a.breadcrumb}>
        <BackLink href="/admin">Admin</BackLink>
      </nav>

      <header className={a.header}>
        <div className={a.eyebrow}>Admin · Relationships</div>
        <h1 className={a.h1}>User relationships</h1>
        <p className={a.sub}>
          Bulk wiring for the assignment hierarchy. For per-person
          relationship edits, open the user detail page from the Users tab.
        </p>
      </header>

      <UsersNav current="relationships" />

      <Section title={`Tutor → Student assignments (${tsa?.length ?? 0})`}>
        <form action={assignTeacherStudent} style={S.addRow}>
          <select name="teacher_id" required style={S.select}>
            <option value="">Teacher or manager…</option>
            {(tutors ?? []).map((t) => (
              <option key={t.id} value={t.id}>{tutorLabel(t)}</option>
            ))}
          </select>
          <select name="student_id" required style={S.select}>
            <option value="">Student…</option>
            {(students ?? []).map((s) => (
              <option key={s.id} value={s.id}>{displayName(s) || s.email}</option>
            ))}
          </select>
          <Button type="submit" variant="primary" size="sm">Assign</Button>
        </form>

        <AssignmentTable
          rows={tsa ?? []}
          colA="Tutor"
          colB="Student"
          renderA={(r) => displayLink(r.teacher_id, r.teacher, tutorLabel(r.teacher))}
          renderB={(r) => displayLink(r.student_id, r.student)}
          renderRemove={(r) => (
            <form action={unassignTeacherStudent}>
              <input type="hidden" name="teacher_id" value={r.teacher_id} />
              <input type="hidden" name="student_id" value={r.student_id} />
              <Button type="submit" variant="remove" size="sm">Remove</Button>
            </form>
          )}
          rowKey={(r) => `${r.teacher_id}-${r.student_id}`}
          emptyText="No tutor-student assignments yet."
        />
      </Section>

      <Section title={`Manager → Teacher assignments (${mta?.length ?? 0})`}>
        <form action={assignManagerTeacher} style={S.addRow}>
          <select name="manager_id" required style={S.select}>
            <option value="">Manager…</option>
            {(managers ?? []).map((m) => (
              <option key={m.id} value={m.id}>{displayName(m) || m.email}</option>
            ))}
          </select>
          <select name="teacher_id" required style={S.select}>
            <option value="">Teacher…</option>
            {(teachers ?? []).map((t) => (
              <option key={t.id} value={t.id}>{displayName(t) || t.email}</option>
            ))}
          </select>
          <Button type="submit" variant="primary" size="sm">Assign</Button>
        </form>

        <AssignmentTable
          rows={mta ?? []}
          colA="Manager"
          colB="Teacher"
          renderA={(r) => displayLink(r.manager_id, r.manager)}
          renderB={(r) => displayLink(r.teacher_id, r.teacher)}
          renderRemove={(r) => (
            <form action={unassignManagerTeacher}>
              <input type="hidden" name="manager_id" value={r.manager_id} />
              <input type="hidden" name="teacher_id" value={r.teacher_id} />
              <Button type="submit" variant="remove" size="sm">Remove</Button>
            </form>
          )}
          rowKey={(r) => `${r.manager_id}-${r.teacher_id}`}
          emptyText="No manager-teacher assignments yet."
        />
      </Section>
    </main>
  );
}

function Section({ title, children }) {
  return (
    <section className={a.section}>
      <h2 className={a.h2}>{title}</h2>
      {children}
    </section>
  );
}

function AssignmentTable({ rows, colA, colB, renderA, renderB, renderRemove, rowKey, emptyText }) {
  if (rows.length === 0) {
    return <p style={S.empty}>{emptyText}</p>;
  }
  return (
    <Table>
        <thead>
          <tr>
            <Th>{colA}</Th>
            <Th>{colB}</Th>
            <Th style={{ width: 80 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)}>
              <Td>{renderA(r)}</Td>
              <Td>{renderB(r)}</Td>
              <Td>{renderRemove(r)}</Td>
            </tr>
          ))}
        </tbody>
    </Table>
  );
}

function displayName(p) {
  if (!p) return null;
  return [p.first_name, p.last_name].filter(Boolean).join(' ');
}

/** A tutor's name, marked when they are a manager rather than a teacher. */
function tutorLabel(p) {
  if (!p) return null;
  const name = displayName(p) || p.email;
  if (!name) return null;
  return p.role === 'manager' ? `${name} (manager)` : name;
}

function displayLink(id, profile, label = null) {
  const text = label || displayName(profile) || profile?.email || id.slice(0, 8);
  return <a href={`/admin/users/${id}`} style={S.userLink}>{text}</a>;
}

const S = {
  main: { maxWidth: 1100, margin: '2rem auto', padding: '0 1.5rem', fontFamily: 'system-ui, sans-serif' },
  breadcrumb: { marginBottom: '1rem', fontSize: '0.85rem', color: 'var(--color-gray-500)' },
  crumbLink: { color: 'var(--color-app-primary)', textDecoration: 'none' },
  header: { marginBottom: '1.5rem' },
  h1: { fontSize: '1.75rem', fontWeight: 700, marginBottom: '0.25rem' },
  sub: { color: 'var(--color-gray-600)', marginTop: 0 },
  section: { marginBottom: '1.5rem', padding: '1.25rem', background: 'white', border: '1px solid var(--color-gray-200)', borderRadius: 10 },
  h2: { fontSize: '1rem', fontWeight: 600, marginTop: 0, marginBottom: '1rem', color: 'var(--color-gray-900)' },
  addRow: { display: 'flex', gap: '0.5rem', marginBottom: '1rem', flexWrap: 'wrap' },
  select: { padding: '0.4rem 0.6rem', border: '1px solid var(--color-gray-300)', borderRadius: 6, fontSize: '0.85rem', background: 'white', minWidth: 200 },
  userLink: { color: 'var(--color-app-primary)', textDecoration: 'none' },
  empty: { color: 'var(--color-gray-400)', fontStyle: 'italic', fontSize: '0.85rem', padding: '0.75rem 0' },
};

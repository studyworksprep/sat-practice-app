-- Empty, disposable PostgreSQL only. No login tokens or external auth service.
-- Run independently with psql -f tests/sql/delegated-session.sql or via roster-mastery.sql.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
grant usage on schema auth, public to authenticated;
create table auth.users (id uuid primary key);
create function auth.jwt() returns jsonb language sql stable as $$
  select current_setting('request.jwt.claims')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select (auth.jwt() ->> 'sub')::uuid
$$;
-- This fixture exercises ordinary staff and students only.
create function public.is_demo() returns boolean language sql stable as $$ select false $$;

-- The existing visibility fixture owns the relationship rules. Supply the
-- minimum tables it needs and exercise the current practice-session policy.
create table public.profiles (id uuid primary key, role text not null);
create table public.teacher_student_assignments (teacher_id uuid, student_id uuid);
create table public.manager_teacher_assignments (manager_id uuid, teacher_id uuid);
create table public.classes (id uuid, teacher_id uuid);
create table public.class_enrollments (class_id uuid, student_id uuid);
create table public.assignments_v2 (id uuid, teacher_id uuid);
create table public.assignment_students_v2 (assignment_id uuid, student_id uuid);
create table public.study_plans (id uuid, student_id uuid);
create table public.plan_tasks (plan_id uuid);
create table public.practice_sessions (id uuid primary key, user_id uuid, label text);
alter table public.practice_sessions enable row level security;
grant select on public.practice_sessions to authenticated;

\ir fixtures/visibility-rls-baseline.sql
\ir ../../supabase/migrations/20261207150000_act_as_sessions.sql
\ir ../../supabase/migrations/20261211201500_set_based_visibility_select_policies.sql

insert into profiles
select md5(label)::uuid, role from (values
  ('manager', 'manager'), ('first', 'teacher'), ('second', 'teacher'),
  ('outside', 'teacher'), ('shared', 'student'), ('unrelated', 'student')
) as people(label, role);
insert into auth.users select id from profiles;
insert into manager_teacher_assignments values
  (md5('manager')::uuid, md5('first')::uuid), (md5('manager')::uuid, md5('second')::uuid);
insert into teacher_student_assignments values
  (md5('first')::uuid, md5('shared')::uuid), (md5('second')::uuid, md5('shared')::uuid),
  (md5('outside')::uuid, md5('unrelated')::uuid);
insert into practice_sessions values (md5('work')::uuid, md5('shared')::uuid, 'original work');

create procedure public.sign_in(label text) language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', md5(label)::uuid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;

-- Check delegation and ordinary read access independently on each transition.
create procedure public.check_access(session_id uuid, allowed boolean) language plpgsql as $$
declare
  resolved jsonb := public.act_as_resolve(session_id, 'fixture');
begin
  assert public.can_act_as(md5('shared')::uuid) = allowed, 'Delegation rule disagrees with roster';
  assert exists (select from practice_sessions where id = md5('work')::uuid
    and label = 'original work') = allowed, 'Practice history access disagrees with roster';
  if allowed then
    assert resolved ->> 'target_id' = md5('shared')::uuid::text, 'Active session lost its student';
    assert resolved -> 'session_cookies' = '["fixture"]'::jsonb, 'Active session lost its state';
  else
    assert resolved is null, 'Removed staff session still resolved';
    assert not public.act_as_store(session_id, 'fixture', '["late refresh"]'),
      'A late refresh reopened a revoked session';
  end if;
end;
$$;

do $$
declare
  student constant uuid := md5('shared')::uuid;
  digest constant text := encode(sha256(convert_to('fixture', 'UTF8')), 'hex');
  first_id uuid;
  second_id uuid;
  manager_id uuid;
begin
  call sign_in('first');
  first_id := act_as_begin(student, digest, '["fixture"]');
  call check_access(first_id, true);
  call sign_in('second');
  second_id := act_as_begin(student, digest, '["fixture"]');
  call check_access(second_id, true);
  call sign_in('manager');
  assert can_act_as(md5('first')::uuid) and not can_act_as(md5('outside')::uuid);
  assert not can_act_as(md5('unrelated')::uuid);
  manager_id := act_as_begin(student, digest, '["fixture"]');
  call check_access(manager_id, true);
  reset role;

  -- One tutor loses the student. The manager still has a second path.
  delete from teacher_student_assignments where teacher_id = md5('first')::uuid;
  call sign_in('first');
  call check_access(first_id, false);
  call sign_in('manager');
  call check_access(manager_id, true);
  call sign_in('second');
  call check_access(second_id, true);
  reset role;

  -- The second tutor leaves the team, but continues tutoring this student.
  delete from manager_teacher_assignments where teacher_id = md5('second')::uuid;
  call sign_in('manager');
  call check_access(manager_id, false);
  call sign_in('shared');
  assert exists (select from practice_sessions where id = md5('work')::uuid
    and label = 'original work'), 'Student lost their history';
  call sign_in('second');
  call check_access(second_id, true);
  assert act_as_end(second_id, 'fixture') = '', 'Remaining tutor could not exit normally';
  reset role;

  assert (select count(*) = 2 from act_as_sessions
    where id in (first_id, manager_id) and target_id = student
      and ended_at is not null and end_reason = 'revoked' and session_cookies is null),
    'Expected two revoked audit records with cleared session state';
  assert exists (select from act_as_sessions where id = second_id and end_reason = 'exit'
    and ended_at is not null and session_cookies is null), 'Expected a normal exit';

  -- Reassignment permits a new session but cannot revive the old one.
  insert into teacher_student_assignments values (md5('first')::uuid, student);
  call sign_in('first');
  assert can_act_as(student) and act_as_resolve(first_id, 'fixture') is null;
  reset role;
end;
$$;
rollback;
\echo 'Delegated sessions passed (roster and team removal, retained access and audit records).'

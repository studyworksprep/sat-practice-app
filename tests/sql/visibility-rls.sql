-- Who-can-see-what isolation tests for the six tables whose SELECT
-- rules were rewritten in
-- supabase/migrations/20261211201500_set_based_visibility_select_policies.sql.
--
-- Shape of the test:
--   1. Build the tables and load the rules exactly as production ran
--      them before the migration (fixtures/visibility-rls-baseline.sql).
--   2. As each of 16 signed-in users, record every row they can read.
--      Check hand-written expectations ("before").
--   3. Apply the migration (twice, to prove a retry is harmless).
--   4. Record again. Require the hand-written expectations to hold AND
--      the full before/after record to be identical, row for row.
--   5. Pin visible_user_ids() to can_view_from() and list_visible_users()
--      so the three statements of the visibility rule cannot drift.
--   6. Check visibility after roster and manager links change.
--
-- Empty disposable PostgreSQL database only; everything rolls back.
\set ON_ERROR_STOP on
begin;

create role anon;
create role authenticated;
create role service_role;
create schema auth;
grant usage on schema auth, public to anon, authenticated;

create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid;
$$;

-- Every test row carries a readable label; ids are derived from it.
create function public.u(label text) returns uuid language sql immutable as $$
  select md5(label)::uuid;
$$;

create table public.profiles (id uuid primary key, role text not null, label text not null);
create table public.teacher_student_assignments (
  teacher_id uuid not null, student_id uuid not null, primary key (teacher_id, student_id));
create table public.manager_teacher_assignments (
  manager_id uuid not null, teacher_id uuid not null, primary key (manager_id, teacher_id));
create table public.classes (id uuid primary key, teacher_id uuid not null);
create table public.class_enrollments (
  class_id uuid not null, student_id uuid not null, primary key (class_id, student_id));
create table public.assignments_v2 (id uuid primary key, teacher_id uuid not null, label text not null);
create table public.assignment_students_v2 (
  assignment_id uuid not null references public.assignments_v2(id),
  student_id uuid not null, label text not null,
  primary key (assignment_id, student_id));
create table public.study_plans (id uuid primary key, student_id uuid not null, label text not null);
create table public.plan_tasks (id uuid primary key, plan_id uuid not null, label text not null);
create table public.practice_sessions (id uuid primary key, user_id uuid not null, label text not null);

alter table public.profiles enable row level security;
alter table public.assignments_v2 enable row level security;
alter table public.assignment_students_v2 enable row level security;
alter table public.study_plans enable row level security;
alter table public.plan_tasks enable row level security;
alter table public.practice_sessions enable row level security;
grant select, insert, delete on all tables in schema public to anon, authenticated;

\ir fixtures/visibility-rls-baseline.sql

-- Write rules, so INSERT ... RETURNING (what the app's
-- .insert().select() does) can be exercised against the SELECT rules.
-- study_plans/plan_tasks are production's expressions; the assignment
-- pair is a stand-in for production's is_teacher()-based checks.
create policy study_plans_insert on public.study_plans for insert to authenticated
  with check (can_view(student_id));
create policy plan_tasks_insert on public.plan_tasks for insert to authenticated
  with check (exists (select 1 from study_plans p
                      where p.id = plan_tasks.plan_id and can_view(p.student_id)));
create policy av2_insert_test on public.assignments_v2 for insert
  with check (teacher_id = auth.uid());
create policy asv2_insert_test on public.assignment_students_v2 for insert
  with check (can_view(student_id));

-- ── Cast ────────────────────────────────────────────────────────────
-- mgr_a manages tutor_a and tutor_b; mgr_b manages tutor_c and also
-- tutors stu_7 directly. tutor_a: stu_1, stu_2. tutor_b: stu_2, stu_3.
-- tutor_c: stu_4. tutor_d (no manager): stu_5 through the legacy class
-- path only. stu_6 has no tutor. ghost is signed in but has no profile.
insert into public.profiles (id, role, label)
select u(l), r, l from (values
  ('admin', 'admin'), ('mgr_a', 'manager'), ('mgr_b', 'manager'),
  ('tutor_a', 'teacher'), ('tutor_b', 'teacher'), ('tutor_c', 'teacher'), ('tutor_d', 'teacher'),
  ('stu_1', 'student'), ('stu_2', 'student'), ('stu_3', 'student'), ('stu_4', 'student'),
  ('stu_5', 'student'), ('stu_6', 'student'), ('stu_7', 'student')
) as t(l, r);

insert into public.manager_teacher_assignments
select u(m), u(t) from (values ('mgr_a', 'tutor_a'), ('mgr_a', 'tutor_b'), ('mgr_b', 'tutor_c')) as x(m, t);
insert into public.teacher_student_assignments
select u(t), u(s) from (values
  ('tutor_a', 'stu_1'), ('tutor_a', 'stu_2'), ('tutor_b', 'stu_2'), ('tutor_b', 'stu_3'),
  ('tutor_c', 'stu_4'), ('mgr_b', 'stu_7')
) as x(t, s);
insert into public.classes values (u('class_d'), u('tutor_d'));
insert into public.class_enrollments values (u('class_d'), u('stu_5'));

-- as_train: a manager assigning training to tutors (one not their own).
-- as_x: tutor_c assigned work to stu_1, who is not tutor_c's student.
-- as_empty: no recipients.
insert into public.assignments_v2 (id, teacher_id, label)
select u(l), u(t), l from (values
  ('as_a1', 'tutor_a'), ('as_b1', 'tutor_b'), ('as_c1', 'tutor_c'), ('as_d1', 'tutor_d'),
  ('as_train', 'mgr_a'), ('as_admin', 'admin'), ('as_empty', 'tutor_a'), ('as_x', 'tutor_c')
) as x(l, t);
insert into public.assignment_students_v2 (assignment_id, student_id, label)
select u(a), u(s), a || ':' || s from (values
  ('as_a1', 'stu_1'), ('as_a1', 'stu_2'), ('as_b1', 'stu_2'), ('as_b1', 'stu_3'),
  ('as_c1', 'stu_4'), ('as_d1', 'stu_5'), ('as_train', 'tutor_a'), ('as_train', 'tutor_c'),
  ('as_admin', 'stu_6'), ('as_x', 'stu_1')
) as x(a, s);

insert into public.study_plans (id, student_id, label)
select u('plan_' || n), u('stu_' || n), 'plan_' || n from generate_series(1, 7) n;
insert into public.plan_tasks (id, plan_id, label)
select u('task_' || n || '_' || k), u('plan_' || n), 'task_' || n || '_' || k
from generate_series(1, 7) n, generate_series(1, 2) k;
insert into public.practice_sessions (id, user_id, label)
select u('ps_' || l), u(l), 'ps_' || l from (values
  ('stu_1'), ('stu_2'), ('stu_3'), ('stu_4'), ('stu_5'), ('stu_6'), ('stu_7'),
  ('tutor_a'), ('ghost')
) as x(l);

-- ── Recording who sees what ─────────────────────────────────────────
create table public.test_viewers (label text primary key, jwt_role text not null);
insert into public.test_viewers
select label, role from public.profiles
union all select 'ghost', 'student'
-- A JWT that merely claims a non-admin staff role gains nothing.
union all select 'stranger', 'teacher';

create table public.vis_snapshot (phase text, viewer text, tbl text, row_key text);
grant select on public.test_viewers to authenticated;
grant insert on public.vis_snapshot to authenticated;

create procedure public.sign_in(p_label text, p_jwt_role text) language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', u(p_label), 'role', 'authenticated',
    'app_metadata', json_build_object('role', p_jwt_role))::text, true);
  set local role authenticated;
end;
$$;

create procedure public.take_snapshot(p_phase text) language plpgsql as $$
declare
  v record;
begin
  for v in select * from public.test_viewers order by label loop
    call public.sign_in(v.label, v.jwt_role);
    insert into public.vis_snapshot
      select p_phase, v.label, 'profiles', label from public.profiles
      union all select p_phase, v.label, 'assignments_v2', label from public.assignments_v2
      union all select p_phase, v.label, 'assignment_students_v2', label from public.assignment_students_v2
      union all select p_phase, v.label, 'study_plans', label from public.study_plans
      union all select p_phase, v.label, 'plan_tasks', label from public.plan_tasks
      union all select p_phase, v.label, 'practice_sessions', label from public.practice_sessions;
    reset role;
  end loop;
end;
$$;

-- ── Hand-written expectations ───────────────────────────────────────
create table public.expected (viewer text, tbl text, row_keys text[]);
insert into public.expected values
  -- A student sees only themselves and their own work.
  ('stu_1', 'profiles', '{stu_1}'),
  ('stu_1', 'assignments_v2', '{as_a1,as_x}'),
  ('stu_1', 'assignment_students_v2', '{as_a1:stu_1,as_x:stu_1}'),
  ('stu_1', 'study_plans', '{plan_1}'),
  ('stu_1', 'plan_tasks', '{task_1_1,task_1_2}'),
  ('stu_1', 'practice_sessions', '{ps_stu_1}'),
  -- A student with no tutor.
  ('stu_6', 'profiles', '{stu_6}'),
  ('stu_6', 'assignments_v2', '{as_admin}'),
  ('stu_6', 'assignment_students_v2', '{as_admin:stu_6}'),
  ('stu_6', 'study_plans', '{plan_6}'),
  ('stu_6', 'plan_tasks', '{task_6_1,task_6_2}'),
  ('stu_6', 'practice_sessions', '{ps_stu_6}'),
  -- A tutor sees their students, their own assignments, other tutors'
  -- assignments to their students (that student's row only), and
  -- training assigned to them (their own row only).
  ('tutor_a', 'profiles', '{tutor_a,stu_1,stu_2}'),
  ('tutor_a', 'assignments_v2', '{as_a1,as_empty,as_b1,as_x,as_train}'),
  ('tutor_a', 'assignment_students_v2',
     '{as_a1:stu_1,as_a1:stu_2,as_b1:stu_2,as_x:stu_1,as_train:tutor_a}'),
  ('tutor_a', 'study_plans', '{plan_1,plan_2}'),
  ('tutor_a', 'plan_tasks', '{task_1_1,task_1_2,task_2_1,task_2_2}'),
  ('tutor_a', 'practice_sessions', '{ps_tutor_a,ps_stu_1,ps_stu_2}'),
  -- Legacy class path.
  ('tutor_d', 'profiles', '{tutor_d,stu_5}'),
  ('tutor_d', 'assignments_v2', '{as_d1}'),
  ('tutor_d', 'assignment_students_v2', '{as_d1:stu_5}'),
  ('tutor_d', 'study_plans', '{plan_5}'),
  ('tutor_d', 'plan_tasks', '{task_5_1,task_5_2}'),
  ('tutor_d', 'practice_sessions', '{ps_stu_5}'),
  -- A manager sees their tutors and those tutors' students, and every
  -- recipient of an assignment they or their tutors own.
  ('mgr_a', 'profiles', '{mgr_a,tutor_a,tutor_b,stu_1,stu_2,stu_3}'),
  ('mgr_a', 'assignments_v2', '{as_train,as_a1,as_empty,as_b1,as_x}'),
  ('mgr_a', 'assignment_students_v2',
     '{as_a1:stu_1,as_a1:stu_2,as_b1:stu_2,as_b1:stu_3,as_x:stu_1,as_train:tutor_a,as_train:tutor_c}'),
  ('mgr_a', 'study_plans', '{plan_1,plan_2,plan_3}'),
  ('mgr_a', 'plan_tasks', '{task_1_1,task_1_2,task_2_1,task_2_2,task_3_1,task_3_2}'),
  ('mgr_a', 'practice_sessions', '{ps_tutor_a,ps_stu_1,ps_stu_2,ps_stu_3}'),
  -- A manager who also tutors a student directly.
  ('mgr_b', 'profiles', '{mgr_b,tutor_c,stu_4,stu_7}'),
  ('mgr_b', 'assignments_v2', '{as_c1,as_x,as_train}'),
  ('mgr_b', 'assignment_students_v2', '{as_c1:stu_4,as_x:stu_1,as_train:tutor_c}'),
  ('mgr_b', 'study_plans', '{plan_4,plan_7}'),
  ('mgr_b', 'plan_tasks', '{task_4_1,task_4_2,task_7_1,task_7_2}'),
  ('mgr_b', 'practice_sessions', '{ps_stu_4,ps_stu_7}'),
  -- Signed in without a profile: own practice session and nothing else.
  ('ghost', 'profiles', '{}'),
  ('ghost', 'assignments_v2', '{}'),
  ('ghost', 'assignment_students_v2', '{}'),
  ('ghost', 'study_plans', '{}'),
  ('ghost', 'plan_tasks', '{}'),
  ('ghost', 'practice_sessions', '{ps_ghost}'),
  -- A token that claims to be a teacher but has no relationships.
  ('stranger', 'profiles', '{}'),
  ('stranger', 'assignments_v2', '{}'),
  ('stranger', 'assignment_students_v2', '{}'),
  ('stranger', 'study_plans', '{}'),
  ('stranger', 'plan_tasks', '{}'),
  ('stranger', 'practice_sessions', '{}');

create procedure public.check_expected(p_phase text) language plpgsql as $$
declare
  e record;
  got text[];
  want text[];
  n integer;
begin
  for e in select * from public.expected loop
    select coalesce(array_agg(row_key order by row_key), '{}') into got
      from public.vis_snapshot where phase = p_phase and viewer = e.viewer and tbl = e.tbl;
    select coalesce(array_agg(k order by k), '{}') into want from unnest(e.row_keys) k;
    if got is distinct from want then
      raise exception '[%] % reading %: expected %, got %', p_phase, e.viewer, e.tbl, want, got;
    end if;
  end loop;

  -- Admin sees every row of every table.
  select count(*) into n from public.vis_snapshot where phase = p_phase and viewer = 'admin';
  if n <> 14 + 8 + 10 + 7 + 14 + 9 then
    raise exception '[%] admin should see all 62 rows, saw %', p_phase, n;
  end if;

  -- No student ever sees another person's profile, plan or session.
  if exists (
    select 1 from public.vis_snapshot
    where phase = p_phase and viewer like 'stu_%'
      and ((tbl = 'profiles' and row_key <> viewer)
        or (tbl = 'practice_sessions' and row_key <> 'ps_' || viewer)
        or (tbl = 'study_plans' and row_key <> 'plan_' || substr(viewer, 5)))
  ) then
    raise exception '[%] a student can read another person''s rows', p_phase;
  end if;
end;
$$;

-- Signed-out visitors get nothing: either an error or zero rows.
create procedure public.check_signed_out(p_phase text) language plpgsql as $$
declare
  t text;
  n integer;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  foreach t in array array['profiles', 'assignments_v2', 'assignment_students_v2',
                           'study_plans', 'plan_tasks', 'practice_sessions'] loop
    begin
      set local role anon;
      execute format('select count(*) from public.%I', t) into n;
      reset role;
      if n <> 0 then
        raise exception '[%] signed-out visitor read % rows of %', p_phase, n, t;
      end if;
    exception when insufficient_privilege then
      reset role;
    end;
  end loop;
end;
$$;

-- INSERT ... RETURNING must hand the new row back to the writer.
create procedure public.check_returning(p_phase text) language plpgsql as $$
declare
  got uuid;
begin
  call public.sign_in('tutor_a', 'teacher');
  insert into public.study_plans values (u('plan_new'), u('stu_2'), 'plan_new') returning id into got;
  insert into public.plan_tasks values (u('task_new'), u('plan_new'), 'task_new') returning id into got;
  insert into public.assignments_v2 values (u('as_new'), u('tutor_a'), 'as_new') returning id into got;
  insert into public.assignment_students_v2 values (u('as_new'), u('stu_1'), 'as_new:stu_1')
    returning assignment_id into got;
  -- The other tutor of stu_2 sees the new plan; an unrelated tutor does not.
  call public.sign_in('tutor_b', 'teacher');
  if not exists (select 1 from public.plan_tasks where id = u('task_new')) then
    raise exception '[%] tutor_b cannot read a new task for their own student', p_phase;
  end if;
  call public.sign_in('tutor_c', 'teacher');
  if exists (select 1 from public.plan_tasks where id = u('task_new'))
     or exists (select 1 from public.assignment_students_v2 where assignment_id = u('as_new')) then
    raise exception '[%] tutor_c can read rows written for another tutor''s student', p_phase;
  end if;
  reset role;
  delete from public.plan_tasks where id = u('task_new');
  delete from public.study_plans where id = u('plan_new');
  delete from public.assignment_students_v2 where assignment_id = u('as_new');
  delete from public.assignments_v2 where id = u('as_new');
end;
$$;

-- ── Before: the rules production ran until this migration ──────────
call public.take_snapshot('before');
call public.check_expected('before');
call public.check_signed_out('before');
call public.check_returning('before');

-- ── Apply (twice: a retried apply must be harmless) ─────────────────
\ir ../../supabase/migrations/20261211201500_set_based_visibility_select_policies.sql
\ir ../../supabase/migrations/20261211201500_set_based_visibility_select_policies.sql

-- ── After ───────────────────────────────────────────────────────────
call public.take_snapshot('after');
call public.check_expected('after');
call public.check_signed_out('after');
call public.check_returning('after');

do $$
declare
  diff record;
  v record;
  n integer;
begin
  -- Row for row, every viewer reads exactly what they read before.
  for diff in
    (select 'lost' as kind, viewer, tbl, row_key from public.vis_snapshot where phase = 'before'
     except select 'lost', viewer, tbl, row_key from public.vis_snapshot where phase = 'after')
    union all
    (select 'gained', viewer, tbl, row_key from public.vis_snapshot where phase = 'after'
     except select 'gained', viewer, tbl, row_key from public.vis_snapshot where phase = 'before')
  loop
    raise exception 'Visibility changed: % % access to %.%', diff.viewer, diff.kind, diff.tbl, diff.row_key;
  end loop;
  select count(*) into n from public.vis_snapshot where phase = 'before';
  if n < 150 then
    raise exception 'Snapshot is suspiciously small (% rows); the comparison proves nothing', n;
  end if;

  -- The six SELECT rules no longer call a per-row helper.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and cmd = 'SELECT'
      and tablename in ('profiles', 'study_plans', 'plan_tasks', 'assignments_v2',
                        'assignment_students_v2', 'practice_sessions')
      and qual ~ '(can_view|assignment_has_visible_student|assignment_teacher_visible|is_v2_assignment_student)\('
  ) then
    raise exception 'A SELECT rule still calls a per-row visibility helper';
  end if;
  select count(*) into n from pg_policies
  where schemaname = 'public' and cmd = 'SELECT'
    and tablename in ('profiles', 'study_plans', 'plan_tasks', 'assignments_v2',
                      'assignment_students_v2', 'practice_sessions');
  if n <> 6 then
    raise exception 'Expected exactly one SELECT rule per table, found % in total', n;
  end if;

  -- Signed-out and anonymous callers cannot run the new helpers.
  if has_function_privilege('anon', 'public.visible_user_ids()', 'execute')
     or has_function_privilege('anon', 'public.visible_recipient_assignment_ids()', 'execute')
     or has_function_privilege('anon', 'public.visible_teacher_assignment_ids()', 'execute') then
    raise exception 'anon can execute a visibility helper';
  end if;

  -- Drift guard: visible_user_ids() is can_view_from() as a set, and
  -- agrees with list_visible_users() for everyone who has a profile.
  for v in select * from public.test_viewers where jwt_role <> 'admin' loop
    call public.sign_in(v.label, v.jwt_role);
    if exists (
      select 1 from public.test_viewers t
      where public.can_view_from(u(v.label), u(t.label))
            is distinct from (u(t.label) in (select public.visible_user_ids()))
    ) then
      raise exception 'visible_user_ids() disagrees with can_view_from() for %', v.label;
    end if;
    if exists (
      (select user_id from public.list_visible_users()
       except select x from public.visible_user_ids() x)
      union all
      (select x from public.visible_user_ids() x join public.profiles p on p.id = x
       except select user_id from public.list_visible_users())
    ) then
      raise exception 'visible_user_ids() disagrees with list_visible_users() for %', v.label;
    end if;
    reset role;
  end loop;
end;
$$;

-- Exercise changing relationships, including a second path through a shared
-- student. Check both loss AND retention of access on the next snapshot.
-- Assignment ownership has its own rules, independent of this roster check.
create procedure public.check_shared_student(p_phase text, p_viewers text[])
language plpgsql as $shared$
declare
  r record;
  got text[];
  want text[];
begin
  select array_agg(name order by name) into want from unnest(p_viewers) as x(name);
  for r in select * from (values
    ('profiles', 'stu_2'), ('study_plans', 'plan_2'),
    ('plan_tasks', 'task_2_1'), ('plan_tasks', 'task_2_2'),
    ('practice_sessions', 'ps_stu_2')
  ) as rows_to_check(tbl, row_key) loop
    select array_agg(s.viewer order by s.viewer) into got
    from public.vis_snapshot s
    where s.phase = p_phase and s.tbl = r.tbl and s.row_key = r.row_key;
    if got is distinct from want then
      raise exception '[%] viewers of %.%: expected %, got %', p_phase, r.tbl, r.row_key, want, got;
    end if;
  end loop;
end;
$shared$;

call public.check_shared_student('after', array['admin', 'mgr_a', 'tutor_a', 'tutor_b', 'stu_2']);

-- The manager retains visibility through tutor_b after tutor_a is removed.
delete from public.teacher_student_assignments
where teacher_id = u('tutor_a') and student_id = u('stu_2');
call public.take_snapshot('roster changed');
call public.check_shared_student('roster changed', array['admin', 'mgr_a', 'tutor_b', 'stu_2']);

-- Ending the manager's remaining path keeps the direct tutor and student.
delete from public.manager_teacher_assignments
where manager_id = u('mgr_a') and teacher_id = u('tutor_b');
call public.take_snapshot('team changed');
call public.check_shared_student('team changed', array['admin', 'tutor_b', 'stu_2']);

rollback;
\echo 'visibility-rls: all checks passed'

\ir practice-session-attribution.sql

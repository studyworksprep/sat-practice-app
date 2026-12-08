\set ON_ERROR_STOP on
begin;

create role anon;
create role authenticated;
create schema auth;
grant usage on schema auth to anon, authenticated;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
$$;

create table public.profiles (
  id uuid primary key,
  role text not null,
  first_name text,
  last_name text,
  is_active boolean
);
create table public.feature_flags (key text primary key, value text, description text);
create table public.teacher_student_assignments (
  teacher_id uuid not null,
  student_id uuid not null,
  created_at timestamptz,
  primary key (teacher_id, student_id)
);
create table public.lessons (id uuid primary key, title text);
create table public.practice_tests_v2 (id uuid primary key, name text);
create table public.assignments_v2 (
  id uuid primary key,
  teacher_id uuid not null,
  title text,
  archived_at timestamptz,
  deleted_at timestamptz,
  lesson_id uuid,
  practice_test_id uuid
);
create table public.assignment_students_v2 (
  assignment_id uuid not null references public.assignments_v2(id),
  student_id uuid not null,
  created_at timestamptz not null,
  test_type text not null default 'sat',
  completed_at timestamptz,
  primary key (assignment_id, student_id)
);

grant select on all tables in schema public to authenticated;

\ir ../../supabase/migrations/20261208123051_tutor-dashboard-notifications.sql

select set_config('test.cutover', value, true)
from public.feature_flags where key = 'tutor_dashboard_notifications_start_at';

\ir ../../supabase/migrations/20261208123051_tutor-dashboard-notifications.sql

do $$
begin
  if (select value from public.feature_flags where key = 'tutor_dashboard_notifications_start_at')
     is distinct from current_setting('test.cutover') then
    raise exception 'Migration retry changed the notification cutover';
  end if;
end;
$$;

\ir ../../supabase/migrations/20261208163034_backfill_tutor_training_notifications.sql

insert into public.profiles values
  ('00000000-0000-0000-0000-000000000001', 'teacher', 'Tutor', 'One', true),
  ('00000000-0000-0000-0000-000000000002', 'teacher', 'Tutor', 'Two', true),
  ('00000000-0000-0000-0000-000000000003', 'manager', 'Manager', null, true),
  ('00000000-0000-0000-0000-000000000011', 'student', 'New', 'Student', true),
  ('00000000-0000-0000-0000-000000000012', 'student', 'Existing', 'Student', true);

insert into public.teacher_student_assignments values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011', now() + interval '1 second'),
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000012', now() - interval '1 second');

insert into public.assignments_v2 (id, teacher_id, title, archived_at) values
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000003', 'New training', null),
  ('00000000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-000000000003', 'Archived training', now()),
  ('00000000-0000-0000-0000-000000000023', '00000000-0000-0000-0000-000000000003', 'Completed training', null),
  ('00000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-000000000003', 'Backfilled training', null),
  ('00000000-0000-0000-0000-000000000025', '00000000-0000-0000-0000-000000000003', 'Older training', null);

insert into public.assignment_students_v2 (assignment_id, student_id, created_at, completed_at) values
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000001', now() + interval '2 seconds', null),
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000002', now() + interval '2 seconds', null),
  ('00000000-0000-0000-0000-000000000022', '00000000-0000-0000-0000-000000000001', now() - interval '1 day', null),
  ('00000000-0000-0000-0000-000000000023', '00000000-0000-0000-0000-000000000001', now() - interval '1 day', now()),
  ('00000000-0000-0000-0000-000000000024', '00000000-0000-0000-0000-000000000001', now() - interval '7 days', null),
  ('00000000-0000-0000-0000-000000000025', '00000000-0000-0000-0000-000000000001', now() - interval '7 days 1 second', null);

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';

do $$
begin
  if (select array_agg(label order by occurred_at desc) from public.get_tutor_dashboard_notifications())
       is distinct from array['New training', 'New Student', 'Backfilled training'] then
    raise exception 'Expected the backfill boundary and new events, excluding older, archived and completed work';
  end if;

  begin
    insert into public.tutor_notification_reads values (
      '00000000-0000-0000-0000-000000000002', 'assignment',
      '00000000-0000-0000-0000-000000000021', now() + interval '2 seconds'
    );
    raise exception 'A tutor could acknowledge another tutor''s notification';
  exception when insufficient_privilege then
    null;
  end;

  insert into public.tutor_notification_reads (tutor_id, kind, subject_id, occurred_at)
  select auth.uid(), kind, subject_id, occurred_at
  from public.get_tutor_dashboard_notifications()
  where kind = 'assignment' and subject_id = '00000000-0000-0000-0000-000000000024'
  on conflict do nothing;

  if (select array_agg(label order by occurred_at desc) from public.get_tutor_dashboard_notifications())
       is distinct from array['New training', 'New Student'] then
    raise exception 'Acknowledgment did not clear exactly the clicked notification';
  end if;
end;
$$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';

do $$
begin
  if (select array_agg(label) from public.get_tutor_dashboard_notifications())
       is distinct from array['New training'] then
    raise exception 'The other tutor''s open notification was lost or unrelated students were exposed';
  end if;
  if exists (select 1 from public.tutor_notification_reads) then
    raise exception 'A tutor could see another tutor''s read receipt';
  end if;
end;
$$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000011';

do $$
begin
  if exists (select 1 from public.get_tutor_dashboard_notifications()) then
    raise exception 'A student received a tutor notification';
  end if;
end;
$$;

reset role;
do $$
begin
  if has_function_privilege('anon', 'public.get_tutor_dashboard_notifications()', 'EXECUTE') then
    raise exception 'A signed-out caller could execute the notification query';
  end if;
end;
$$;

rollback;

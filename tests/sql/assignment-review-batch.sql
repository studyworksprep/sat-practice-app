-- Disposable database only. Exercise the real individual and bulk RPCs,
-- including an access failure on the second write of a transaction.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
grant usage on schema auth, public to authenticated, anon;

create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function public.is_teacher() returns boolean language sql stable as $$
  select auth.uid() = '10000000-0000-0000-0000-000000000001'
$$;
create function public.is_demo() returns boolean language sql stable as $$
  select coalesce(current_setting('fixture.demo', true) = 'yes', false)
$$;
create function public.can_view(uuid) returns boolean language sql stable as $$
  select $1 <> '30000000-0000-0000-0000-000000000005'
$$;

create table public.profiles (id uuid primary key, tutor_name text, first_name text, last_name text);
create table public.assignments_v2 (
  id uuid primary key, teacher_id uuid default '10000000-0000-0000-0000-000000000001',
  deleted_at timestamptz, archived_at timestamptz
);
create table public.assignment_students_v2 (
  assignment_id uuid references public.assignments_v2(id), student_id uuid,
  completed_at timestamptz, primary key (assignment_id, student_id)
);
\ir ../../supabase/migrations/20261115152919_assignment_reviewed_flag.sql
\ir ../../supabase/migrations/20261212145922_bulk_assignment_reviews.sql

insert into public.profiles (id) values ('10000000-0000-0000-0000-000000000001');
insert into public.assignments_v2 (id)
  select ('20000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 7) n;
update public.assignments_v2 set archived_at = now() where id = '20000000-0000-0000-0000-000000000004';
update public.assignments_v2 set deleted_at = now() where id = '20000000-0000-0000-0000-000000000005';
update public.assignments_v2 set teacher_id = '10000000-0000-0000-0000-000000000002'
  where id = '20000000-0000-0000-0000-000000000006';

insert into public.assignment_students_v2 (assignment_id, student_id, completed_at, reviewed_at)
select ('20000000-0000-0000-0000-00000000000' || a)::uuid,
       ('30000000-0000-0000-0000-00000000000' || s)::uuid,
       case when done then now() end,
       case when marked then now() - interval '1 day' end
from (values
  (1, 1, true, false), (1, 2, false, false), (1, 3, true, true),
  (1, 4, false, true), (1, 6, true, false), -- student 6 hidden by RLS
  (2, 1, false, false), (2, 2, false, false),
  (3, 1, true, false), (3, 5, true, false), -- student 5 fails can_view
  (4, 1, true, false), (5, 1, true, false), (6, 1, true, false)
) copies(a, s, done, marked);
grant select, update on public.assignments_v2, public.assignment_students_v2 to authenticated;
alter table public.assignments_v2 enable row level security;
alter table public.assignment_students_v2 enable row level security;
-- The caller can see another tutor's assignment, but the list is owner-only.
create policy visible on public.assignments_v2 to authenticated using (true);
create policy visible on public.assignment_students_v2 to authenticated using (
  student_id <> '30000000-0000-0000-0000-000000000006'
);

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
do $$
declare
  mixed uuid := '20000000-0000-0000-0000-000000000001';
  unfinished uuid := '20000000-0000-0000-0000-000000000002';
  denied uuid := '20000000-0000-0000-0000-000000000003';
  invalid_id uuid;
  result jsonb;
begin
  assert not has_function_privilege('anon', 'public.set_assignments_reviewed(uuid[],boolean)', 'execute');
  assert not (select prosecdef from pg_proc where oid = 'public.set_assignments_reviewed(uuid[],boolean)'::regprocedure);
  result := public.set_assignments_reviewed(array[unfinished], true);
  assert result = '{"count":0,"skipped":2,"unchanged":0,"student_ids":[]}'::jsonb;

  -- Reject stale IDs, empty groups and foreign assignments, rolling back
  -- even the valid selection which occurs before them in lock order.
  for invalid_id in select ('20000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(4, 8) n loop
    begin
      perform public.set_assignments_reviewed(array[mixed, invalid_id], true);
      raise exception 'Unavailable assignment accepted';
    exception when insufficient_privilege then null;
    end;
  end loop;
  assert (select count(*) from public.assignment_students_v2 where reviewed_at is not null) = 2;
  begin
    perform public.set_assignments_reviewed(array[denied], true);
    raise exception 'Recipient access checks bypassed' using errcode = 'XX000';
  exception when raise_exception then
    assert sqlerrm = 'You do not have access to this student';
  end;
  assert not exists (select from public.assignment_students_v2 where assignment_id = denied and reviewed_at is not null);

  result := public.set_assignments_reviewed(array[unfinished, mixed], true);
  assert result = '{"count":1,"skipped":3,"unchanged":2,"student_ids":["30000000-0000-0000-0000-000000000001"]}'::jsonb;
  assert (select count(*) from public.assignment_students_v2 where reviewed_by = auth.uid()) = 1;
  assert (select count(*) from public.assignment_students_v2 where reviewed_at = now() - interval '1 day') = 2;
  assert not exists (select from public.assignment_students_v2 where completed_at is null and reviewed_by is not null);

  -- A stale assignment rolls back undo as well.
  begin
    perform public.set_assignments_reviewed(array[mixed, '20000000-0000-0000-0000-000000000004'], false);
    raise exception 'Partial undo accepted';
  exception when insufficient_privilege then null;
  end;
  assert (select count(*) from public.assignment_students_v2 where reviewed_at is not null) = 3;
  result := public.set_assignments_reviewed(array[mixed], false);
  assert result @> '{"count":3,"skipped":0,"unchanged":1}'::jsonb;
  assert not exists (select from public.assignment_students_v2 where reviewed_at is not null or reviewed_by is not null);

  begin
    perform public.set_assignments_reviewed(array[mixed, mixed], true);
    raise exception 'Duplicate IDs accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_assignments_reviewed(array(select md5(n::text)::uuid from generate_series(1, 101) n), true);
    raise exception 'Oversize request accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.set_assignments_reviewed(array[mixed], null);
    raise exception 'Null state accepted';
  exception when invalid_parameter_value then null;
  end;

  perform set_config('fixture.demo', 'yes', true);
  begin
    perform public.set_assignments_reviewed(array[unfinished], true);
    raise exception 'Demo access permitted';
  exception when insufficient_privilege then null;
  end;
  perform set_config('fixture.demo', 'no', true);
  perform set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
  begin
    perform public.set_assignments_reviewed(array['20000000-0000-0000-0000-000000000006'::uuid], true);
    raise exception 'Non-teacher access permitted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$
begin
  assert not exists (select from public.assignment_students_v2 where reviewed_at is not null or reviewed_by is not null),
    'RLS-hidden recipients must stay unchanged';
end;
$$;
rollback;
\echo 'Assignment review SQL regressions passed (atomic review and undo, eligibility, scope and RLS).'

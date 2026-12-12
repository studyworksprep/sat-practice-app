-- Disposable database only. Exercise the same invoker rights as PostgREST.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create schema auth;
grant usage on schema auth, public to authenticated, anon;
create function public.fixture_id(n integer) returns uuid language sql immutable as $$
  select ('10000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function public.is_teacher() returns boolean language sql stable as $$
  select auth.uid() = public.fixture_id(901)
$$;
create table public.profiles (id uuid primary key, first_name text, last_name text, email text);
create table public.assignments_v2 (
  id uuid primary key, teacher_id uuid default fixture_id(901), title text,
  created_at timestamptz, due_date date, archived_at timestamptz, deleted_at timestamptz,
  assignment_type text default 'questions', test_type text default 'sat'
);
create index on public.assignments_v2(teacher_id);
create table public.assignment_students_v2 (
  assignment_id uuid references public.assignments_v2(id), student_id uuid references public.profiles(id),
  created_at timestamptz default '2026-11-10', completed_at timestamptz, reviewed_at timestamptz,
  primary key (assignment_id, student_id)
);
\ir ../../supabase/migrations/20261212150610_tutor_assignment_page.sql

insert into profiles values
  (fixture_id(101), 'Lin', 'A_%', 'ignored@example.org'),
  (fixture_id(102), 'Taylor', null, null),
  (fixture_id(103), '', null, 'fallback@example.org'),
  (fixture_id(104), 'Hidden', 'Profile', null),
  (fixture_id(105), 'Find', 'Me', null),
  (fixture_id(106), 'Hidden', 'Recipient', null);
insert into assignments_v2(id, title, created_at, due_date)
select fixture_id(n), title, '2026-11-01'::date + n, due_date::date
from (values
  (1, 'delta', '2026-11-14'), (2, 'Alpha', '2026-11-15'), (3, null, null),
  (4, 'Beta', '2026-11-01'), (5, 'Zulu', '2026-11-11'), (6, 'Reviewed', null),
  (7, 'Archived', '2026-11-01'), (8, 'Deleted', null), (9, 'Foreign', null), (10, 'Hidden', null)
) a(n, title, due_date);
update assignments_v2 set archived_at = now() where id = fixture_id(7);
update assignments_v2 set deleted_at = now() where id = fixture_id(8);
update assignments_v2 set teacher_id = fixture_id(902) where id = fixture_id(9);
insert into assignment_students_v2(assignment_id, student_id, completed_at, reviewed_at)
select fixture_id(a), fixture_id(s), case when done then now() end, case when marked then now() end
from (values
  (1, 102, true, true), (1, 101, false, false), (1, 106, false, false),
  (2, 104, false, false), (4, 103, true, false), (5, 102, false, true),
  (6, 101, true, true), (7, 101, false, false)
) copies(a, s, done, marked);

-- Same timestamp on every additional assignment to make the tie-breaker observable.
insert into assignments_v2(id, created_at, archived_at)
select fixture_id(n), '2026-10-01', now() from generate_series(11, 1210) n;
insert into assignment_students_v2(assignment_id, student_id)
select fixture_id(n), fixture_id(case when n = 1210 then 105 else 101 end)
from generate_series(11, 1210) n;

grant select on public.assignments_v2, public.assignment_students_v2, public.profiles to authenticated;
alter table public.assignments_v2 enable row level security;
alter table public.assignment_students_v2 enable row level security;
alter table public.profiles enable row level security;
-- Even where RLS permits another tutor's history, the list remains owner-only.
create policy visible on assignments_v2 to authenticated using (id <> fixture_id(10));
create policy visible on assignment_students_v2 to authenticated using (student_id <> fixture_id(106));
create policy visible on profiles to authenticated using (id <> fixture_id(104));

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000901';
do $$
declare
  tutor uuid := auth.uid();
  cutoff date := '2026-11-14';
  page jsonb;
  items jsonb;
  ordering record;
  actual text;
  signature regprocedure := 'public.tutor_assignment_page(uuid,text,text,text,integer,date)'::regprocedure;
begin
  assert not has_function_privilege('anon', signature, 'execute');
  assert not (select prosecdef from pg_proc where oid = signature);

  for ordering in select * from (values
    ('newest', '54321'), ('oldest', '12345'), ('unknown', '54321'),
    ('due-soonest', '45123'), ('due-latest', '21543'), ('least-progress', '53214'),
    ('most-progress', '41532'), ('title', '32415')
  ) sorts(sort_key, expected) loop
    page := public.tutor_assignment_page(tutor, 'active', '', ordering.sort_key, 0, cutoff);
    select string_agg(right(item->>'id', 1), '' order by ord) into actual
      from jsonb_array_elements(page #> '{view,items}') with ordinality rows(item, ord);
    assert actual = ordering.expected, ordering.sort_key;
  end loop;

  page := public.tutor_assignment_page(tutor, 'active', '', 'oldest', 99, cutoff);
  assert page @> '{"counts":{"active":5,"reviewed":1,"archived":1201},
    "totalAssignments":5,"totalCompletions":2,"overdueCount":1,
    "view":{"page":1,"totalPages":1,"totalCount":5}}'::jsonb;
  items := page #> '{view,items}';
  assert items->0 @> '{"studentCount":2,"completedCount":1,"reviewedCount":1,"single":null,"overdue":true}';
  assert items #> '{0,studentNames}' = '["Lin A_%","Taylor"]'::jsonb;
  assert items->1 @> '{"overdue":false,"studentNames":[""],"single":{"studentName":"Student"}}';
  assert items->2 @> '{"studentCount":0,"studentNames":[],"single":null,"overdue":false}';
  assert items #>> '{3,single,studentName}' = 'fallback@example.org';
  assert (items #>> '{3,single,studentId}')::uuid = fixture_id(103);
  assert (items #>> '{3,single,assignedAt}')::timestamptz = '2026-11-10'::timestamptz;
  assert items->4 @> '{"reviewedUnfinished":true,"reviewedCount":1,"overdue":false}';

  page := public.tutor_assignment_page(tutor, 'active', '  LiN A_% ', 'newest', 1, cutoff);
  assert page @> '{"view":{"totalCount":1},"counts":{"active":5},"totalAssignments":5,"overdueCount":1}';
  page := public.tutor_assignment_page(tutor, 'active', '%', 'newest', 1, cutoff);
  assert page #>> '{view,totalCount}' = '1';
  page := public.tutor_assignment_page(tutor, 'active', 'Alpha', 'newest', 3, cutoff);
  assert page->'view' = '{"items":[],"page":1,"totalPages":1,"totalCount":0}'::jsonb;
  page := public.tutor_assignment_page(tutor, 'active', 'hidden', 'newest', 1, cutoff);
  assert page #>> '{view,totalCount}' = '0';
  page := public.tutor_assignment_page(tutor, 'reviewed', '', 'newest', 1, cutoff);
  assert (page #>> '{view,items,0,id}')::uuid = fixture_id(6);

  page := public.tutor_assignment_page(tutor, 'archived', '', 'newest', 2, cutoff);
  assert page->'view' @> '{"page":2,"totalCount":1201,"totalPages":101}';
  assert jsonb_array_length(page #> '{view,items}') = 12;
  assert (page #>> '{view,items,0,id}')::uuid = fixture_id(22);
  page := public.tutor_assignment_page(tutor, 'archived', '', 'newest', 999, cutoff);
  assert page #>> '{view,page}' = '101';
  assert jsonb_array_length(page #> '{view,items}') = 1;
  assert (page #>> '{view,items,0,id}')::uuid = fixture_id(1210);
  page := public.tutor_assignment_page(tutor, 'archived', 'find me', 'newest', 1, cutoff);
  assert page #>> '{view,totalCount}' = '1';
  assert (page #>> '{view,items,0,id}')::uuid = fixture_id(1210);

  page := public.tutor_assignment_page(fixture_id(902), 'active', '', 'newest', 1, cutoff);
  assert page->'counts' = '{"active":0,"reviewed":0,"archived":0}'::jsonb;
  perform set_config('request.jwt.claim.sub', fixture_id(902)::text, true);
  page := public.tutor_assignment_page(fixture_id(902), 'active', '', 'newest', 1, cutoff);
  assert page #>> '{view,totalCount}' = '0';
end;
$$;
rollback;

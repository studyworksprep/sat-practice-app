-- Disposable PostgreSQL only. Test the two save/removal orderings separately.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
create role anon;
create role authenticated;
create schema auth;
create function public.u(text) returns uuid language sql immutable as $$ select md5($1)::uuid $$;
create function auth.uid() returns uuid language sql stable as $$ select public.u('owner') $$;
create function public.is_demo() returns boolean language sql stable as $$ select false $$;

create table public.profiles (id uuid primary key, role text);
create table public.manager_teacher_assignments (manager_id uuid, teacher_id uuid);
create table public.assignments_v2 (
  id uuid primary key, teacher_id uuid default auth.uid(), assignment_type text default 'questions',
  test_type text, question_ids uuid[], created_at timestamptz default now(), deleted_at timestamptz, updated_by uuid
);
create table public.assignment_students_v2 (assignment_id uuid, student_id uuid, completed_at timestamptz);
create table public.practice_sessions (
  id uuid primary key, user_id uuid, test_type text, question_ids jsonb, filter_criteria jsonb,
  status text default 'in_progress', draft_answers jsonb default '{}', created_at timestamptz default now()
);
create table public.act_attempts (
  user_id uuid, question_id uuid, created_at timestamptz default now(), source text default 'practice'
);
create table public.attempts (like public.act_attempts including defaults, context_type text, context_id uuid);

-- These rows predate the session columns and must remain unmodified.
insert into attempts (user_id, question_id) values (u('student'), u('legacy'));
insert into act_attempts (user_id, question_id) values (u('student'), u('legacy'));
\ir ../../supabase/migrations/20261214212840_practice_session_attribution.sql

insert into profiles values (auth.uid(), 'teacher');
insert into assignments_v2 (id, test_type, question_ids)
select u(bank || label), bank, array[u(case when label = 'old' then 'legacy' else 'shared' end)]
from unnest(array['sat','act']) banks(bank) cross join unnest(array['a','b','blank','old']) copies(label);
insert into assignment_students_v2 (assignment_id, student_id) select id, u('student') from assignments_v2;
insert into practice_sessions (id, user_id, test_type, question_ids, filter_criteria)
select u(id::text), u('student'), test_type, to_jsonb(question_ids), jsonb_build_object('assignment_id', id)
from assignments_v2;

-- Each session may independently answer the same item. The blank copies
-- have the very same item and issue date but no attempt of their own.
insert into attempts (user_id, question_id, practice_session_id, context_type, context_id)
select u('student'), u('shared'), u(id::text), 'assignment', id from assignments_v2 where id in (u('sata'), u('satb'));
insert into act_attempts (user_id, question_id, practice_session_id, context_type, context_id)
select u('student'), u('shared'), u(id::text), 'assignment', id from assignments_v2 where id in (u('acta'), u('actb'));

do $$
declare
  bank text;
begin
  assert (select count(*) = 2 from attempts where practice_session_id is not null);
  assert (select count(*) = 2 from act_attempts where practice_session_id is not null);
  begin
    insert into attempts select * from attempts where context_id = u('sata');
    raise exception 'Duplicate SAT answer accepted';
  exception when unique_violation then null;
  end;
  begin
    insert into act_attempts select * from act_attempts where context_id = u('acta');
    raise exception 'Duplicate ACT answer accepted';
  exception when unique_violation then null;
  end;
  begin
    update attempts set user_id = u('other') where context_id = u('sata');
    raise exception 'Mismatched session owner accepted';
  exception when check_violation then null;
  end;
  begin
    update act_attempts set context_id = u('actb') where context_id = u('acta');
    raise exception 'Mismatched ACT assignment accepted';
  exception when check_violation then null;
  end;

  foreach bank in array array['sat','act'] loop
    assert delete_unstarted_assignment_recipient(u(bank || 'a'), u('student')) = 'started';
    assert delete_unstarted_assignment_recipient(u(bank || 'old'), u('student')) = 'started';
    assert delete_unstarted_assignment_recipient(u(bank || 'blank'), u('student')) = 'assignment_deleted';
  end loop;
end;
$$;

-- A stale save after removal belongs to the now-standalone session.
insert into attempts (user_id, question_id, practice_session_id, context_type, context_id)
values (u('student'), u('shared'), u(u('satblank')::text), 'assignment', u('satblank'));
insert into act_attempts (user_id, question_id, practice_session_id, context_type, context_id)
values (u('student'), u('shared'), u(u('actblank')::text), 'assignment', u('actblank'));

-- Session cleanup retains the original context of work that was saved first.
delete from practice_sessions where filter_criteria->>'assignment_id' in (u('sata')::text, u('acta')::text);
do $$
begin
  assert exists (select 1 from attempts where practice_session_id = u(u('satblank')::text)
    and context_type = 'practice' and context_id = practice_session_id);
  assert exists (select 1 from act_attempts where practice_session_id = u(u('actblank')::text)
    and context_type = 'practice' and context_id = practice_session_id);
  assert exists (select 1 from attempts where context_id = u('sata') and practice_session_id is null);
  assert exists (select 1 from act_attempts where context_id = u('acta') and practice_session_id is null);
  assert exists (select 1 from attempts where question_id = u('legacy') and context_id is null);
  assert exists (select 1 from act_attempts where question_id = u('legacy') and context_id is null);
end;
$$;

rollback;
\echo 'practice-session-attribution: all checks passed'

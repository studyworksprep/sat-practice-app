-- No rewrite or guessed backfill. Old clients can continue to write while
-- the app rolls out. Keep the original context even if the session is removed.
set local lock_timeout = '4s';
alter table public.attempts
  add column if not exists practice_session_id uuid references public.practice_sessions(id) on delete set null;
alter table public.act_attempts
  add column if not exists practice_session_id uuid references public.practice_sessions(id) on delete set null,
  add column if not exists context_type text check (context_type in ('assignment','practice','review','training','test')),
  add column if not exists context_id uuid;

-- PG arbitrates two submits that both observed an unanswered question.
create unique index if not exists attempts_per_practice_session
  on public.attempts (practice_session_id, question_id) where practice_session_id is not null;
create unique index if not exists act_attempts_per_practice_session
  on public.act_attempts (practice_session_id, question_id) where practice_session_id is not null;
create index if not exists act_attempts_assignment_context
  on public.act_attempts (context_id, user_id) where context_type = 'assignment';

-- Keep the December 7 removal contract. An answer that commits first
-- prevents removal, and a later answer remains standalone practice.
-- Remove one student's assignment while keeping the shared assignment and
-- all practice, test, and lesson records. Retire the parent when it is empty.
create or replace function public.delete_unstarted_assignment_recipient(
  p_assignment_id uuid,
  p_student_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  actor_role text;
  assignment public.assignments_v2%rowtype;
  enrollment public.assignment_students_v2%rowtype;
begin
  select role into actor_role from public.profiles where id = actor_id;
  if actor_role is null or actor_role not in ('teacher', 'manager', 'admin') or public.is_demo() then
    raise exception 'Assignment deletion is restricted to staff' using errcode = '42501';
  end if;

  -- Serialize changes to the recipient list, including removal of the last
  -- recipient and concurrent inserts through the assignment foreign key.
  select a.* into assignment
  from public.assignments_v2 a
  where a.id = p_assignment_id and a.deleted_at is null
    and (
      a.teacher_id = actor_id or actor_role = 'admin'
      or (actor_role = 'manager' and exists (
        select 1 from public.manager_teacher_assignments m
        where m.manager_id = actor_id and m.teacher_id = a.teacher_id
      ))
    )
  for update of a;

  if not found then
    return 'unavailable';
  end if;

  select s.* into enrollment
  from public.assignment_students_v2 s
  where s.assignment_id = p_assignment_id and s.student_id = p_student_id
  for update of s;

  if not found then
    return 'unavailable';
  end if;

  -- Freeze drafts while checking them and detaching any empty sessions.
  perform 1 from public.practice_sessions s
  where s.user_id = p_student_id
    and s.filter_criteria->>'assignment_id' = p_assignment_id::text
  for update of s;

  if enrollment.completed_at is not null
    or exists (
      select 1 from public.practice_sessions s
      where s.user_id = p_student_id
        and s.filter_criteria->>'assignment_id' = p_assignment_id::text
        and (s.status = 'completed' or s.draft_answers <> '{}'::jsonb)
    ) then
    return 'started';
  end if;

  if assignment.assignment_type in ('questions', 'lesson_pack') then
    if assignment.test_type = 'act' then
      -- Use explicit assignment membership. Keep the conservative
      -- time-window check only for ACT history with no recorded origin.
      if exists (
        select 1 from public.act_attempts a
        where a.user_id = p_student_id and (
          (a.context_type = 'assignment' and a.context_id = p_assignment_id)
          or (a.practice_session_id is null and a.context_type is null and a.context_id is null
              and a.question_id = any(assignment.question_ids)
              and a.created_at >= assignment.created_at)
        )
      ) then
        return 'started';
      end if;
    elsif exists (
      select 1 from public.attempts a
      where a.user_id = p_student_id and a.context_type = 'assignment'
        and a.context_id = p_assignment_id
    ) or exists (
      -- Older session answers may predate assignment attribution.
      select 1 from public.practice_sessions s
      join public.attempts a
        on a.user_id = s.user_id and a.created_at >= s.created_at
        and s.question_ids ? a.question_id::text
      where s.user_id = p_student_id
        and s.filter_criteria->>'assignment_id' = p_assignment_id::text
        and a.context_type is null
    ) then
      return 'started';
    end if;
  elsif assignment.assignment_type = 'lesson' then
    if exists (
      select 1 from public.lesson_progress p
      where p.student_id = p_student_id and p.lesson_id = assignment.lesson_id
        and (cardinality(p.completed_blocks) > 0 or p.check_answers <> '{}'::jsonb
             or p.completed_at is not null)
    ) then
      return 'started';
    end if;
  elsif assignment.assignment_type = 'practice_test' then
    -- Test launches use the test/form rather than an assignment id.
    -- Treat a current run or a run within the assignment window as work.
    if (assignment.test_type = 'act' and exists (
      select 1 from public.act_practice_test_attempts a
      where a.user_id = p_student_id and a.source_test = assignment.act_source_test
        and (a.status = 'in_progress' or greatest(a.started_at, a.finished_at) >= enrollment.created_at)
    )) or (assignment.test_type <> 'act' and exists (
      select 1 from public.practice_test_attempts_v2 a
      where a.user_id = p_student_id and a.practice_test_id = assignment.practice_test_id
        and (a.status = 'in_progress' or greatest(a.started_at, a.finished_at) >= enrollment.created_at)
    )) then
      return 'started';
    end if;
  else
    raise exception 'Unsupported assignment type';
  end if;

  -- Leave an already-open blank runner usable as standalone practice.
  -- A response arriving during removal still has a session and history.
  update public.practice_sessions
  set filter_criteria = filter_criteria - 'assignment_id'
  where user_id = p_student_id and filter_criteria->>'assignment_id' = p_assignment_id::text;

  -- The existing enrollment-delete trigger also removes pending study-plan
  -- tasks for this student and assignment.
  delete from public.assignment_students_v2
  where assignment_id = p_assignment_id and student_id = p_student_id;

  if not exists (
    select 1 from public.assignment_students_v2 where assignment_id = p_assignment_id
  ) then
    update public.assignments_v2
    set deleted_at = now(), updated_by = actor_id
    where id = p_assignment_id;
    return 'assignment_deleted';
  end if;
  return 'student_removed';
end;
$$;

revoke all on function public.delete_unstarted_assignment_recipient(uuid, uuid) from public, anon;
grant execute on function public.delete_unstarted_assignment_recipient(uuid, uuid) to authenticated;

-- A stale assignment page can read enrollment before it is removed. Check
-- again at session creation, and lock the enrollment until the insert commits.
-- For an answer already in flight, retain the answer as ordinary practice
-- if removal committed before its write.
create or replace function public.guard_assignment_practice_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_assignment_id uuid;
begin
  if tg_table_name in ('attempts','act_attempts') then
    linked_assignment_id := new.context_id;
  else
    linked_assignment_id := (new.filter_criteria->>'assignment_id')::uuid;
  end if;

  perform 1
  from public.assignment_students_v2 s
  where s.assignment_id = linked_assignment_id and s.student_id = new.user_id
  for key share of s;

  if not found then
    if tg_table_name in ('attempts','act_attempts') then
      new.context_type := case when new.practice_session_id is not null then 'practice' end;
      new.context_id := new.practice_session_id;
    else
      raise exception 'This assignment is no longer assigned to this student';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_assignment_practice_link() from public, anon, authenticated;

create or replace trigger guard_assignment_session_link
before insert on public.practice_sessions
for each row when (new.filter_criteria->>'assignment_id' is not null)
execute function public.guard_assignment_practice_link();

create or replace trigger guard_assignment_answer_link
before insert on public.attempts
for each row when (new.context_type = 'assignment' and new.context_id is not null)
execute function public.guard_assignment_practice_link();

create or replace trigger guard_assignment_act_answer_link
before insert on public.act_attempts
for each row when (new.context_type = 'assignment' and new.context_id is not null)
execute function public.guard_assignment_practice_link();

-- Check the recorded session against the writer's own visible row. This
-- trigger runs after the assignment guard (triggers run alphabetically).
create or replace function public.validate_practice_attempt_origin()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.practice_sessions p
    where p.id = new.practice_session_id and p.user_id = new.user_id
      and p.test_type = case when tg_table_name = 'act_attempts' then 'act' else 'sat' end
      and p.question_ids ? new.question_id::text
      and case when p.filter_criteria->>'assignment_id' is not null
        then new.context_type = 'assignment' and new.context_id::text = p.filter_criteria->>'assignment_id'
        else new.context_type in ('practice','review','training','test') and new.context_id = p.id end
  ) then
    raise exception 'Invalid practice session for this answer' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.validate_practice_attempt_origin() from public, anon, authenticated;

create or replace trigger validate_attempt_origin
before insert or update of practice_session_id, context_type, context_id, question_id, user_id on public.attempts
for each row when (new.practice_session_id is not null)
execute function public.validate_practice_attempt_origin();

create or replace trigger validate_act_attempt_origin
before insert or update of practice_session_id, context_type, context_id, question_id, user_id on public.act_attempts
for each row when (new.practice_session_id is not null)
execute function public.validate_practice_attempt_origin();

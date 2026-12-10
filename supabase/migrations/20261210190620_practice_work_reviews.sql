-- =========================================================
-- "Reviewed" flag on a student's self-started work
-- =========================================================
--
-- The tutor's student Overview (Recent work card) lists assignments
-- and the practice the student started on their own: practice and
-- review sets (practice_sessions without an assignment) and practice
-- tests taken outside an assignment (practice_test_attempts_v2,
-- act_practice_test_attempts). Assignments already carry a Reviewed
-- mark on assignment_students_v2 (20261115152919). This adds the same
-- mark for self-started work, one row per reviewed item.
--
-- item_kind says which table item_id points into:
--   session   practice_sessions.id
--   sat_test  practice_test_attempts_v2.id
--   act_test  act_practice_test_attempts.id
-- No foreign key (three parent tables); set_practice_work_reviewed()
-- checks the item exists and belongs to the student before writing.
--
-- Reads: staff who can view the student (is_teacher() and
-- can_view(student_id)). Writes: only set_practice_work_reviewed(), a
-- SECURITY DEFINER function with the same gate as
-- set_assignment_reviewed(). No insert/update/delete policies, so the
-- table is read-only through RLS.

create table if not exists public.practice_work_reviews (
  item_kind text not null check (item_kind in ('session', 'sat_test', 'act_test')),
  item_id uuid not null,
  student_id uuid not null references public.profiles(id) on delete cascade,
  reviewed_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  primary key (item_kind, item_id)
);

create index if not exists practice_work_reviews_student_idx
  on public.practice_work_reviews (student_id);

comment on table public.practice_work_reviews is
  'Tutor''s Reviewed mark on a student''s self-started practice set or practice test (set_practice_work_reviewed). A row means reviewed; no row means not yet.';

alter table public.practice_work_reviews enable row level security;

drop policy if exists practice_work_reviews_staff_read on public.practice_work_reviews;
create policy practice_work_reviews_staff_read on public.practice_work_reviews
  for select to authenticated
  using (is_teacher() and can_view(student_id));

revoke all on public.practice_work_reviews from anon;
grant select on public.practice_work_reviews to authenticated;

-- ── set_practice_work_reviewed(kind, item, reviewed) ────────────────
-- Marks or clears the flag on one self-started item. Marking an
-- already-reviewed item keeps who marked it and when.
create or replace function public.set_practice_work_reviewed(
  p_kind text,
  p_item uuid,
  p_reviewed boolean
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_actor uuid := auth.uid();
  v_student uuid;
  v_row practice_work_reviews%rowtype;
  v_name text;
begin
  if not is_teacher() then
    raise exception 'Tutor, manager or admin only';
  end if;
  if is_demo() then
    raise exception 'Demo accounts are read-only';
  end if;
  if p_kind is null or p_item is null or p_reviewed is null then
    raise exception 'Kind, item and reviewed are required';
  end if;

  if p_kind = 'session' then
    select user_id into v_student from practice_sessions where id = p_item;
  elsif p_kind = 'sat_test' then
    select user_id into v_student from practice_test_attempts_v2 where id = p_item;
  elsif p_kind = 'act_test' then
    select user_id into v_student from act_practice_test_attempts where id = p_item;
  else
    raise exception 'Unknown kind %', p_kind;
  end if;

  if v_student is null then
    raise exception 'No such practice work';
  end if;
  if not can_view(v_student) then
    raise exception 'You do not have access to this student';
  end if;

  if not p_reviewed then
    delete from practice_work_reviews where item_kind = p_kind and item_id = p_item;
    return jsonb_build_object('item_kind', p_kind, 'item_id', p_item, 'student_id', v_student,
      'reviewed_at', null, 'reviewed_by', null, 'reviewed_by_name', null);
  end if;

  insert into practice_work_reviews (item_kind, item_id, student_id, reviewed_by)
  values (p_kind, p_item, v_student, v_actor)
  on conflict (item_kind, item_id) do nothing;

  select * into v_row from practice_work_reviews where item_kind = p_kind and item_id = p_item;

  select nullif(trim(coalesce(tutor_name, concat_ws(' ', first_name, last_name))), '')
    into v_name
    from profiles
   where id = v_row.reviewed_by;

  return jsonb_build_object(
    'item_kind', v_row.item_kind,
    'item_id', v_row.item_id,
    'student_id', v_row.student_id,
    'reviewed_at', v_row.reviewed_at,
    'reviewed_by', v_row.reviewed_by,
    'reviewed_by_name', v_name
  );
end;
$function$;

revoke all on function public.set_practice_work_reviewed(text, uuid, boolean) from public;
revoke all on function public.set_practice_work_reviewed(text, uuid, boolean) from anon;
grant execute on function public.set_practice_work_reviewed(text, uuid, boolean) to authenticated;

comment on function public.set_practice_work_reviewed(text, uuid, boolean) is
  'Mark (or clear) a student''s self-started practice set or practice test as reviewed. Tutor, manager or admin who can view the student.';

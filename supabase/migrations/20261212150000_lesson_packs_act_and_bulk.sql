-- =========================================================
-- Lesson packs: ACT packs, one-call writes, list rollup
-- =========================================================
-- A pack now belongs to one test. `lesson_packs.test_type` says
-- which; SAT packs keep their rows in lesson_pack_questions
-- (FK -> questions_v2) and ACT packs keep theirs in the new
-- lesson_pack_act_questions (FK -> act_questions). Two junction
-- tables rather than one polymorphic column so both keep a real
-- foreign key and ON DELETE CASCADE, and so this migration is
-- purely additive: code deployed before it keeps working.
--
-- A pack is single-test because an assignment is (assignments_v2
-- .test_type picks the runner, the attempts table and the report).
--
-- Also here, for the builder's speed:
--   lesson_pack_add_questions   add up to N questions in one call
--   lesson_pack_set_order       rewrite the order in one statement
--                               (was one UPDATE per question)
--   lesson_pack_items           both junctions as one relation,
--                               with an is_available flag
--   lesson_pack_overview        one row per pack for the list page
-- (ACT filter options come from the existing act_practice_taxonomy
-- view, SAT ones from published_question_taxonomy.)
--
-- Everything is SECURITY INVOKER: the existing owner/admin RLS on
-- lesson_packs decides who can read or write.

-- ─── lesson_packs.test_type ───────────────────────────────
alter table public.lesson_packs
  add column if not exists test_type text not null default 'sat'
    check (test_type in ('sat', 'act'));

comment on column public.lesson_packs.test_type is
  'Which bank the pack draws from. sat rows live in lesson_pack_questions, act rows in lesson_pack_act_questions. Can only change while the pack is empty.';

-- ─── lesson_pack_act_questions ────────────────────────────
create table if not exists public.lesson_pack_act_questions (
  pack_id uuid not null references public.lesson_packs(id) on delete cascade,
  question_id uuid not null references public.act_questions(id) on delete cascade,
  position int not null check (position >= 0),
  added_at timestamptz not null default now(),
  primary key (pack_id, question_id)
);

create index if not exists idx_lesson_pack_act_questions_pack_position
  on public.lesson_pack_act_questions (pack_id, position);
create index if not exists idx_lesson_pack_act_questions_question
  on public.lesson_pack_act_questions (question_id);

drop trigger if exists lesson_pack_act_questions_touch_pack
  on public.lesson_pack_act_questions;
create trigger lesson_pack_act_questions_touch_pack
  after insert or update or delete on public.lesson_pack_act_questions
  for each row execute function public.tg_lesson_pack_questions_touch_pack();

alter table public.lesson_pack_act_questions enable row level security;

drop policy if exists lesson_pack_act_questions_owner_all on public.lesson_pack_act_questions;
create policy lesson_pack_act_questions_owner_all on public.lesson_pack_act_questions
  for all
  using (
    exists (
      select 1 from public.lesson_packs p
       where p.id = lesson_pack_act_questions.pack_id
         and p.teacher_id = (select auth.uid())
    )
  )
  with check (
    exists (
      select 1 from public.lesson_packs p
       where p.id = lesson_pack_act_questions.pack_id
         and p.teacher_id = (select auth.uid())
    )
  );

drop policy if exists lesson_pack_act_questions_admin_all on public.lesson_pack_act_questions;
create policy lesson_pack_act_questions_admin_all on public.lesson_pack_act_questions
  for all
  using ((select is_admin()))
  with check ((select is_admin()));

revoke all on public.lesson_pack_act_questions from anon;

-- ─── Keep each junction to its own test ───────────────────
-- A row may only land in the junction that matches its pack's
-- test_type, and test_type may only change while both junctions are
-- empty for that pack. Enforced here so a direct table write can't
-- produce a pack the app would half-render.
create or replace function public.tg_lesson_pack_junction_test_type()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_type text;
begin
  select test_type into v_type from public.lesson_packs where id = new.pack_id;
  -- Not found also covers a pack the caller's RLS hides.
  if v_type is null then
    raise exception 'Lesson pack not found.' using errcode = 'check_violation';
  end if;
  if v_type <> tg_argv[0] then
    raise exception 'This is an % pack; it cannot hold % questions.',
      upper(v_type), upper(tg_argv[0])
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists lesson_pack_questions_test_type on public.lesson_pack_questions;
create trigger lesson_pack_questions_test_type
  before insert on public.lesson_pack_questions
  for each row execute function public.tg_lesson_pack_junction_test_type('sat');

drop trigger if exists lesson_pack_act_questions_test_type on public.lesson_pack_act_questions;
create trigger lesson_pack_act_questions_test_type
  before insert on public.lesson_pack_act_questions
  for each row execute function public.tg_lesson_pack_junction_test_type('act');

create or replace function public.tg_lesson_packs_guard_test_type()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.test_type is distinct from old.test_type and (
       exists (select 1 from public.lesson_pack_questions where pack_id = new.id)
    or exists (select 1 from public.lesson_pack_act_questions where pack_id = new.id)
  ) then
    raise exception 'Remove the questions from this pack before switching it between SAT and ACT.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists lesson_packs_guard_test_type on public.lesson_packs;
create trigger lesson_packs_guard_test_type
  before update of test_type on public.lesson_packs
  for each row execute function public.tg_lesson_packs_guard_test_type();

-- ─── lesson_pack_items ────────────────────────────────────
-- Both junctions as one relation. is_available is the same rule the
-- student-facing pickers use: SAT published + not broken + not
-- deleted; ACT not broken + not deleted.
create or replace view public.lesson_pack_items
with (security_invoker = true) as
  select lq.pack_id, lq.question_id, lq.position, lq.added_at,
         'sat'::text as test_type,
         (q.is_published and not q.is_broken and q.deleted_at is null) as is_available
    from public.lesson_pack_questions lq
    join public.questions_v2 q on q.id = lq.question_id
  union all
  select la.pack_id, la.question_id, la.position, la.added_at,
         'act'::text as test_type,
         (not a.is_broken and a.deleted_at is null) as is_available
    from public.lesson_pack_act_questions la
    join public.act_questions a on a.id = la.question_id;

-- ─── lesson_pack_overview ─────────────────────────────────
-- One row per pack for the list page and the assignment picker:
-- counts plus how often the pack has been assigned. Replaces a
-- packs query + a junction scan bucketed in JS.
create or replace view public.lesson_pack_overview
with (security_invoker = true) as
  select p.id, p.teacher_id, p.name, p.description, p.test_type,
         p.created_at, p.updated_at,
         coalesce(i.question_count, 0)  as question_count,
         coalesce(i.available_count, 0) as available_count,
         coalesce(a.assignment_count, 0) as assignment_count,
         a.last_assigned_at
    from public.lesson_packs p
    left join lateral (
      select count(*)::int as question_count,
             count(*) filter (where it.is_available)::int as available_count
        from public.lesson_pack_items it
       where it.pack_id = p.id
    ) i on true
    left join lateral (
      select count(*)::int as assignment_count,
             max(av.created_at) as last_assigned_at
        from public.assignments_v2 av
       where av.lesson_pack_id = p.id
         and av.deleted_at is null
    ) a on true;

revoke all on public.lesson_pack_items from anon;
revoke all on public.lesson_pack_overview from anon;
grant select on public.lesson_pack_items to authenticated;
grant select on public.lesson_pack_overview to authenticated;

-- ─── lesson_pack_add_questions ────────────────────────────
-- Appends questions to the end of a pack in the order given and
-- returns the ids that were actually added, in pack order. Skips
-- ids already in the pack, ids that are not assignable (unpublished,
-- broken, deleted, or a lesson drill), and anything past the cap.
-- The row lock on the pack serializes concurrent adds so two tabs
-- can't hand out the same position or overshoot the cap.
create or replace function public.lesson_pack_add_questions(
  p_pack_id uuid,
  p_question_ids uuid[]
)
returns uuid[]
language plpgsql
set search_path = public
as $$
declare
  c_cap constant int := 200;
  v_type text;
  v_count int;
  v_next int;
  v_added uuid[];
begin
  select test_type into v_type
    from public.lesson_packs
   where id = p_pack_id
     for update;
  if v_type is null then
    raise exception 'Lesson pack not found.' using errcode = 'no_data_found';
  end if;

  if v_type = 'act' then
    select count(*), coalesce(max(position), -1) + 1 into v_count, v_next
      from public.lesson_pack_act_questions where pack_id = p_pack_id;

    with wanted as (
      select u.id, min(u.ord) as ord
        from unnest(p_question_ids) with ordinality as u(id, ord)
       group by u.id
    ), eligible as (
      select w.id, row_number() over (order by w.ord) as rn
        from wanted w
        join public.act_questions a on a.id = w.id
       where not a.is_broken and a.deleted_at is null
         and not exists (
           select 1 from public.lesson_pack_act_questions x
            where x.pack_id = p_pack_id and x.question_id = w.id)
    ), ins as (
      insert into public.lesson_pack_act_questions (pack_id, question_id, position)
      select p_pack_id, e.id, v_next + e.rn - 1
        from eligible e
       where e.rn <= greatest(c_cap - v_count, 0)
      returning question_id, position
    )
    select coalesce(array_agg(question_id order by position), '{}') into v_added from ins;
  else
    select count(*), coalesce(max(position), -1) + 1 into v_count, v_next
      from public.lesson_pack_questions where pack_id = p_pack_id;

    with wanted as (
      select u.id, min(u.ord) as ord
        from unnest(p_question_ids) with ordinality as u(id, ord)
       group by u.id
    ), eligible as (
      select w.id, row_number() over (order by w.ord) as rn
        from wanted w
        join public.questions_v2 q on q.id = w.id
       where q.is_published and not q.is_broken and q.deleted_at is null
         and q.pool <> 'lesson_drill'
         and not exists (
           select 1 from public.lesson_pack_questions x
            where x.pack_id = p_pack_id and x.question_id = w.id)
    ), ins as (
      insert into public.lesson_pack_questions (pack_id, question_id, position)
      select p_pack_id, e.id, v_next + e.rn - 1
        from eligible e
       where e.rn <= greatest(c_cap - v_count, 0)
      returning question_id, position
    )
    select coalesce(array_agg(question_id order by position), '{}') into v_added from ins;
  end if;

  return v_added;
end;
$$;

-- ─── lesson_pack_set_order ────────────────────────────────
-- Rewrites every position in one statement. The id list must be
-- exactly the pack's current contents; anything else means another
-- tab changed the pack and the caller should reload.
create or replace function public.lesson_pack_set_order(
  p_pack_id uuid,
  p_question_ids uuid[]
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_type text;
  v_have int;
  v_match int;
  v_want int;
begin
  select test_type into v_type
    from public.lesson_packs
   where id = p_pack_id
     for update;
  if v_type is null then
    raise exception 'Lesson pack not found.' using errcode = 'no_data_found';
  end if;

  select count(distinct id) into v_want from unnest(p_question_ids) as u(id);

  if v_type = 'act' then
    select count(*), count(*) filter (where question_id = any(p_question_ids))
      into v_have, v_match
      from public.lesson_pack_act_questions where pack_id = p_pack_id;
  else
    select count(*), count(*) filter (where question_id = any(p_question_ids))
      into v_have, v_match
      from public.lesson_pack_questions where pack_id = p_pack_id;
  end if;

  if v_have <> v_want or v_match <> v_want
     or v_want <> coalesce(array_length(p_question_ids, 1), 0) then
    raise exception 'pack_changed' using errcode = 'serialization_failure';
  end if;

  if v_type = 'act' then
    update public.lesson_pack_act_questions t
       set position = u.ord - 1
      from unnest(p_question_ids) with ordinality as u(id, ord)
     where t.pack_id = p_pack_id and t.question_id = u.id
       and t.position is distinct from u.ord - 1;
  else
    update public.lesson_pack_questions t
       set position = u.ord - 1
      from unnest(p_question_ids) with ordinality as u(id, ord)
     where t.pack_id = p_pack_id and t.question_id = u.id
       and t.position is distinct from u.ord - 1;
  end if;
end;
$$;

revoke all on function public.lesson_pack_add_questions(uuid, uuid[]) from public, anon;
revoke all on function public.lesson_pack_set_order(uuid, uuid[]) from public, anon;
grant execute on function public.lesson_pack_add_questions(uuid, uuid[]) to authenticated;
grant execute on function public.lesson_pack_set_order(uuid, uuid[]) to authenticated;

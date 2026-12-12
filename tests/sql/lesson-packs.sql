-- Lesson packs: ACT junction, one-call writes and rollup views.
-- Empty disposable PostgreSQL database only; everything rolls back.
-- Applies the two lesson-pack migrations on a minimal stand-in schema
-- and checks ownership (RLS), the single-test rule, add / reorder
-- behaviour, availability and grants.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth, public to authenticated, anon;
-- Emulate hosted defaults so the migration's revokes are exercised.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create table public.profiles (id uuid primary key, role text not null);
create function public.is_admin() returns boolean language sql stable as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;
create table public.questions_v2 (
  id uuid primary key default gen_random_uuid(),
  is_published boolean not null default true,
  is_broken boolean not null default false,
  deleted_at timestamptz,
  pool text not null default 'standard'
);
create table public.act_questions (
  id uuid primary key default gen_random_uuid(),
  is_broken boolean not null default false,
  deleted_at timestamptz
);
create table public.assignments_v2 (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid,
  lesson_pack_id uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);

\i supabase/migrations/create_lesson_packs.sql
\i supabase/migrations/20261212150000_lesson_packs_act_and_bulk.sql

insert into profiles values
  ('10000000-0000-0000-0000-000000000001', 'teacher'),
  ('10000000-0000-0000-0000-000000000002', 'teacher');
insert into questions_v2 (id, is_published, is_broken, deleted_at, pool) values
  ('a0000000-0000-0000-0000-000000000001', true,  false, null, 'standard'),
  ('a0000000-0000-0000-0000-000000000002', true,  false, null, 'standard'),
  ('a0000000-0000-0000-0000-000000000003', true,  false, null, 'opt_in'),
  ('a0000000-0000-0000-0000-000000000004', false, false, null, 'standard'),
  ('a0000000-0000-0000-0000-000000000005', true,  true,  null, 'standard'),
  ('a0000000-0000-0000-0000-000000000006', true,  false, now(), 'standard'),
  ('a0000000-0000-0000-0000-000000000007', true,  false, null, 'lesson_drill');
insert into questions_v2 (id) select ('b0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid from generate_series(1, 210) n;
insert into act_questions (id, is_broken, deleted_at) values
  ('c0000000-0000-0000-0000-000000000001', false, null),
  ('c0000000-0000-0000-0000-000000000002', false, null),
  ('c0000000-0000-0000-0000-000000000003', true,  null),
  ('c0000000-0000-0000-0000-000000000004', false, now());
insert into lesson_packs (id, teacher_id, name, test_type) values
  ('d0000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'SAT pack', 'sat'),
  ('d0000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'ACT pack', 'act'),
  ('d0000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001', 'Big pack', 'sat'),
  ('d0000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000002', 'Other tutor', 'sat');
insert into assignments_v2 (teacher_id, lesson_pack_id, deleted_at) values
  ('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', null),
  ('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', null),
  ('10000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', now());
grant select on profiles, questions_v2, act_questions, assignments_v2 to authenticated;

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);

do $$
declare
  added uuid[];
  big uuid[];
begin
  -- Add: keeps the given order, skips duplicates in the input and
  -- everything a student could not be served.
  added := lesson_pack_add_questions('d0000000-0000-0000-0000-000000000001', array[
    'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003',
    'a0000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000005',
    'a0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000007',
    'c0000000-0000-0000-0000-000000000001']::uuid[]);
  assert added = array['a0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001',
    'a0000000-0000-0000-0000-000000000003']::uuid[], format('Unexpected SAT add: %s', added);
  assert (select array_agg(position order by position) from lesson_pack_questions
           where pack_id = 'd0000000-0000-0000-0000-000000000001') = array[0, 1, 2], 'Positions not contiguous';

  -- A second add skips what is already there and appends after it.
  added := lesson_pack_add_questions('d0000000-0000-0000-0000-000000000001',
    array['a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001']::uuid[]);
  assert added = array['b0000000-0000-0000-0000-000000000001']::uuid[], 'Re-add was not idempotent';
  assert (select position from lesson_pack_questions where question_id = 'b0000000-0000-0000-0000-000000000001') = 3,
    'Append position wrong';

  -- ACT pack: ACT ids only, visible ones only.
  added := lesson_pack_add_questions('d0000000-0000-0000-0000-000000000002', array[
    'c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001',
    'c0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000004',
    'a0000000-0000-0000-0000-000000000001']::uuid[]);
  assert added = array['c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001']::uuid[],
    format('Unexpected ACT add: %s', added);
  assert not exists (select from lesson_pack_questions where pack_id = 'd0000000-0000-0000-0000-000000000002'),
    'ACT pack wrote SAT rows';

  -- Cap: 200 per pack, across calls.
  select array_agg(id order by id) into big from questions_v2 where id::text like 'b0000000%';
  added := lesson_pack_add_questions('d0000000-0000-0000-0000-000000000003', big);
  assert cardinality(added) = 200, format('Cap not applied: %s', cardinality(added));
  added := lesson_pack_add_questions('d0000000-0000-0000-0000-000000000003', big);
  assert cardinality(added) = 0, 'Cap overshot on second call';

  -- Reorder: one statement, exact-set check.
  perform lesson_pack_set_order('d0000000-0000-0000-0000-000000000001', array[
    'b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
    'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002']::uuid[]);
  assert (select array_agg(question_id order by position) from lesson_pack_questions
           where pack_id = 'd0000000-0000-0000-0000-000000000001') = array[
    'b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
    'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002']::uuid[], 'Order not saved';
end; $$;

-- Reorder with a stale list (missing, extra or repeated ids) is refused.
do $$
declare
  bad uuid[];
  lists uuid[][] := array[
    array['b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
          'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001'],
    array['b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000003',
          'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000002']]::uuid[][];
begin
  foreach bad slice 1 in array lists loop
    begin
      perform lesson_pack_set_order('d0000000-0000-0000-0000-000000000001', bad);
      raise exception 'Stale order unexpectedly accepted';
    exception when serialization_failure then null;
    end;
  end loop;
  begin
    perform lesson_pack_set_order('d0000000-0000-0000-0000-000000000001',
      array['b0000000-0000-0000-0000-000000000001']::uuid[]);
    raise exception 'Short order unexpectedly accepted';
  exception when serialization_failure then null;
  end;
end; $$;

-- One test per pack: wrong-junction writes and a switch on a
-- non-empty pack are refused; an emptied pack can switch.
do $$ begin
  begin
    insert into lesson_pack_act_questions (pack_id, question_id, position)
    values ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 9);
    raise exception 'ACT row accepted into an SAT pack';
  exception when check_violation then null;
  end;
  begin
    insert into lesson_pack_questions (pack_id, question_id, position)
    values ('d0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001', 9);
    raise exception 'SAT row accepted into an ACT pack';
  exception when check_violation then null;
  end;
  begin
    update lesson_packs set test_type = 'act' where id = 'd0000000-0000-0000-0000-000000000001';
    raise exception 'Non-empty pack switched test';
  exception when check_violation then null;
  end;
  delete from lesson_pack_act_questions where pack_id = 'd0000000-0000-0000-0000-000000000002';
  update lesson_packs set test_type = 'sat' where id = 'd0000000-0000-0000-0000-000000000002';
  update lesson_packs set test_type = 'act' where id = 'd0000000-0000-0000-0000-000000000002';
  perform lesson_pack_add_questions('d0000000-0000-0000-0000-000000000002',
    array['c0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002']::uuid[]);
end; $$;

-- Availability and rollups follow the questions live.
reset role;
update questions_v2 set is_broken = true where id = 'a0000000-0000-0000-0000-000000000003';
update act_questions set deleted_at = now() where id = 'c0000000-0000-0000-0000-000000000002';
set local role authenticated;
do $$
declare o record;
begin
  select * into o from lesson_pack_overview where id = 'd0000000-0000-0000-0000-000000000001';
  assert o.question_count = 4 and o.available_count = 3, format('SAT rollup wrong: %s', o);
  assert o.assignment_count = 2, 'Deleted assignment counted';
  select * into o from lesson_pack_overview where id = 'd0000000-0000-0000-0000-000000000002';
  assert o.test_type = 'act' and o.question_count = 2 and o.available_count = 1, format('ACT rollup wrong: %s', o);
  assert (select count(*) from lesson_pack_items where pack_id = 'd0000000-0000-0000-0000-000000000001'
           and test_type = 'sat' and is_available) = 3, 'Item availability wrong';
  assert (select count(*) from lesson_pack_overview) = 3, 'Owner sees the wrong packs';
end; $$;

-- Another tutor sees nothing and cannot write.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000002', true);
do $$ begin
  assert (select count(*) from lesson_pack_overview) = 1, 'Tutor sees other tutors'' packs';
  assert not exists (select from lesson_pack_items where pack_id <> 'd0000000-0000-0000-0000-000000000004'),
    'Tutor sees other tutors'' pack items';
  begin
    perform lesson_pack_add_questions('d0000000-0000-0000-0000-000000000001',
      array['b0000000-0000-0000-0000-000000000005']::uuid[]);
    raise exception 'Added to another tutor''s pack';
  exception when no_data_found then null;
  end;
  begin
    perform lesson_pack_set_order('d0000000-0000-0000-0000-000000000002',
      array['c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001']::uuid[]);
    raise exception 'Reordered another tutor''s pack';
  exception when no_data_found then null;
  end;
  begin
    insert into lesson_pack_act_questions (pack_id, question_id, position)
    values ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 5);
    raise exception 'Direct write into another tutor''s pack';
  exception when insufficient_privilege or check_violation then null;
  end;
end; $$;

-- Signed-out callers get nothing.
set local role anon;
do $$ begin
  begin
    perform 1 from lesson_pack_overview;
    raise exception 'Anonymous view read succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform lesson_pack_add_questions('d0000000-0000-0000-0000-000000000001', '{}'::uuid[]);
    raise exception 'Anonymous function call succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from lesson_pack_act_questions;
    raise exception 'Anonymous table read succeeded';
  exception when insufficient_privilege then null;
  end;
end; $$;
reset role;
rollback;
\echo 'Lesson packs passed (add, cap, reorder, single-test rule, availability, ownership, grants).'

\set ON_ERROR_STOP on
-- Run in an empty disposable PostgreSQL database.
begin;

create role anon;
create role authenticated;
create schema auth;
grant usage on schema auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
create function public.is_demo() returns boolean language sql stable as $$
  select coalesce(current_setting('test.is_demo', true), '') = 'true';
$$;
create function public.is_teacher() returns boolean language sql stable as $$
  select true;
$$;
create function public.is_admin() returns boolean language sql stable as $$
  select false;
$$;
create function public.set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create table public.profiles (id uuid primary key);
create table public.lessons (
  id uuid primary key, author_id uuid, title text, description text, kind text,
  foundation_sequence integer, status text, visibility text, created_at timestamptz, updated_at timestamptz
);
create table public.lesson_blocks (
  id uuid primary key, lesson_id uuid, sort_order integer, block_type text,
  content jsonb, created_at timestamptz
);
create table public.lesson_topics (
  id uuid primary key, lesson_id uuid, section text, domain_name text, skill_code text, pattern_id uuid
);
create table public.question_patterns (id uuid primary key);

\ir ../../supabase/migrations/20260813125933_lesson_revision_workflow.sql
\ir ../../supabase/migrations/20260813130135_lesson_revision_workflow_hardening.sql
\ir ../../supabase/migrations/20261212002000_save_tutor_lesson_revision.sql
\ir ../../supabase/migrations/20261212145116_checked_tutor_lesson_draft_save.sql

insert into public.profiles values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002');
insert into public.lesson_revisions (id, owner_id, title, description, kind, foundation_sequence, updated_at)
values ('00000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000001',
        'Prior title', 'Prior description', 'foundation', 9, '2026-01-01T01:02:03.123456Z');
insert into public.lesson_revisions (id, owner_id, title, state)
values ('00000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000001',
        'Submitted draft', 'submitted');
insert into public.lesson_revision_blocks (id, revision_id, sort_order, block_type, content)
values
  ('00000000-0000-0000-0000-000000000201','00000000-0000-0000-0000-000000000101',0,'text','{"prior":1}'),
  ('00000000-0000-0000-0000-000000000202','00000000-0000-0000-0000-000000000101',1,'text','{"prior":2}');

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare
  draft constant uuid := '00000000-0000-0000-0000-000000000101';
  initial_version timestamptz;
  saved_version timestamptz;
  block constant jsonb := '{"id":"00000000-0000-0000-0000-000000000203","sort_order":0,"block_type":"text","content":{"updated":true}}';
begin
  select updated_at into initial_version from public.lesson_revisions where id = draft;
  begin
    perform public.save_tutor_lesson_revision_checked(draft, initial_version, jsonb_build_array(block, block), 'New title', null);
    raise exception 'Duplicate insert unexpectedly succeeded';
  exception when unique_violation then
    null;
  end;
  if (select title from public.lesson_revisions where id = draft) <> 'Prior title'
    or (select description from public.lesson_revisions where id = draft) <> 'Prior description'
    or (select jsonb_agg(content order by sort_order) from public.lesson_revision_blocks
        where revision_id = draft) is distinct from '[{"prior":1},{"prior":2}]'::jsonb then
    raise exception 'Failed insert did not preserve both metadata and blocks';
  end if;

  saved_version := public.save_tutor_lesson_revision_checked(draft, initial_version, jsonb_build_array(block), 'New title', null);
  if saved_version is null or saved_version = initial_version
    or saved_version is distinct from (select updated_at from public.lesson_revisions where id = draft) then
    raise exception 'Save did not return the new revision timestamp';
  end if;

  -- The second tab still has the original version. Neither its title nor
  -- its stale block list may replace the first tab's changes.
  begin
    perform public.save_tutor_lesson_revision_checked(draft, initial_version, '[]', 'Stale title', null, true);
    raise exception 'Stale editor replaced the saved version';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.save_tutor_lesson_revision_checked(draft, null, jsonb_build_array(block), 'Missing version');
    raise exception 'Missing version allowed a save';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.save_tutor_lesson_revision_checked(draft, saved_version, '[]', 'Only a rename');
    raise exception 'Unconfirmed clear changed a populated draft';
  exception when invalid_parameter_value then null;
  end;
  if not exists (select 1 from public.lesson_revisions where id = draft
    and title = 'New title' and description is null and kind = 'foundation' and foundation_sequence = 9)
    or (select jsonb_agg(content) from public.lesson_revision_blocks where revision_id = draft)
      is distinct from '[{"updated":true}]'::jsonb then
    raise exception 'Combined save failed or changed unrelated metadata';
  end if;

  -- Advanced editor omits metadata and can intentionally save zero blocks.
  perform public.save_tutor_lesson_revision_checked(draft, saved_version, '[]', p_confirm_clear => true);
  if not exists (select 1 from public.lesson_revisions where id = draft
    and title = 'New title' and description is null and kind = 'foundation' and foundation_sequence = 9)
    or exists (select 1 from public.lesson_revision_blocks where revision_id = draft) then
    raise exception 'Blocks-only save did not preserve metadata';
  end if;

  begin
    perform public.save_tutor_lesson_revision_checked('00000000-0000-0000-0000-000000000102', now(), '[]');
    raise exception 'Submitted revision accepted a draft save';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

-- The first draft is still editable; test non-owner and demo independently.
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
begin
  begin
    perform public.save_tutor_lesson_revision_checked('00000000-0000-0000-0000-000000000101', now(), '[]');
    raise exception 'Another tutor could replace the draft';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
set local test.is_demo = 'true';
do $$
begin
  begin
    perform public.save_tutor_lesson_revision_checked('00000000-0000-0000-0000-000000000101', now(), '[]');
    raise exception 'A demo tutor could replace the draft';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
do $$
begin
  if has_function_privilege('anon', 'public.save_tutor_lesson_revision_checked(uuid,timestamptz,jsonb,text,text,boolean)', 'execute')
    or has_function_privilege('anon', 'public.save_tutor_lesson_revision(uuid,jsonb,text,text)', 'execute') then
    raise exception 'Anonymous role can execute draft saver';
  end if;
end;
$$;
rollback;

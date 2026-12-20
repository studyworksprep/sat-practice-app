-- Run against a disposable PostgreSQL database. No private fixtures.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
create role service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
create table public.act_questions (
  id integer generated always as identity primary key,
  section text not null,
  external_id text unique,
  source_test text,
  source_ordinal integer,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  stem_html text not null default ''
);
grant select, insert, update on public.act_questions to authenticated, service_role;
insert into public.act_questions(section, external_id, source_test, source_ordinal, deleted_at) values
  ('math','legacy-math','form-a',2,null),
  ('math',null,'form-a',1,now()),
  ('english','legacy-english','form-a',1,null),
  ('science',null,'form-a',1,null);

\ir ../../supabase/migrations/20261220181720_act_question_display_codes.sql

do $$ begin
  assert (select display_code='ACT-M-00002' and external_id='legacy-math' from act_questions where id=1);
  assert (select display_code='ACT-M-00001' and deleted_at is not null from act_questions where id=2);
  assert (select display_code='ACT-E-00001' from act_questions where id=3);
  assert (select display_code='ACT-S-00001' from act_questions where id=4);
  assert not has_sequence_privilege('anon','public.act_questions_math_code_seq','USAGE');
  assert not has_sequence_privilege('authenticated','public.act_questions_math_code_seq','UPDATE');
  assert not has_function_privilege('authenticated','public.assign_act_question_code()','EXECUTE');
end $$;

set local role authenticated;
insert into act_questions(section,display_code) values ('reading',null), ('math','ACT-M-00001');
insert into act_questions(section) select 'math' from generate_series(1,100);
update act_questions set stem_html='Corrected', deleted_at=null where id=2;
do $$ begin
  assert (select display_code='ACT-R-00001' from act_questions where id=5);
  assert (select display_code='ACT-M-00003' from act_questions where id=6);
  assert (select count(distinct display_code)=106 from act_questions);
  assert (select display_code='ACT-M-00001' and stem_html='Corrected' from act_questions where id=2);
  begin
    update act_questions set display_code='ACT-M-00999' where id=1;
    raise exception 'Accepted code rewrite';
  exception when check_violation then null; end;
  begin
    update act_questions set section='english' where id=1;
    raise exception 'Accepted section reassignment';
  exception when check_violation then null; end;
  begin
    insert into act_questions(section) values ('unknown');
    raise exception 'Accepted unsupported section';
  exception when check_violation then null; end;
end $$;
reset role;

delete from act_questions where display_code='ACT-M-00103';
\ir ../../supabase/migrations/20261220181720_act_question_display_codes.sql
select setval('public.act_questions_science_code_seq',99999,true);
set local role service_role;
insert into act_questions(section) values ('math'),('science');
do $$ begin
  assert (select display_code='ACT-M-00002' from act_questions where id=1);
  assert exists (select from act_questions where display_code='ACT-M-00104');
  assert not exists (select from act_questions where display_code='ACT-M-00103');
  assert exists (select from act_questions where display_code='ACT-S-100000');
end $$;
rollback;

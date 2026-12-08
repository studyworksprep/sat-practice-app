-- Disposable PostgreSQL database. Exercise the production domain constraints
-- and column grants with the same table privileges as the hosted database.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;

create table public.sat_official_scores (
  id integer primary key,
  student_id integer not null,
  created_by integer not null,
  rw_score integer not null
);
alter table public.sat_official_scores enable row level security;

-- Stub the existing role and visibility helpers. Each session can see
-- student 1 and has no relationship with student 2.
create function public.can_view(student_id integer) returns boolean language sql stable as $$
  select student_id = 1
$$;
create function public.is_teacher() returns boolean language sql stable as $$
  select current_setting('test.role', true) in ('teacher', 'manager', 'admin')
$$;
create function public.is_demo() returns boolean language sql stable as $$
  select coalesce(current_setting('test.demo', true) = 'on', false)
$$;

create policy score_read on public.sat_official_scores
  for select to authenticated using (public.can_view(student_id));
create policy student_score_insert on public.sat_official_scores
  for insert to authenticated with check (student_id = 1 and created_by = student_id);

\ir ../../supabase/migrations/add_domain_scores_to_official_scores.sql
\ir ../../supabase/migrations/20261208010000_tutor_update_official_score_domains.sql

insert into public.sat_official_scores (id, student_id, created_by, rw_score)
values (3, 2, 2, 600);

set local role authenticated;
set local test.role = 'student';
insert into public.sat_official_scores (id, student_id, created_by, rw_score, domain_ini)
values (1, 1, 1, 630, 4), (2, 1, 1, 650, null);

do $$
begin
  update public.sat_official_scores set domain_ini = 7 where id = 1;
  if found then raise exception 'Student could update an existing score'; end if;
end;
$$;

set local test.role = 'teacher';
do $$
begin
  update public.sat_official_scores set domain_alg = 6 where id = 1;
  if not found then raise exception 'Tutor could not fill in the missing band'; end if;

  update public.sat_official_scores set domain_alg = 6 where id = 3;
  if found then raise exception 'Tutor could edit an unrelated student score'; end if;

  begin
    update public.sat_official_scores set created_by = 9, rw_score = 690 where id = 1;
    raise exception 'Tutor could change the score or its author';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.sat_official_scores set domain_alg = 8 where id = 1;
    raise exception 'Out-of-range band was accepted';
  exception when check_violation then null;
  end;
end;
$$;

set local test.demo = 'on';
do $$
begin
  update public.sat_official_scores set domain_alg = 1 where id = 1;
  if found then raise exception 'Demo tutor could update a score'; end if;
end;
$$;

reset role;
do $$
begin
  if not exists (
    select 1 from public.sat_official_scores
    where id = 1 and created_by = student_id and rw_score = 630 and domain_ini = 4 and domain_alg = 6
  ) then raise exception 'The saved score or its original domain band changed'; end if;
end;
$$;
rollback;

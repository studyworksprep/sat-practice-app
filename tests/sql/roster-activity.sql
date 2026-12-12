-- Empty disposable database only. Include after roster-mastery.sql rolls back.
\set ON_ERROR_STOP on
begin;
create role anon;
create role authenticated;
grant usage on schema public to authenticated, anon;
create table public.attempts (user_id uuid, is_correct boolean, created_at timestamptz);
create table public.act_attempts (like public.attempts);
grant select on public.attempts, public.act_attempts to authenticated;
alter table public.attempts enable row level security;
alter table public.act_attempts enable row level security;
create policy visible on public.attempts for select to authenticated using (user_id <> md5('hidden')::uuid);
create policy visible on public.act_attempts for select to authenticated using (user_id <> md5('hidden')::uuid);
\ir ../../supabase/migrations/20261212145220_roster_activity_30d.sql

-- Cross a DST change. Include the exact lower bound, exclude the upper
-- bound, and keep identical SAT and ACT answers as separate attempts.
set local timezone = 'America/New_York';
insert into public.attempts values
  (md5('both')::uuid, true,  '2026-02-19 12:00Z'),
  (md5('both')::uuid, false, '2026-03-21 11:00Z'),
  (md5('sat')::uuid, false,  '2026-03-07 12:00Z'),
  (md5('old')::uuid, true,   '2026-02-19 11:59:59Z'),
  (md5('hidden')::uuid, true,'2026-03-20 12:00Z');
insert into public.act_attempts values
  (md5('both')::uuid, false, '2026-03-21 11:00Z'),
  (md5('act')::uuid, true,   '2026-02-21 12:00Z'),
  (md5('later')::uuid, true, '2026-03-21 12:00Z'),
  (md5('hidden')::uuid, true,'2026-03-20 12:00Z');

set local role authenticated;
do $$
declare
  cutoff timestamptz := '2026-03-21 12:00Z';
  roster uuid[] := array[md5('both')::uuid, md5('both')::uuid, md5('sat')::uuid,
    md5('act')::uuid, md5('old')::uuid, md5('later')::uuid, md5('hidden')::uuid];
begin
  assert not has_function_privilege('anon','public.get_roster_activity(uuid[],timestamptz)','execute');
  assert (select array_agg(attempts order by start_iso) = array[1,1,0,1,2]::bigint[]
    and array_agg(correct order by start_iso) = array[1,1,0,0,0]::bigint[]
    and bool_and(students_with_activity = 3)
    and min(start_iso) = cutoff - interval '720 hours' and max(end_iso) = cutoff
    and array_agg(end_iso - start_iso order by start_iso) =
      array['48 hours','168 hours','168 hours','168 hours','168 hours']::interval[]
    from public.get_roster_activity(roster, cutoff)), 'Window, buckets or distinct SAT/ACT counts changed';

  assert (select sum(attempts) = 1 and sum(correct) = 1 and bool_and(students_with_activity = 1)
    from public.get_roster_activity(array[md5('act')::uuid,md5('hidden')::uuid], cutoff)),
    'Partial roster must exclude hidden students and unselected visible students';
  assert (select count(*) = 5 and bool_and(attempts = 0 and correct = 0 and students_with_activity = 0)
    from public.get_roster_activity('{}'::uuid[], cutoff)), 'Empty roster must keep five zero buckets';
end;
$$;
rollback;
\echo 'Roster activity regressions passed (rolling month, weekly buckets, distinct participants and RLS).'

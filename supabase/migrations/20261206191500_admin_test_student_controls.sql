-- Admin-only student simulation. No changes to rosters, billing or credentials.
alter table public.profiles add column test_student_mode text
  check (test_student_mode in ('self','tutor'));

-- profiles_update_self permits ordinary profile edits. Never let a student
-- opt themselves in, change their simulation or retain it after unflagging.
create or replace function public.guard_test_student_settings()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.is_test is distinct from old.is_test or
      new.test_student_mode is distinct from old.test_student_mode)
     and current_user in ('anon','authenticated') and not public.is_admin() then
    raise exception 'Only admins can change test settings.' using errcode = '42501';
  end if;
  if new.role is distinct from 'student' or new.is_demo is true then
    new.is_test := false;
  end if;
  if new.is_test is not true then new.test_student_mode := null; end if;
  return new;
end;
$$;
create trigger protect_test_student_settings before update of is_test, test_student_mode, role, is_demo
on public.profiles for each row execute function public.guard_test_student_settings();

-- Synthetic answers participate in student reports, never in bank calibration.
-- refresh_item_stats already filters to source='practice'. Restrict the two
-- live question analytics functions too, preserving their local grants/options.
do $stats$
declare
  fn regprocedure;
  definition text;
begin
  foreach fn in array array['public.question_stats_cut(uuid,uuid[])'::regprocedure,
                             'public.get_question_stats(uuid)'::regprocedure] loop
    definition := pg_get_functiondef(fn);
    if position('from public.attempts a' in definition) = 0 then
      raise exception 'Check changed question analytics before migrating %', fn;
    end if;
    execute replace(definition, 'from public.attempts a',
      'from (select * from public.attempts where source is distinct from ''test_seed'') a');
  end loop;
end;
$stats$;

create schema if not exists private;
grant usage on schema private to authenticated;

-- Run one operation per transaction. The profile lock serializes changes
-- against other commands and against the admin unflagging the account.
create or replace function private.manage_test_student(
  p_student uuid, p_confirm text, p_action text, p_options jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  student public.profiles%rowtype;
  result jsonb := '{}'::jsonb;
  n int;
  removed int;
  section text;
  total int;
  math_n int;
  math_pct int;
  rw_pct int;
  first_day date;
  last_day date;
  today date := (now() at time zone 'America/New_York')::date;
  start_at timestamptz;
  end_at timestamptz;
  session_start timestamptz;
  session_end timestamptz;
  session_id uuid;
  batch record;
  generated int := 0;
  correct_n int := 0;
  session_n int := 0;
begin
  if auth.uid() is null or not public.is_admin() or public.is_demo() then
    raise exception 'Admin access required.' using errcode = '42501';
  end if;
  select * into student from public.profiles where id = p_student for update;
  if not found or student.role is distinct from 'student' or student.is_demo is true
      or student.is_test is not true then
    raise exception 'Choose a flagged, non-demo student.';
  end if;
  if p_action is null or p_action not in ('mode','full','new','onboarding','plan','practice','assignments','seed','unseed') then
    raise exception 'Unknown testing action.';
  end if;
  if p_options is null or jsonb_typeof(p_options) <> 'object' then
    raise exception 'Invalid testing options.';
  end if;
  if p_action = 'mode' then
    if coalesce(p_options->>'mode','') not in ('normal','self','tutor') then
      raise exception 'Choose a student experience.';
    end if;
    update public.profiles set test_student_mode = nullif(p_options->>'mode','normal') where id = p_student;
    return jsonb_build_object('mode',p_options->>'mode');
  end if;
  if nullif(trim(student.email),'') is null or lower(trim(p_confirm)) is distinct from lower(student.email) then
    raise exception 'Type the current account email to confirm.';
  end if;
  if exists (select from public.subscriptions where user_id = p_student and status in ('active','trialing','past_due')) then
    raise exception 'This account has a live subscription. Data changes are blocked.';
  end if;

  if p_action in ('full','new') then
    result := public.reset_test_student(p_student, coalesce((p_options->>'resend')::boolean,false))->'deleted';
    delete from public.act_official_scores where student_id = p_student;
    get diagnostics n = row_count;
    result := result || jsonb_build_object('act_official_scores',n);
    -- Retain the work assigned to this account, but clear stale completion
    -- and review stamps now that the underlying responses are gone.
    update public.assignment_students_v2 set completed_at = null, reviewed_at = null, reviewed_by = null
      where student_id = p_student and (completed_at is not null or reviewed_at is not null or reviewed_by is not null);
    get diagnostics n = row_count;
    if p_action = 'new' then
      update public.profiles set test_student_mode = 'self' where id = p_student;
    end if;
    return jsonb_build_object('deleted',result,'reopened',n);
  elsif p_action = 'plan' then
    delete from public.study_plans where student_id = p_student;
    get diagnostics n = row_count;
    return jsonb_build_object('plans',n);
  elsif p_action = 'onboarding' then
    -- A plan would short-circuit /welcome, and updating the profile target
    -- would change that plan through sync_profile_study_plan_target.
    if exists (select from public.study_plans where student_id = p_student and status in ('active','draft')) then
      raise exception 'Reset the study plan first. An active or draft plan would interfere with onboarding.';
    end if;
    delete from public.student_intake where student_id = p_student;
    update public.profiles set target_sat_score = null, sat_test_date = null,
      welcome_email_sent_at = case when (p_options->>'resend')::boolean then null else welcome_email_sent_at end
      where id = p_student;
    return jsonb_build_object('onboarding',true);
  elsif p_action = 'assignments' then
    -- Never delete a shared assignment or another student's work.
    delete from public.plan_tasks t using public.study_plans p
      where t.plan_id = p.id and p.student_id = p_student and t.payload->>'assignment_id' is not null;
    delete from public.assignment_students_v2 where student_id = p_student;
    get diagnostics n = row_count;
    return jsonb_build_object('assignments',n);
  elsif p_action = 'practice' then
    -- Assignment answers also use source='practice'. Scope by context.
    delete from public.attempts a where a.user_id = p_student
      and (a.source = 'test_seed' or (a.source = 'practice' and a.context_type = 'practice'));
    get diagnostics n = row_count;
    delete from public.practice_sessions s where s.user_id = p_student and s.test_type = 'sat'
      and s.mode = 'practice' and s.filter_criteria->>'assignment_id' is null
      and coalesce(s.filter_criteria->>'kind','') <> 'practice_test';
    get diagnostics removed = row_count;
    return jsonb_build_object('answers',n,'sessions',removed);
  end if;

  -- Replace only our previous batch. Any validation error rolls this back.
  delete from public.attempts where user_id = p_student and source = 'test_seed';
  get diagnostics removed = row_count;
  delete from public.practice_sessions where user_id = p_student and filter_criteria->>'source' = 'test_seed';
  get diagnostics n = row_count;
  if p_action = 'unseed' then
    return jsonb_build_object('answers',removed,'sessions',n);
  end if;

  total := (p_options->>'count')::int;
  math_pct := (p_options->>'math')::int;
  rw_pct := (p_options->>'rw')::int;
  section := p_options->>'section';
  first_day := (p_options->>'start')::date;
  last_day := (p_options->>'end')::date;
  if total is null or total not between 1 and 500 or math_pct is null or math_pct not between 0 and 100
    or rw_pct is null or rw_pct not between 0 and 100 or coalesce(section,'') not in ('both','math','rw')
    or first_day is null or last_day is null or last_day > today or first_day > last_day
    or first_day < today - 730 or last_day - first_day >= 365 then
    raise exception 'Choose 1–500 answers, 0–100%% accuracy and up to 365 days in the past two years.';
  end if;
  if (p_options->>'exam')::boolean then
    if exists (select from public.study_plans where student_id = p_student and status in ('active','draft') and test_type='sat') then
      raise exception 'Reset the current SAT plan before simulating a new test date.';
    end if;
    update public.profiles set sat_test_date = (today + 7)::timestamp at time zone 'America/New_York' where id = p_student;
  end if;
  math_n := case section when 'math' then total when 'rw' then 0 else (total+1)/2 end;
  start_at := first_day::timestamp at time zone 'America/New_York';
  end_at := least(now(), (last_day + 1)::timestamp at time zone 'America/New_York' - interval '1 second');

  -- Draw published four-choice items without replacement until a section
  -- runs out. Small development banks can cycle between sessions.
  for batch in
    with bank as materialized (
      select q.id, q.domain_code in ('H','P','Q','S') as math,
             q.correct_answer->>'option_label' as key,
             row_number() over (partition by (q.domain_code in ('H','P','Q','S')) order by random()) as idx,
             count(*) over (partition by (q.domain_code in ('H','P','Q','S'))) as available
        from public.questions_v2 q
       where q.pool='standard' and q.is_published and not q.is_broken and q.deleted_at is null
         and q.question_type='mcq' and q.domain_code in ('H','P','Q','S','CAS','INI','EOI','SEC')
         and q.correct_answer->>'option_label' in ('A','B','C','D')
         and q.options @> '[{"label":"A"},{"label":"B"},{"label":"C"},{"label":"D"}]'::jsonb
    ), requested as (
      select math, i, row_number() over (partition by math order by random()) <= round(amount*pct/100.0) as good
        from (values (true,math_n,math_pct),(false,total-math_n,rw_pct)) as counts(math,amount,pct)
        cross join lateral generate_series(1,amount) as seq(i)
    ), draws as (
      select b.id, b.key, r.good, row_number() over (order by r.i, r.math desc) as pos,
             least(10,min(b.available) over ()) as capacity
        from requested r join bank b on b.math=r.math and b.idx=1+((r.i-1)%b.available)
    ), grouped as (
      select (pos-1)/capacity as seq, array_agg(id order by pos) as ids,
             array_agg(key order by pos) as keys, array_agg(good order by pos) as goods
        from draws group by 1
    )
    select *, count(*) over () as batches from grouped order by seq
  loop
    session_id := gen_random_uuid();
    session_end := end_at - (end_at - start_at) * ((batch.batches - 1 - batch.seq)::float8 / batch.batches);
    session_start := session_end - least(interval '75 seconds' * cardinality(batch.ids),
                                         (end_at - start_at) / batch.batches);
    insert into public.practice_sessions
      (id,user_id,test_type,question_ids,current_position,filter_criteria,mode,status,created_at,last_activity_at,expires_at)
    values
      (session_id,p_student,'sat',to_jsonb(batch.ids),cardinality(batch.ids),
       '{"source":"test_seed"}','practice','completed',session_start,session_end,session_end + interval '30 days');
    insert into public.attempts
      (user_id,question_id,is_correct,response_text,time_spent_ms,source,context_type,context_id,created_at)
    select p_student,batch.ids[i],batch.goods[i],
      case when batch.goods[i] then batch.keys[i]
           else substr('ABCD',1+((strpos('ABCD',batch.keys[i])+floor(random()*3)::int)%4),1) end,
      25000 + floor(random()*50000)::int, 'test_seed','practice',session_id,
      session_start + (session_end-session_start) * (i::float8/cardinality(batch.ids))
      from generate_subscripts(batch.ids,1) as seq(i);
    generated := generated + cardinality(batch.ids);
    correct_n := correct_n + cardinality(array_positions(batch.goods,true));
    session_n := session_n + 1;
  end loop;
  if generated <> total then raise exception 'Insufficient published questions for the selected section.'; end if;
  return jsonb_build_object('answers',generated,'correct',correct_n,'sessions',session_n,'replaced',removed);
end;
$$;
revoke all on function private.manage_test_student(uuid,text,text,jsonb) from public, anon;
grant execute on function private.manage_test_student(uuid,text,text,jsonb) to authenticated;

create or replace function public.manage_test_student(
  p_student uuid, p_confirm text, p_action text, p_options jsonb
) returns jsonb language sql security invoker set search_path = '' as $$
  select private.manage_test_student(p_student,p_confirm,p_action,p_options);
$$;
revoke all on function public.manage_test_student(uuid,text,text,jsonb) from public, anon;
grant execute on function public.manage_test_student(uuid,text,text,jsonb) to authenticated;

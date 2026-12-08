-- The server generates and grades responses. Never accept a run from a browser.
-- Service-only, SECURITY INVOKER. A single transaction owns the entire report.
create or replace function public.simulate_student_attempt(
  p_actor uuid, p_student uuid, p_confirm text, p_run jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  student public.profiles%rowtype;
  task public.assignments_v2%rowtype;
  enrollment public.assignment_students_v2%rowtype;
  aid uuid := (p_run->>'assignment')::uuid;
  kind text := p_run->>'kind';
  bank text := p_run->>'bank';
  form text := p_run->>'form';
  scores jsonb := p_run->'scores';
  run_id uuid := gen_random_uuid();
  sid uuid;
  part jsonb;
  item jsonb;
  ids uuid[];
  links uuid[];
  plan jsonb := '[]';
  criteria jsonb;
  correct_n int;
  n int;
  total_ms bigint;
  part_ms bigint;
  elapsed bigint := 0;
  started timestamptz;
  part_start timestamptz;
  part_end timestamptz;
  partial boolean := coalesce(p_run->>'scenario'='partial',false);
  state text := case when partial then 'in_progress' else 'completed' end;
  finished timestamptz := now() - coalesce((p_run->>'daysAgo')::int,0)*interval '1 day';
  deadline timestamptz;
  response_id uuid;
  stamp timestamptz;
begin
  if not exists (select from public.profiles where id=p_actor and role='admin' and is_demo is false
                  and is_active is true and banned_at is null) then
    raise exception 'Admin access required.' using errcode='42501';
  end if;
  select * into student from public.profiles where id=p_student for update;
  if not found or student.is_test is not true or student.is_demo is not false or student.role is distinct from 'student' then
    raise exception 'Choose a flagged, non-demo test student.';
  end if;
  if nullif(trim(student.email),'') is null or lower(trim(p_confirm)) is distinct from lower(student.email) then
    raise exception 'Type the current account email to confirm.';
  end if;
  if exists(select from public.subscriptions where user_id=p_student and status in ('active','past_due','trialing')) then
    raise exception 'This account has a live subscription. Simulation is blocked.';
  end if;
  if kind is null or kind not in ('sat','act','set','lesson') or bank is null or bank not in ('sat','act')
     or (kind in ('set','lesson') and aid is null) or (kind in ('sat','act') and kind<>bank) then
    raise exception 'Invalid simulation.';
  end if;

  if finished > now() or finished < now()-interval '168 days'
    or (partial and kind<>'lesson' and jsonb_array_length(p_run->'parts')<>1) then
    raise exception 'Invalid simulation range.';
  end if;

  if aid is not null then
    select * into task from public.assignments_v2 where id=aid and archived_at is null and deleted_at is null for share;
    if not found or task.test_type is distinct from bank or task.updated_at is distinct from (p_run->>'revision')::timestamptz
      or (case kind when 'set' then task.assignment_type not in ('questions','lesson_pack')
        when 'lesson' then task.assignment_type<>'lesson' or task.lesson_id::text is distinct from form
        when 'sat' then task.assignment_type<>'practice_test' or task.practice_test_id::text is distinct from form
        else task.assignment_type<>'practice_test' or task.act_source_test is distinct from form end) then
      raise exception 'Assignment changed. Reopen the simulator.';
    end if;
    select * into enrollment from public.assignment_students_v2 where assignment_id=aid and student_id=p_student for update;
    if not found or enrollment.completed_at is not null or enrollment.reviewed_at is not null then
      raise exception 'Choose an open assignment for this student.';
    end if;
    if exists (select from public.practice_sessions where user_id=p_student and filter_criteria->>'assignment_id'=aid::text)
      or exists (select from public.attempts where user_id=p_student and context_type='assignment' and context_id=aid)
      or (kind='set' and bank='act' and coalesce(p_run->>'scenario','')<>'series' and exists(select from public.act_attempts where user_id=p_student
          and question_id=any(task.question_ids) and created_at>=enrollment.created_at and source not like 'test_sim:%')) then
      raise exception 'This assignment has already been started. Existing work was preserved.';
    end if;
  end if;

  if kind='lesson' then
    if exists(select from public.lesson_progress where student_id=p_student and lesson_id=task.lesson_id) then
      raise exception 'This lesson already has progress. Existing work was preserved.';
    end if;
    if (select array_agg(b.id::text order by b.sort_order) from public.lesson_blocks b where b.lesson_id=task.lesson_id)
      is distinct from array(select jsonb_array_elements_text(p_run->'blocks')) then
      raise exception 'The lesson changed. Refresh and try again.';
    end if;
    insert into public.lesson_progress(student_id,lesson_id,completed_blocks,check_answers,started_at,completed_at)
      values (p_student,task.lesson_id,array(select jsonb_array_elements_text(coalesce(p_run->'completed',p_run->'blocks'))),p_run->'checks',
              greatest(enrollment.created_at,finished-interval '1 minute' * jsonb_array_length(coalesce(p_run->'completed',p_run->'blocks'))),case when not partial then finished end);
    run_id := task.lesson_id;
  else
    select count(*),sum((a->>'ms')::int) into n,total_ms
      from jsonb_array_elements(p_run->'parts') p cross join lateral jsonb_array_elements(p->'rows') a;
    if n=0 or total_ms is null or total_ms<=0 or (kind='set' and jsonb_array_length(p_run->'parts')<>1) then
      raise exception 'No complete set of answers was provided.';
    end if;
    started := greatest(enrollment.created_at, finished-total_ms*interval '1 millisecond');
    if kind='sat' then
      if not exists(select from public.practice_tests_v2 where id=form::uuid and is_published and deleted_at is null)
        or exists(select from public.practice_test_attempts_v2 where user_id=p_student and practice_test_id=form::uuid
          and (status='in_progress' or (aid is not null and finished_at>=enrollment.created_at))) then
        raise exception 'This SAT form is unavailable or already has work in progress for this assignment.';
      end if;
      insert into public.practice_test_attempts_v2(id,user_id,practice_test_id,status,source,started_at,finished_at,
        rw_scaled,math_scaled,composite_score,sections_only)
        values(run_id,p_student,form::uuid,state,'app',started,case when not partial then finished end,(scores->>'rw')::int,
          (scores->>'math')::int,(p_run->>'composite')::int,
          case when partial then case when jsonb_array_length(p_run->'sections')=1 then upper(p_run->'sections'->>0) end
               when not (scores ? 'math') then 'RW' when not (scores ? 'rw') then 'MATH' end);
    elsif kind='act' then
      if not exists(select from public.act_forms where source_test=form and format=p_run->>'format')
        or exists(select from public.act_practice_test_attempts where user_id=p_student and source_test=form
          and (status='in_progress' or (aid is not null and finished_at>=enrollment.created_at))) then
        raise exception 'This ACT form is unavailable or already has work in progress for this assignment.';
      end if;
    end if;

    for part in select value from jsonb_array_elements(p_run->'parts') loop
      select array_agg((r->>'id')::uuid order by ord),count(*) filter(where (r->>'correct')::boolean),
        sum((r->>'ms')::int) into ids,correct_n,part_ms
        from jsonb_array_elements(part->'rows') with ordinality as items(r,ord);
      if part_ms is null or part_ms<=0 then raise exception 'Empty test section.'; end if;
      part_start := started + (finished-started)*(elapsed::float8/total_ms);
      part_end := started + (finished-started)*((elapsed+part_ms)::float8/total_ms);
      sid := gen_random_uuid();
      if kind='sat' then
        select array_agg(i.id order by i.ordinal) into links from public.practice_test_module_items_v2 i
          join public.practice_test_modules_v2 m on m.id=i.practice_test_module_id
          where m.practice_test_id=form::uuid and m.id=(part->>'module')::uuid;
        if partial and cardinality(ids)>=cardinality(links) then raise exception 'Pause before the last answer.'; end if;
        if (case when partial then links[1:cardinality(ids)] else links end) is distinct from array(select (value->>'item')::uuid from jsonb_array_elements(part->'rows')) then
          raise exception 'The test module changed. Try again.';
        end if;
        insert into public.practice_test_module_attempts_v2(id,practice_test_attempt_id,practice_test_module_id,
          started_at,finished_at,correct_count,raw_score,paused_at,paused_at_position)
          values(sid,run_id,(part->>'module')::uuid,part_start,case when not partial then part_end end,
            case when not partial then correct_n end,case when not partial then correct_n end,
            case when partial then part_end end,case when partial then cardinality(ids) end);
      else
        if kind='set' then
          if (partial and cardinality(ids)>=cardinality(task.question_ids)) or
            (case when partial then task.question_ids[1:cardinality(ids)] else task.question_ids end) is distinct from ids then raise exception 'The assignment questions changed.'; end if;
          criteria := jsonb_build_object('source','test_sim','assignment_id',aid);
          run_id := sid;
        else
          if not partial and not exists(select from public.act_score_conversion c where c.source_test=form
              and c.section=part->'plan'->>'section' and c.raw_score=correct_n
              and c.scaled_score=(scores->>(c.section))::int) then
            raise exception 'ACT scoring table changed. Try again.';
          end if;
          criteria := jsonb_build_object('kind','practice_test','source','test_sim','attempt_id',run_id,
            'section_index',jsonb_array_length(plan),'section_count',jsonb_array_length(p_run->'parts')+coalesce(jsonb_array_length(p_run->'pending'),0),
            'source_test',form,'sectionsOnly',part->'plan'->>'section');
          if partial then
            deadline := part_start + (part->'plan'->>'time_limit_ms')::bigint * interval '1 millisecond';
            if deadline<=part_end or cardinality(ids)>=jsonb_array_length(part->'plan'->'question_ids') then
              raise exception 'Choose a shorter pause point.';
            end if;
            criteria := criteria || jsonb_build_object('deadlineAt',deadline,'pausedAt',part_end);
            plan := jsonb_build_array((part->'plan') || jsonb_build_object('session_id',sid,'status',state,
              'started_at',part_start,'deadline_at',deadline,'simulated',true)) || coalesce(p_run->'pending','[]');
          else
            plan := plan || jsonb_build_array((part->'plan') || jsonb_build_object('session_id',sid,'status',state,
              'started_at',part_start,'finished_at',part_end,'raw_correct',correct_n,'raw_total',cardinality(ids),
              'question_ids',ids,'simulated',true));
          end if;
        end if;
        insert into public.practice_sessions(id,user_id,test_type,question_ids,current_position,filter_criteria,
          mode,status,created_at,last_activity_at,expires_at)
          values(sid,p_student,bank,case when kind='set' then to_jsonb(task.question_ids)
            when partial then part->'plan'->'question_ids' else to_jsonb(ids) end,cardinality(ids),criteria,'practice',state,
            part_start,part_end,part_end+interval '30 days');
      end if;
      for item in select value from jsonb_array_elements(part->'rows') loop
        elapsed := elapsed + (item->>'ms')::int;
        stamp := started + (finished-started)*(elapsed::float8/total_ms);
        if bank='act' then
          insert into public.act_attempts(user_id,question_id,selected_option_id,is_correct,time_spent_ms,source,created_at)
            select p_student,o.question_id,o.id,o.is_correct,(item->>'ms')::int,'test_sim:'||sid::text,stamp
            from public.act_answer_options o join public.act_questions q on q.id=o.question_id
            where o.question_id=(item->>'id')::uuid and o.id=(item->>'response')::uuid
              and o.is_correct=(item->>'correct')::boolean and not q.is_broken and q.deleted_at is null
              and (kind='set' or (q.source_test=form and q.section=part->'plan'->>'section'));
          if not found then raise exception 'ACT answer key changed. Try again.'; end if;
        else
          insert into public.attempts(user_id,question_id,is_correct,response_text,time_spent_ms,source,context_type,context_id,created_at)
            values(p_student,(item->>'id')::uuid,(item->>'correct')::boolean,item->>'response',(item->>'ms')::int,
              'test_sim',case when kind='sat' then 'test' else 'assignment' end,
              case when kind='sat' then run_id else aid end,stamp) returning id into response_id;
          if kind='sat' then
            insert into public.practice_test_item_attempts_v2(practice_test_module_attempt_id,practice_test_module_item_id,attempt_id)
              values(sid,(item->>'item')::uuid,response_id);
          end if;
        end if;
      end loop;
    end loop;
    if kind='act' then
      insert into public.act_practice_test_attempts(id,user_id,source_test,format,sections,current_section_index,status,
        started_at,finished_at,english_scaled,math_scaled,reading_scaled,science_scaled,composite_score)
        values(run_id,p_student,form,p_run->>'format',plan,case when partial then 0 else jsonb_array_length(plan) end,
          state,started,case when not partial then finished end,
          (scores->>'english')::int,(scores->>'math')::int,(scores->>'reading')::int,(scores->>'science')::int,
          (p_run->>'composite')::int);
    end if;
  end if;
  if aid is not null and not partial then
    update public.assignment_students_v2 set completed_at=finished where student_id=p_student and assignment_id=aid;
  end if;
  return run_id;
end;
$$;
revoke all on function public.simulate_student_attempt(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.simulate_student_attempt(uuid,uuid,text,jsonb) to service_role;

-- Receipts are private to the server. A batch is atomic, but each point
-- in the history can be undone independently.
create table public.test_simulation_log (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid not null,
  kind text not null check(kind in ('set','lesson','sat','act','overdue')),
  scenario text not null check(scenario in ('complete','partial','series','overdue')),
  run_id uuid not null,
  assignment_id uuid,
  copied boolean not null,
  session_ids uuid[] not null,
  answer_ids uuid[] not null,
  act_ids uuid[] not null,
  label text not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  fingerprint text not null
);
create index test_simulation_student_idx on public.test_simulation_log(student_id,created_at desc,occurred_at desc);
alter table public.test_simulation_log enable row level security;
revoke all on public.test_simulation_log from public,anon,authenticated;
grant select,insert,delete on public.test_simulation_log to service_role;

-- Lock and compare the rows that undo would touch, including child links,
-- grading and progress. Never recreate or overwrite newer activity.
create or replace function public.test_simulation_state(r public.test_simulation_log)
returns text language plpgsql security invoker set search_path='' set timezone='UTC' as $$
declare
  state jsonb := '[]';
  aid uuid := r.assignment_id;
  uid uuid := r.student_id;
  x jsonb;
begin
  if aid is not null then
    select to_jsonb(a) into x from public.assignments_v2 a where a.id=aid for update;
    state := state || jsonb_build_array(x);
    select jsonb_agg(t order by t.student_id) into x from
      (select * from public.assignment_students_v2 where assignment_id=aid and (r.copied or student_id=uid) for update) t;
    state := state || jsonb_build_array(x);
    select jsonb_agg(t order by t.id) into x from
      (select pt.* from public.plan_tasks pt join public.study_plans sp on sp.id=pt.plan_id
       where sp.student_id=uid and pt.payload->>'assignment_id'=aid::text for update of pt) t;
    state := state || jsonb_build_array(x);
    if r.kind='overdue' and (
      exists(select from public.assignments_v2 a join public.lesson_progress l on l.lesson_id=a.lesson_id
                where a.id=aid and l.student_id=uid and l.started_at>=r.created_at)
      or exists(select from public.assignments_v2 a join public.practice_test_attempts_v2 t on t.practice_test_id=a.practice_test_id
                  where a.id=aid and t.user_id=uid and t.started_at>=r.created_at)
      or exists(select from public.assignments_v2 a join public.act_practice_test_attempts t on t.source_test=a.act_source_test
                  where a.id=aid and t.user_id=uid and t.created_at>=r.created_at)) then
      raise exception 'This work has been started. It was preserved.';
    end if;
  end if;
  if r.kind='sat' then
    select to_jsonb(t) into x from public.practice_test_attempts_v2 t where id=r.run_id and user_id=uid for update;
    state := state || jsonb_build_array(x);
    select jsonb_agg(t order by t.id) into x from
      (select * from public.practice_test_module_attempts_v2 where practice_test_attempt_id=r.run_id for update) t;
    state := state || jsonb_build_array(x);
    select jsonb_agg(t order by t.id) into x from
      (select i.* from public.practice_test_item_attempts_v2 i join public.practice_test_module_attempts_v2 m
       on m.id=i.practice_test_module_attempt_id where m.practice_test_attempt_id=r.run_id for update of i) t;
    state := state || jsonb_build_array(x);
    if exists(select from public.score_conversion where attempt_id=r.run_id)
      or exists(select from public.bluebook_submissions where attempt_id=r.run_id) then
      raise exception 'A score or submission now depends on this test. It was preserved.';
    end if;
  elsif r.kind='act' then
    select to_jsonb(t) into x from public.act_practice_test_attempts t where id=r.run_id and user_id=uid for update;
    state := state || jsonb_build_array(x);
  elsif r.kind='lesson' then
    select to_jsonb(l) into x from public.lesson_progress l where lesson_id=r.run_id and student_id=uid for update;
    state := state || jsonb_build_array(x);
  end if;
  select jsonb_agg(t order by t.id) into x from
    (select * from public.practice_sessions where user_id=uid and
      (id=any(r.session_ids) or filter_criteria->>'assignment_id'=aid::text) for update) t;
  state := state || jsonb_build_array(x);
  select jsonb_agg(t order by t.id) into x from
    (select * from public.attempts where user_id=uid and (id=any(r.answer_ids)
      or (context_type='assignment' and context_id=aid)) for update) t;
  state := state || jsonb_build_array(x);
  select jsonb_agg(t order by t.id) into x from
    (select * from public.act_attempts where user_id=uid and (id=any(r.act_ids)
      or source=any(array(select 'test_sim:'||s::text from unnest(r.session_ids) s))) for update) t;
  return md5((state || jsonb_build_array(x))::text);
end;
$$;
revoke all on function public.test_simulation_state(public.test_simulation_log) from public,anon,authenticated;
grant execute on function public.test_simulation_state(public.test_simulation_log) to service_role;

create or replace function public.test_student_scenarios(p_actor uuid,p_student uuid,p_confirm text,p_request jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  op text := p_request->>'op';
  student public.profiles%rowtype;
  src public.assignments_v2%rowtype;
  receipt public.test_simulation_log%rowtype;
  run jsonb;
  output jsonb := '[]';
  mode text;
  rid uuid;
  aid uuid;
  stamp timestamptz;
  due date;
  copied boolean;
  sessions uuid[];
  sat_answers uuid[];
  act_answers uuid[];
  revision timestamptz;
begin
  if not exists(select from public.profiles where id=p_actor and role='admin' and is_active and not is_demo and banned_at is null) then
    raise exception 'Admin access required.' using errcode='42501';
  end if;
  select * into student from public.profiles where id=p_student for update;
  if not found or student.is_test is not true or student.is_demo is not false or student.role is distinct from 'student' then
    raise exception 'Choose a flagged, non-demo test student.';
  end if;
  if op='list' then
    select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'label',l.label,'date',l.occurred_at,
      'mode',l.scenario,'copied',l.copied,'assignment',l.assignment_id,'kind',l.kind,'run',l.run_id)
      order by l.created_at desc,l.occurred_at desc),'[]') into output
      from public.test_simulation_log l where l.student_id=p_student and case l.kind
        when 'sat' then exists(select from public.practice_test_attempts_v2 where id=l.run_id and user_id=p_student)
        when 'act' then exists(select from public.act_practice_test_attempts where id=l.run_id and user_id=p_student)
        when 'lesson' then exists(select from public.lesson_progress where lesson_id=l.run_id and student_id=p_student)
        when 'set' then exists(select from public.practice_sessions where id=l.run_id and user_id=p_student)
        else exists(select from public.assignment_students_v2 where assignment_id=l.assignment_id and student_id=p_student) end;
    return output;
  end if;
  if nullif(trim(student.email),'') is null or lower(trim(p_confirm)) is distinct from lower(student.email) then
    raise exception 'Type the current account email to confirm.';
  end if;
  if exists(select from public.subscriptions where user_id=p_student and status in ('active','past_due','trialing')) then
    raise exception 'This account has a live subscription. Simulation is blocked.';
  end if;
  if op='undo' then
    select * into receipt from public.test_simulation_log
      where id=(p_request->>'id')::uuid and student_id=p_student for update;
    if not found then raise exception 'This simulation is no longer available.'; end if;
    if receipt.fingerprint is distinct from public.test_simulation_state(receipt) then
      raise exception 'This simulation has changed since it was generated. All work was preserved.';
    end if;
    rid := receipt.run_id;
    aid := receipt.assignment_id;
    if receipt.kind='sat' then
      delete from public.practice_test_attempts_v2 where user_id=p_student and id=rid;
    elsif receipt.kind='act' then
      delete from public.act_practice_test_attempts where user_id=p_student and id=rid;
    elsif receipt.kind='lesson' then
      delete from public.lesson_progress where student_id=p_student and lesson_id=rid;
    end if;
    delete from public.attempts where user_id=p_student and id=any(receipt.answer_ids) and source='test_sim';
    delete from public.act_attempts where user_id=p_student and id=any(receipt.act_ids) and source like 'test_sim:%';
    delete from public.practice_sessions where user_id=p_student and id=any(receipt.session_ids)
      and filter_criteria->>'source'='test_sim';
    if aid is not null and receipt.scenario in ('series','complete') then
      update public.assignment_students_v2 set completed_at=null where assignment_id=aid and student_id=p_student;
    end if;
    if receipt.copied then
      delete from public.assignment_students_v2 where assignment_id=aid and student_id=p_student;
      delete from public.assignments_v2 where id=aid and filter_criteria->>'simulation_copy'='true'
        and not exists(select from public.assignment_students_v2 where assignment_id=aid);
      if not found then raise exception 'The copy is now shared or changed. All work was preserved.'; end if;
    end if;
    delete from public.test_simulation_log where id=receipt.id;
    return jsonb_build_object('assignment',aid);
  end if;
  if op is distinct from 'generate' or jsonb_typeof(p_request->'runs') is distinct from 'array'
     or jsonb_array_length(p_request->'runs') not between 1 and 6 then raise exception 'Choose one to six attempts.'; end if;
  for run in select value from jsonb_array_elements(p_request->'runs') loop
    mode := run->>'scenario';
    aid := (run->>'assignment')::uuid;
    if mode is null or mode not in ('complete','partial','series','overdue')
      or (mode<>'series' and (jsonb_array_length(p_request->'runs')<>1 or coalesce((run->>'daysAgo')::int,0)<>0))
      or (mode='series' and aid is not null and run->>'kind'<>'set')
      or (mode='overdue' and aid is null) then raise exception 'Invalid scenario.'; end if;
    stamp := now() - coalesce((run->>'daysAgo')::int,0)*interval '1 day';
    copied := mode='overdue' or (mode='series' and aid is not null);
    if copied then
      select a.* into src from public.assignments_v2 a join public.assignment_students_v2 e on e.assignment_id=a.id
        where a.id=aid and e.student_id=p_student and e.completed_at is null and e.reviewed_at is null
          and a.deleted_at is null and a.archived_at is null and a.updated_at=(run->>'revision')::timestamptz
        for share of a,e;
      if not found then raise exception 'The source assignment changed. Reopen the simulator.'; end if;
      due := (stamp at time zone 'America/New_York')::date - case when mode='overdue' then 3 else 0 end;
      insert into public.assignments_v2(teacher_id,assignment_type,title,description,due_date,question_ids,
        filter_criteria,lesson_id,practice_test_id,created_at,created_by,test_type,lesson_pack_id,act_source_test)
      values(p_actor,src.assignment_type,'[Simulation] '||coalesce(src.title,'Assignment')||' · '||due,src.description,due,
        src.question_ids,coalesce(src.filter_criteria,'{}')||'{"simulation_copy":true}'::jsonb,src.lesson_id,
        src.practice_test_id,stamp-interval '7 days',p_actor,src.test_type,src.lesson_pack_id,src.act_source_test)
      returning id,updated_at into aid,revision;
      insert into public.assignment_students_v2(assignment_id,student_id,test_type,created_at)
        values(aid,p_student,src.test_type,stamp-interval '7 days');
      run := run || jsonb_build_object('assignment',aid,'revision',revision);
    end if;
    if mode='overdue' then
      rid := aid;
    else
      rid := public.simulate_student_attempt(p_actor,p_student,p_confirm,run);
    end if;
    sessions := case when mode='overdue' then '{}'::uuid[]
      when run->>'kind'='set' then array[rid]
      when run->>'kind'='act' then array(select id from public.practice_sessions where user_id=p_student
        and filter_criteria->>'attempt_id'=rid::text and filter_criteria->>'source'='test_sim')
      else '{}'::uuid[] end;
    sat_answers := array(select id from public.attempts where user_id=p_student and source='test_sim' and
      ((context_type='assignment' and context_id=aid and run->>'kind'='set') or (context_type='test' and context_id=rid)));
    act_answers := array(select id from public.act_attempts where user_id=p_student and
      source=any(array(select 'test_sim:'||s::text from unnest(sessions) s)));
    receipt := row(gen_random_uuid(),p_student,p_actor,case when mode='overdue' then 'overdue' else run->>'kind' end,
      mode,rid,aid,copied,sessions,sat_answers,act_answers,left((run->>'label')||' · '||(run->>'message'),500),stamp,now(),'');
    receipt.fingerprint := public.test_simulation_state(receipt);
    insert into public.test_simulation_log select receipt.*;
    output := output || jsonb_build_array(jsonb_build_object('id',receipt.id,'run',rid,'assignment',aid));
  end loop;
  return output;
end;
$$;
revoke all on function public.test_student_scenarios(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.test_student_scenarios(uuid,uuid,text,jsonb) to service_role;

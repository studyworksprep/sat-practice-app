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
  finished timestamptz := now();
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
      or (kind='set' and bank='act' and exists(select from public.act_attempts where user_id=p_student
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
      values (p_student,task.lesson_id,array(select jsonb_array_elements_text(p_run->'blocks')),p_run->'checks',
              greatest(enrollment.created_at,finished-interval '1 minute' * jsonb_array_length(p_run->'blocks')),finished);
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
        values(run_id,p_student,form::uuid,'completed','app',started,finished,(scores->>'rw')::int,
          (scores->>'math')::int,(p_run->>'composite')::int,
          case when not (scores ? 'math') then 'RW' when not (scores ? 'rw') then 'MATH' end);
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
        if links is distinct from array(select (value->>'item')::uuid from jsonb_array_elements(part->'rows')) then
          raise exception 'The test module changed. Try again.';
        end if;
        insert into public.practice_test_module_attempts_v2(id,practice_test_attempt_id,practice_test_module_id,
          started_at,finished_at,correct_count,raw_score)
          values(sid,run_id,(part->>'module')::uuid,part_start,part_end,correct_n,correct_n);
      else
        if kind='set' then
          if task.question_ids is distinct from ids then raise exception 'The assignment questions changed.'; end if;
          criteria := jsonb_build_object('source','test_sim','assignment_id',aid);
          run_id := sid;
        else
          if not exists(select from public.act_score_conversion c where c.source_test=form
              and c.section=part->'plan'->>'section' and c.raw_score=correct_n
              and c.scaled_score=(scores->>(c.section))::int) then
            raise exception 'ACT scoring table changed. Try again.';
          end if;
          criteria := jsonb_build_object('kind','practice_test','source','test_sim','attempt_id',run_id,
            'section_index',jsonb_array_length(plan),'section_count',jsonb_array_length(p_run->'parts'),
            'source_test',form,'sectionsOnly',part->'plan'->>'section');
          plan := plan || jsonb_build_array((part->'plan') || jsonb_build_object('session_id',sid,'status','completed',
            'started_at',part_start,'finished_at',part_end,'raw_correct',correct_n,'raw_total',cardinality(ids),
            'question_ids',ids,'simulated',true));
        end if;
        insert into public.practice_sessions(id,user_id,test_type,question_ids,current_position,filter_criteria,
          mode,status,created_at,last_activity_at,expires_at)
          values(sid,p_student,bank,to_jsonb(ids),cardinality(ids),criteria,'practice','completed',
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
        values(run_id,p_student,form,p_run->>'format',plan,jsonb_array_length(plan),'completed',started,finished,
          (scores->>'english')::int,(scores->>'math')::int,(scores->>'reading')::int,(scores->>'science')::int,
          (p_run->>'composite')::int);
    end if;
  end if;
  if aid is not null then
    update public.assignment_students_v2 set completed_at=finished where student_id=p_student and assignment_id=aid;
  end if;
  return run_id;
end;
$$;
revoke all on function public.simulate_student_attempt(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.simulate_student_attempt(uuid,uuid,text,jsonb) to service_role;

-- Preserve the deployed analytics definitions and grants. Simulated answers
-- belong in student reports but must never train bank-wide item statistics.
do $stats$
declare fn regprocedure; original text; patched text;
begin
  foreach fn in array array['public.question_stats_cut(uuid,uuid[])'::regprocedure,
      'public.get_question_stats(uuid)'::regprocedure,'public.act_question_stats(uuid)'::regprocedure,
      'public.act_question_stats_cut(uuid,uuid[])'::regprocedure] loop
    original := pg_get_functiondef(fn);
    patched := replace(original, 'where source is distinct from ''test_seed''',
      'where source is distinct from ''test_seed'' and source is distinct from ''test_sim''');
    patched := replace(patched,'from public.act_attempts a',
      'from (select * from public.act_attempts where source is null or source not like ''test_sim:%'') a');
    if patched=original then raise exception 'Review changed stats function %',fn; end if;
    execute patched;
  end loop;
end;
$stats$;

-- Scope generated assignment results to their own answers, even after a repeat test.
CREATE OR REPLACE FUNCTION public.get_dashboard_recent_accuracy(p_user_id uuid, p_session_ids uuid[], p_assignment_ids uuid[])
 RETURNS TABLE(kind text, id uuid, attempted bigint, correct bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  -- The page displays at most ten sessions per test type and ten
  -- completed assignments. Bound work even for direct API callers.
  if coalesce(cardinality(p_session_ids), 0) > 20
     or coalesce(cardinality(p_assignment_ids), 0) > 10 then
    raise exception 'Too many dashboard items' using errcode = '22023';
  end if;

  return query
  with groups as (
    select case s.test_type when 'act' then 'act_session' else 'session' end as kind,
      s.id, s.test_type, s.created_at as since,
      s.question_ids, coalesce(s.filter_criteria->>'source' = 'test_seed',false) as generated, null::uuid as simulation
    from public.practice_sessions s
    where p_user_id = (select auth.uid()) and s.user_id = p_user_id
      and s.id = any(p_session_ids) and s.status = 'completed'
      and s.mode in ('practice', 'review') and s.test_type in ('sat', 'act')
      and coalesce(s.filter_criteria->>'assignment_id', '') = ''
      and coalesce(s.filter_criteria->>'kind', '') <> 'practice_test'
    union all
    select 'assignment', a.id, coalesce(sim.test_type,'sat'), '-infinity'::timestamptz,
      to_jsonb(a.question_ids), false, sim.id
    from public.assignments_v2 a
    join public.assignment_students_v2 e on e.assignment_id = a.id
    left join lateral (
      select s.id,s.test_type from public.practice_sessions s
      where s.user_id=e.student_id and s.filter_criteria->>'assignment_id'=a.id::text
        and s.filter_criteria->>'source'='test_sim' and s.status='completed'
      order by s.created_at desc limit 1
    ) sim on true
    where p_user_id = (select auth.uid()) and e.student_id = p_user_id
      and a.id = any(p_assignment_ids) and e.completed_at is not null
      and a.assignment_type in ('questions', 'lesson_pack')
      and a.archived_at is null and a.deleted_at is null
  ), questions as (
    select distinct g.kind, g.id, g.test_type, g.since, g.generated, g.simulation, q.question_id::uuid
    from groups g
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(g.question_ids) = 'array'
        then g.question_ids else '[]'::jsonb end
    ) q(question_id)
  ), answers as (
    select q.kind, q.id, latest.id as attempt_id, latest.is_correct
    from questions q
    left join lateral (
      select a.id, a.is_correct from public.attempts a
      where a.user_id = p_user_id and a.question_id = q.question_id
        and a.created_at >= q.since
        and case when q.generated then a.source = 'test_seed' and a.context_id = q.id
                 when q.simulation is not null then a.context_type='assignment' and a.context_id=q.id
                 else a.source is distinct from 'test_seed' and a.source is distinct from 'test_sim' end
      order by a.created_at desc, a.id desc limit 1
    ) latest on true
    where q.test_type = 'sat'
    union all
    select q.kind, q.id, latest.id, latest.is_correct
    from questions q
    left join lateral (
      select a.id, a.is_correct from public.act_attempts a
      where a.user_id = p_user_id and a.question_id = q.question_id
        and a.created_at >= q.since
        and case when q.simulation is not null then a.source='test_sim:'||q.simulation::text
                 else a.source not like 'test_sim:%' end
      order by a.created_at desc, a.id desc limit 1
    ) latest on true
    where q.test_type = 'act'
  )
  -- Preserve the cards' existing latest-answer semantics. They formerly
  -- picked the first match from a descending, globally capped history.
  select a.kind, a.id, count(a.attempt_id), count(*) filter (where a.is_correct)
  from answers a group by a.kind, a.id;
end;
$function$;

-- Development fixtures only. No durable writes.
begin;
set local role service_role;
do $checks$
declare
  actor uuid;
  u public.profiles%rowtype;
  work public.assignments_v2%rowtype;
  q uuid;
  run jsonb;
  generated uuid;
  form_id uuid;
  blocks jsonb;
  parts jsonb;
  expected int;
  actual int;
  chosen text;
  answer_rows jsonb;
begin
  select id into strict actor from public.profiles where role='admin' and email like '%@test.studyworks' limit 1;
  select * into strict u from public.profiles where role='student' and is_test and not is_demo and email like '%@test.studyworks'
    and not exists (select from public.act_practice_test_attempts t where t.user_id=profiles.id and status='in_progress')
    and not exists (select from public.practice_test_attempts_v2 t where t.user_id=profiles.id and status='in_progress')
    order by id limit 1;
  if has_function_privilege('authenticated','public.simulate_student_attempt(uuid,uuid,text,jsonb)','execute')
    or has_function_privilege('anon','public.simulate_student_attempt(uuid,uuid,text,jsonb)','execute') then
    raise exception 'Run payload exposed to browser'; end if;
  begin
    perform public.simulate_student_attempt(u.id,u.id,u.email,'{}');
    raise exception 'Non-admin was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.simulate_student_attempt(actor,u.id,'wrong','{}');
    raise exception 'Wrong confirmation was accepted';
  exception when raise_exception then
    if sqlerrm not like 'Type the current%' then raise; end if;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u.id,'app_metadata',jsonb_build_object('role','student'))::text,true);
  foreach chosen in array array['sat','act'] loop
    if chosen='sat' then
      select id,jsonb_build_array(jsonb_build_object('id',id,'correct',true,'response',correct_answer->>'option_label','ms',45000))
        into strict q,answer_rows from public.questions_v2 where correct_answer->>'option_label' is not null limit 1;
    else
      select a.id,jsonb_build_array(jsonb_build_object('id',a.id,'correct',true,'response',o.id,'ms',47000))
        into strict q,answer_rows from public.act_questions a join public.act_answer_options o on o.question_id=a.id and o.is_correct
        where not a.is_broken and a.deleted_at is null limit 1;
    end if;
    insert into public.assignments_v2(teacher_id,assignment_type,question_ids,test_type,title)
      values(actor,'questions',array[q],chosen,'Simulation transaction check') returning * into work;
    insert into public.assignment_students_v2(assignment_id,student_id,test_type) values(work.id,u.id,chosen);
    run:=jsonb_build_object('kind','set','bank',chosen,'assignment',work.id,'revision',work.updated_at,
      'parts',jsonb_build_array(jsonb_build_object('rows',answer_rows)));
    generated:=public.simulate_student_attempt(actor,u.id,u.email,run);
    if not exists(select from public.practice_sessions where id=generated and user_id=u.id and status='completed')
      or not exists(select from public.assignment_students_v2 where student_id=u.id and assignment_id=work.id and completed_at is not null)
      then raise exception 'Assignment missing'; end if;
    set local role authenticated;
    select correct into actual from public.get_dashboard_recent_accuracy(u.id,'{}',array[work.id]);
    set local role service_role;
    if actual is distinct from 1 then raise exception 'Wrong % summary',chosen; end if;
    begin
      perform public.simulate_student_attempt(actor,u.id,u.email,run);
      raise exception 'Accepted duplicate assignment';
    exception when raise_exception then if sqlerrm not like 'Choose an open%' then raise; end if;
    end;
  end loop;

  select lesson_id,jsonb_agg(id order by sort_order) into strict form_id,blocks from public.lesson_blocks b
    where not exists(select from public.lesson_progress p where student_id=u.id and p.lesson_id=b.lesson_id)
    group by lesson_id limit 1;
  insert into public.assignments_v2(teacher_id,assignment_type,lesson_id,title)
    values(actor,'lesson',form_id,'Test lesson') returning * into work;
  insert into public.assignment_students_v2(assignment_id,student_id) values(work.id,u.id);
  generated:=public.simulate_student_attempt(actor,u.id,u.email,jsonb_build_object('kind','lesson','bank','sat',
    'form',form_id,'assignment',work.id,'revision',work.updated_at,'blocks',blocks,'checks','{}'::jsonb));
  if not exists(select from public.lesson_progress where student_id=u.id and lesson_id=generated
    and cardinality(completed_blocks)=jsonb_array_length(blocks)) then raise exception 'Lesson missing'; end if;

  select id into strict form_id from public.practice_tests_v2 where is_published and deleted_at is null limit 1;
  select jsonb_agg(jsonb_build_object('module',m.id,'rows',r.items) order by m.subject_code desc,m.module_number),sum(r.n)
    into parts,expected from public.practice_test_modules_v2 m cross join lateral (
      select jsonb_agg(jsonb_build_object('id',q.id,'item',i.id,'correct',true,'ms',45000,
        'response',coalesce(q.correct_answer->>'option_label',q.correct_answer->>'number')) order by i.ordinal) items,count(*) n
      from public.practice_test_module_items_v2 i join public.questions_v2 q on q.id=i.question_id where i.practice_test_module_id=m.id
    ) r where m.practice_test_id=form_id and m.route_code in ('std','hard');
  generated:=public.simulate_student_attempt(actor,u.id,u.email,jsonb_build_object('kind','sat','bank','sat','form',form_id,
    'scores','{"rw":800,"math":800}'::jsonb,'composite',1600,'parts',parts));
  select count(*) into actual from public.practice_test_item_attempts_v2 i join public.practice_test_module_attempts_v2 m
    on m.id=i.practice_test_module_attempt_id join public.attempts a on a.id=i.attempt_id
    where m.practice_test_attempt_id=generated and a.source='test_sim' and a.context_id=generated and a.is_correct;
  if actual<>expected or actual=0 then raise exception 'Wrong SAT answer linkage'; end if;

  select jsonb_agg(jsonb_build_object('id',a.id,'correct',true,'response',o.id,'ms',36000) order by a.source_ordinal)
    into answer_rows from public.act_questions a join public.act_answer_options o on o.question_id=a.id and o.is_correct
    where a.source_test='DEV-ACT-REPORT' and a.section='math' and not a.is_broken and a.deleted_at is null;
  select scaled_score into strict expected from public.act_score_conversion where source_test='DEV-ACT-REPORT'
    and section='math' and raw_score=jsonb_array_length(answer_rows);
  run:=jsonb_build_object('kind','act','bank','act','form','DEV-ACT-REPORT','format','enhanced',
    'scores',jsonb_build_object('math',expected),'parts',jsonb_build_array(jsonb_build_object(
      'plan',jsonb_build_object('section','math','index',0,'question_count',jsonb_array_length(answer_rows)),'rows',answer_rows)));
  generated:=public.simulate_student_attempt(actor,u.id,u.email,run);
  select count(*) into actual from public.act_practice_test_attempts t join public.act_attempts a
    on a.source='test_sim:'||(t.sections->0->>'session_id') where t.id=generated and t.math_scaled=expected
    and t.composite_score is null and a.is_correct and a.created_at between t.started_at and t.finished_at;
  if actual<>jsonb_array_length(answer_rows) then raise exception 'Wrong ACT report'; end if;

  -- Fail on the final item after the rest have been inserted. The attempted
  -- write must leave neither answers nor an orphan session.
  select count(*) into expected from public.practice_sessions where user_id=u.id;
  begin
    perform public.simulate_student_attempt(actor,u.id,u.email,
      jsonb_set(run,'{parts,0,rows,-1,response}',to_jsonb(gen_random_uuid())));
    raise exception 'Invalid ACT choice accepted';
  exception when raise_exception then if sqlerrm not like 'ACT answer key changed%' then raise; end if;
  end;
  if (select count(*) from public.practice_sessions where user_id=u.id)<>expected then raise exception 'Partial write'; end if;
end;
$checks$;
select 'passed' as checks;
rollback;

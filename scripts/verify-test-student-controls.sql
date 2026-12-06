-- Development only. Exercises seeded identities inside a rolled-back transaction.
begin;
select set_config('request.jwt.claims', jsonb_build_object('sub',id,'app_metadata',jsonb_build_object('role','admin'))::text, true)
from public.profiles where role='admin' and email like '%@test.studyworks' limit 1;
set local role authenticated;
do $checks$
declare
  u public.profiles%rowtype;
  opts jsonb := jsonb_build_object('count',80,'section','both','math',80,'rw',60,'start',current_date-14,'end',current_date-1);
  r jsonb;
  original int;
  saved_claims text := current_setting('request.jwt.claims');
  untouched int;
  candidate text;
  sessions uuid[];
  displayed int;
  right_answers int;
begin
  select * into strict u from public.profiles where role='student' and is_test and not is_demo and email like '%@test.studyworks' order by id limit 1;
  select count(*) into original from public.teacher_student_assignments where student_id=u.id;
  select count(*) into untouched from public.attempts where user_id=u.id and source is distinct from 'test_seed';
  begin
    perform public.manage_test_student(u.id,'mismatch','full','{}');
    raise exception 'Bad email accepted';
  exception when raise_exception then
    if sqlerrm <> 'Type the current account email to confirm.' then raise; end if;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u.id,'app_metadata',jsonb_build_object('role','student'))::text,true);
  begin
    perform public.manage_test_student(u.id,u.email,'mode','{"mode":"self"}');
    raise exception 'Student could simulate';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.profiles set is_test=false where id=u.id;
    raise exception 'Student could change flag';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',saved_claims,true);
  foreach candidate in array array['math','rw'] loop
    r := public.manage_test_student(u.id,u.email,'seed',opts || jsonb_build_object('section',candidate,'count',25,'math',100,'rw',0));
    if (r->>'correct')::int <> (case when candidate='math' then 25 else 0 end) then raise exception 'Wrong section results %',r; end if;
  end loop;
  r := public.manage_test_student(u.id,u.email,'seed',opts);
  if r->>'answers'<>'80' or r->>'correct'<>'56' then raise exception 'Bad counts %',r; end if;
  if exists(select 1 from public.attempts a join public.questions_v2 q on a.question_id=q.id where a.user_id=u.id and a.source='test_seed' and (a.response_text = (q.correct_answer->>'option_label')) is distinct from a.is_correct) then raise exception 'Wrong labels'; end if;
  if (select count(*) from public.attempts where user_id=u.id and source='test_seed') <> 80 then raise exception 'Incorrect total'; end if;
  begin
    perform public.manage_test_student(u.id,u.email,'seed',opts || '{"count":501}'::jsonb);
    raise exception 'Accepted 501 questions';
  exception when raise_exception then
    if sqlerrm not like 'Choose 1–500%' then raise; end if;
  end;
  if exists(select from public.attempts a left join public.practice_sessions s on s.id=a.context_id
            where a.user_id=u.id and a.source='test_seed' and (s.user_id is distinct from u.id or s.status <> 'completed'
              or not (s.question_ids ? a.question_id::text) or a.created_at < s.created_at or a.created_at > s.last_activity_at)) then
    raise exception 'Bad session links';
  end if;
  select array_agg(id) into sessions from public.practice_sessions
    where user_id=u.id and filter_criteria->>'source'='test_seed';
  -- The same question occurs in several fixture sessions. Dashboard accuracy
  -- must come from each session’s own answer, even when a later one differs.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u.id,'app_metadata',jsonb_build_object('role','student'))::text,true);
  select sum(t.attempted),sum(t.correct) into displayed,right_answers
    from public.get_dashboard_recent_accuracy(u.id,sessions,'{}'::uuid[]) t;
  if displayed is distinct from 80 or right_answers is distinct from 56 then
    raise exception 'Incorrect dashboard accuracy % / %',right_answers,displayed;
  end if;
  perform set_config('request.jwt.claims',saved_claims,true);
  r := public.manage_test_student(u.id,u.email,'unseed','{}');
  if r->>'answers'<>'80' or (select count(*) from public.attempts where user_id=u.id) <> untouched then raise exception 'Unexpected activity removed'; end if;
  perform public.manage_test_student(u.id,u.email,'mode','{"mode":"tutor"}');
  update public.profiles set is_test=false where id=u.id;
  if exists(select from public.profiles where id=u.id and test_student_mode is not null) then raise exception 'Stale override'; end if;
  begin
    perform public.manage_test_student(u.id,u.email,'full','{}');
    raise exception 'Allowed an unflagged target';
  exception when raise_exception then
    if sqlerrm <> 'Choose a flagged, non-demo student.' then raise; end if;
  end;
  update public.profiles set is_test=true where id=u.id;
  perform public.manage_test_student(u.id,u.email,'plan','{}');
  perform public.manage_test_student(u.id,u.email,'onboarding','{}');
  r := public.manage_test_student(u.id,u.email,'seed',opts || '{"count":500,"exam":true}'::jsonb);
  if r->>'answers'<>'500' or (select sat_test_date from public.profiles where id=u.id) is null then raise exception 'Exam preset failed'; end if;
  perform public.manage_test_student(u.id,u.email,'assignments','{}');
  perform public.manage_test_student(u.id,u.email,'practice','{}');
  perform public.manage_test_student(u.id,u.email,'new','{}');
  if exists(select 1 from public.attempts where user_id=u.id) or (select count(*) from public.teacher_student_assignments where student_id=u.id) <> original
     or (select test_student_mode from public.profiles where id=u.id) is distinct from 'self' then raise exception 'Incorrect fresh state'; end if;
end;
$checks$;
select 'passed' as checks;
rollback;

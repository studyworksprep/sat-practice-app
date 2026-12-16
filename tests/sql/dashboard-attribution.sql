-- Included by dashboard-summaries.sql within its disposable transaction.
-- Extend the minimal original fixture to the columns the app uses today.
alter table public.assignments_v2 add column test_type text default 'sat',
  add column created_at timestamptz default '2026-11-01';
alter table public.attempts add column source text default 'practice', add column context_type text,
  add column context_id uuid, add column practice_session_id uuid;
alter table public.act_attempts add column source text default 'practice', add column context_type text,
  add column context_id uuid, add column practice_session_id uuid;

\ir ../../supabase/migrations/20261214212914_dashboard_attempt_attribution.sql

-- Every card within a bank shares a question. A second set of assignment
-- and session cards has no answers. None may pick up an adjacent result.
select set_config('request.jwt.claim.sub', '10000000-0000-0000-0000-000000000001', true);
insert into assignments_v2(id, assignment_type, question_ids, test_type)
select md5(label)::uuid, 'questions', array[md5(bank)::uuid], bank
from (values ('sat','sat-a'), ('sat','sat-b'), ('sat','sat-sim'),
             ('act','act-a'), ('act','act-b'), ('act','act-sim')) as x(bank,label);
insert into assignment_students_v2
select id, auth.uid(), '2026-11-02' from assignments_v2
where question_ids && array[md5('sat')::uuid, md5('act')::uuid];

insert into practice_sessions(id, user_id, test_type, created_at, question_ids, filter_criteria)
select md5(label)::uuid, auth.uid(), bank, '2026-11-01', jsonb_build_array(md5(bank)::uuid),
  case when label = 'seed' then '{"source":"test_seed"}'::jsonb
       when label like '%-generated' then
         jsonb_build_object('source','test_sim','assignment_id',md5(bank || '-sim')::uuid)
       else '{}'::jsonb end
from (values ('sat','sat-run'), ('sat','sat-blank'), ('sat','seed'), ('sat','sat-generated'),
             ('act','act-run'), ('act','act-blank'), ('act','act-generated')) as x(bank,label);

insert into attempts
  (id,user_id,question_id,is_correct,created_at,source,context_type,context_id,practice_session_id)
select md5(label)::uuid, auth.uid(), md5('sat')::uuid, correct, at_time::timestamptz, source,
  kind, md5(label)::uuid, md5(session_label)::uuid
from (values
  ('sat-a',   true,  '2026-11-01 10:01', 'practice',  'assignment', 'sat-a-run'),
  ('sat-run', false, '2026-11-01 10:02', 'practice',  'practice',   'sat-run'),
  ('sat-sim', false, '2026-11-01 10:03', 'test_sim',  'assignment', null),
  ('seed',    true,  '2026-11-01 10:04', 'test_seed', 'practice',   null)
) as x(label,correct,at_time,source,kind,session_label);
insert into act_attempts
  (id,user_id,question_id,is_correct,created_at,source,context_type,context_id,practice_session_id)
values
  (md5('act-a')::uuid, auth.uid(), md5('act')::uuid, false, '2026-11-01 10:01',
    'practice', 'assignment', md5('act-a')::uuid, md5('act-a-run')::uuid),
  (md5('act-run')::uuid, auth.uid(), md5('act')::uuid, true, '2026-11-01 10:02',
    'practice', 'practice', md5('act-run')::uuid, md5('act-run')::uuid),
  (md5('act-sim')::uuid, auth.uid(), md5('act')::uuid, false, '2026-11-01 10:03',
    'test_sim:' || md5('act-generated')::uuid::text, null, null, null),
  (md5('wrong-sim')::uuid, auth.uid(), md5('act')::uuid, true, '2026-11-01 10:04',
    'test_sim:' || md5('other')::uuid::text, null, null, null),
  (md5('before-issue')::uuid, auth.uid(), md5('act')::uuid, true, '2026-10-30',
    'practice', null, null, null);

set local role authenticated;
do $$
declare
  r record;
  student uuid := auth.uid();
begin
  for r in
    with expected(label, attempted, correct) as (values
      ('sat-a',1,1), ('sat-b',0,0), ('sat-sim',1,0),
      ('act-a',1,0), ('act-b',0,0), ('act-sim',1,0),
      ('sat-run',1,0), ('sat-blank',0,0), ('seed',1,1),
      ('act-run',1,1), ('act-blank',0,0),
      -- Unlinked ACT activity from the original fixture is still readable.
      ('legacy',1,1)
    )
    select e.*, a.attempted as actual_attempted, a.correct as actual_correct
    from expected e left join get_dashboard_recent_accuracy(
      student,
      array[md5('sat-run')::uuid,md5('sat-blank')::uuid,md5('seed')::uuid,
            md5('act-run')::uuid,md5('act-blank')::uuid,'30000000-0000-0000-0000-000000000002'::uuid],
      array[md5('sat-a')::uuid,md5('sat-b')::uuid,md5('sat-sim')::uuid,
            md5('act-a')::uuid,md5('act-b')::uuid,md5('act-sim')::uuid]
    ) a on a.id = case when e.label = 'legacy' then '30000000-0000-0000-0000-000000000002'::uuid
                       else md5(e.label)::uuid end
  loop
    if (r.actual_attempted,r.actual_correct) is distinct from (r.attempted,r.correct) then
      raise exception 'Dashboard % expected (%,%), got (%,%)',
        r.label,r.attempted,r.correct,r.actual_attempted,r.actual_correct;
    end if;
  end loop;
  assert not exists (select from get_dashboard_recent_accuracy(
    '10000000-0000-0000-0000-000000000002', array['30000000-0000-0000-0000-000000000004'::uuid], '{}')),
    'Different student requested on dashboard';
end;
$$;
reset role;

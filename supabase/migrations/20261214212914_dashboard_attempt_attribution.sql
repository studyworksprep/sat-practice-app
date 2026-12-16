-- Match the scope rules in lib/practice/attempt-scope.ts and assignment-attempt.ts.
-- Replacing the function in place preserves the existing execution grants.
CREATE OR REPLACE FUNCTION public.get_dashboard_recent_accuracy(p_user_id uuid, p_session_ids uuid[], p_assignment_ids uuid[])
 RETURNS TABLE(kind text, id uuid, attempted bigint, correct bigint)
 LANGUAGE plpgsql
 SECURITY INVOKER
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
    select 'assignment', a.id, coalesce(sim.test_type, a.test_type, 'sat'),
      case when sim.id is null then a.created_at else '-infinity'::timestamptz end,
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
        and case
          when q.generated then a.source = 'test_seed' and a.context_id = q.id
          when q.simulation is not null then
            a.source = 'test_sim' and a.context_type = 'assignment' and a.context_id = q.id
          when a.source in ('test_seed', 'test_sim') then false
          when q.kind = 'assignment' then a.context_type = 'assignment' and a.context_id = q.id
          when a.practice_session_id is not null then a.practice_session_id = q.id
          else (a.context_id = q.id and a.context_type in ('practice', 'review', 'training'))
            or (a.context_type is null and a.context_id is null)
        end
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
        and case
          when q.simulation is not null then a.source = 'test_sim:' || q.simulation::text
          when a.source = 'test_sim' or a.source like 'test_sim:%' then false
          -- Older ACT rows carry no context. Keep their existing date window.
          when a.practice_session_id is null and a.context_type is null and a.context_id is null then true
          when q.kind = 'assignment' then a.context_type = 'assignment' and a.context_id = q.id
          else a.practice_session_id = q.id
        end
      order by a.created_at desc, a.id desc limit 1
    ) latest on true
    where q.test_type = 'act'
  )
  -- Show the latest answer within the matched assignment or session.
  select a.kind, a.id, count(a.attempt_id), count(*) filter (where a.is_correct)
  from answers a group by a.kind, a.id;
end;
$function$;

revoke all on function public.get_dashboard_recent_accuracy(uuid, uuid[], uuid[])
  from public, anon, service_role;
grant execute on function public.get_dashboard_recent_accuracy(uuid, uuid[], uuid[])
  to authenticated;

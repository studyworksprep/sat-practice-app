-- The dashboard normally uses the latest answer since a session started.
-- Generated answers belong exclusively to their session, even when a small
-- question bank repeats an item or a genuine assignment uses the same item.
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
      s.question_ids, coalesce(s.filter_criteria->>'source' = 'test_seed',false) as generated
    from public.practice_sessions s
    where p_user_id = (select auth.uid()) and s.user_id = p_user_id
      and s.id = any(p_session_ids) and s.status = 'completed'
      and s.mode in ('practice', 'review') and s.test_type in ('sat', 'act')
      and coalesce(s.filter_criteria->>'assignment_id', '') = ''
      and coalesce(s.filter_criteria->>'kind', '') <> 'practice_test'
    union all
    select 'assignment', a.id, 'sat', '-infinity'::timestamptz,
      to_jsonb(a.question_ids), false
    from public.assignments_v2 a
    join public.assignment_students_v2 e on e.assignment_id = a.id
    where p_user_id = (select auth.uid()) and e.student_id = p_user_id
      and a.id = any(p_assignment_ids) and e.completed_at is not null
      and a.assignment_type in ('questions', 'lesson_pack')
      and a.archived_at is null and a.deleted_at is null
  ), questions as (
    select distinct g.kind, g.id, g.test_type, g.since, g.generated, q.question_id::uuid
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
                 else a.source is distinct from 'test_seed' end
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

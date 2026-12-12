-- The Performance tiles and chart share one rolling 30-day window. One
-- person who answered SAT and ACT questions in multiple weeks counts once.
-- Only the separate SAT heatmap applies a minimum sample size.
create or replace function public.get_roster_activity(p_roster uuid[], p_until timestamptz)
returns table (
  start_iso timestamptz, end_iso timestamptz,
  attempts bigint, correct bigint, students_with_activity bigint
)
language sql stable strict security invoker
set search_path = ''
as $$
  with activity as materialized (
    select a.user_id, a.is_correct, a.created_at
    from public.attempts a
    where a.user_id = any(p_roster)
      and a.created_at >= p_until - interval '720 hours' and a.created_at < p_until
    union all
    select t.user_id, t.is_correct, t.created_at
    from public.act_attempts t
    where t.user_id = any(p_roster)
      and t.created_at >= p_until - interval '720 hours' and t.created_at < p_until
  ),
  weekly as (
    select date_bin(interval '168 hours', a.created_at, p_until) as bucket,
           count(*) as n, count(*) filter (where a.is_correct) as right_answers
    from activity a
    group by 1
  ),
  -- Keep the newest four buckets a full week. The first contains only
  -- the oldest two days. Hour intervals stay aligned across DST changes.
  weeks as (
    select p_until - i * interval '168 hours' as bucket
    from generate_series(1, 5) as g(i)
  )
  select greatest(w.bucket, p_until - interval '720 hours'),
         w.bucket + interval '168 hours',
         coalesce(s.n, 0), coalesce(s.right_answers, 0),
         (select count(distinct a.user_id) from activity a)
  from weeks w
  left join weekly s using (bucket)
  order by w.bucket;
$$;

revoke all on function public.get_roster_activity(uuid[], timestamptz) from public, anon;
grant execute on function public.get_roster_activity(uuid[], timestamptz) to authenticated;

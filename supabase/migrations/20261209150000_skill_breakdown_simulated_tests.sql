-- =========================================================
-- get_student_skill_breakdown — count simulated practice tests as tests
-- =========================================================
-- The first version (20261206170000) marked an answer as a practice-test
-- answer only when attempts.source = 'practice_test'. The test student
-- simulator (simulate_student_attempt, 20261207233220) saves its SAT
-- practice-test answers with source 'test_sim' and context_type 'test',
-- so the Performance page's "Practice and practice tests" card counted
-- them as practice.
--
-- An answer is now from a test when either marker says so. The source
-- check stays: older practice-test answers have source 'practice_test'
-- and no context_type. coalesce keeps from_test a plain true/false
-- when source is null.
--
-- Everything else (signature, filters, SECURITY INVOKER, grants) is
-- unchanged.

create or replace function public.get_student_skill_breakdown(
  p_user_id     uuid,
  p_range_start timestamptz default null
)
returns table (
  domain_code text,
  domain_name text,
  skill_code  text,
  skill_name  text,
  difficulty  integer,
  from_test   boolean,
  attempts    bigint,
  correct     bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    q.domain_code,
    q.domain_name,
    q.skill_code,
    q.skill_name,
    q.difficulty,
    t.from_test,
    count(*)::bigint                             as attempts,
    count(*) filter (where a.is_correct)::bigint as correct
  from public.attempts a
  join public.questions_v2 q on q.id = a.question_id
  cross join lateral (
    select coalesce(a.source = 'practice_test' or a.context_type = 'test', false) as from_test
  ) t
  where a.user_id = p_user_id
    and (p_range_start is null or a.created_at >= p_range_start)
    and q.is_published is true
    and q.is_broken is not true
    and q.deleted_at is null
    and q.domain_name is not null
  group by
    q.domain_code, q.domain_name, q.skill_code, q.skill_name,
    q.difficulty, t.from_test;
$$;

revoke all on function public.get_student_skill_breakdown(uuid, timestamptz) from public, anon;
grant execute on function public.get_student_skill_breakdown(uuid, timestamptz) to authenticated;

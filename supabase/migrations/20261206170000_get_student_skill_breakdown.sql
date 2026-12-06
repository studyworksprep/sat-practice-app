-- =========================================================
-- get_student_skill_breakdown — Performance page counts
-- =========================================================
-- The Performance page (lib/practice/StudentStatsView.tsx — the
-- student's /performance and the tutor's /tutor/students/[id]/stats)
-- is a descriptive statistics page: it shows what a student has
-- answered and how it went, and leaves "what next" to the study plan.
--
-- Plain accuracy by skill hides the thing the page most needs to show:
-- as a student advances they are served harder questions, so their
-- accuracy flattens while their level rises. This function returns the
-- counts split by difficulty, so the page can put Easy / Medium / Hard
-- side by side for every skill and domain, and by where the answer came
-- from (practice test or not), so practice and test results can be
-- compared.
--
-- One row per (domain, skill, difficulty, from_test) the student has
-- answered — at most a few hundred rows; the page sums them into
-- skills, domains, sections and totals (lib/practice/stats-breakdown.ts).
--
-- p_range_start NULL = all time. Every attempt counts (not first tries
-- only): this is a record of answers, not a score.
--
-- Same question filter as get_student_dashboard_stats: unpublished,
-- broken and deleted questions are left out, so a bad answer key never
-- counts against a student.
--
-- SECURITY INVOKER: reads are governed by the existing RLS on attempts
-- (can_view), so a tutor sees their own students and anyone else gets
-- no rows.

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
    (a.source = 'practice_test')                 as from_test,
    count(*)::bigint                             as attempts,
    count(*) filter (where a.is_correct)::bigint as correct
  from public.attempts a
  join public.questions_v2 q on q.id = a.question_id
  where a.user_id = p_user_id
    and (p_range_start is null or a.created_at >= p_range_start)
    and q.is_published is true
    and q.is_broken is not true
    and q.deleted_at is null
    and q.domain_name is not null
  group by
    q.domain_code, q.domain_name, q.skill_code, q.skill_name,
    q.difficulty, (a.source = 'practice_test');
$$;

revoke all on function public.get_student_skill_breakdown(uuid, timestamptz) from public, anon;
grant execute on function public.get_student_skill_breakdown(uuid, timestamptz) to authenticated;

-- Set-based SELECT rules for the six tables whose read policies called
-- can_view() (or a helper built on it) once per row.
--
-- Why: can_view() and the assignment helpers are SECURITY DEFINER SQL
-- functions, so Postgres cannot inline them and runs them for every row
-- a query touches (measured in production: ~1.45 ms per
-- assignment_students_v2 row, ~0.6 ms per profiles row). A tutor with
-- one assignment paid for a check on every assignment row on the
-- platform. The rules below work out "who can I see" and "which
-- assignments can I see" ONCE per query (uncorrelated sub-selects that
-- Postgres runs a single time and probes as a hash), which is how
-- attempts_select already works.
--
-- What does NOT change: who can see what. The visibility rule is still
-- the one in can_view_from(): self, direct tutor -> student, manager ->
-- tutor, manager -> student through a managed tutor, and the legacy
-- class path; admins see everything. tests/sql/visibility-rls.sql runs
-- the old and new rules side by side and fails on any difference, and
-- pins visible_user_ids() to can_view_from() so the two cannot drift.
--
-- Only the SELECT policies are replaced. INSERT/UPDATE/DELETE policies
-- still call can_view() directly; they check a handful of rows per
-- statement, so the per-row cost does not matter there.

-- Everyone the caller may view, as a set. Mirrors can_view_from()
-- branch for branch (admin is handled by is_admin() in the policies).
create or replace function public.visible_user_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  -- Self.
  select auth.uid() where auth.uid() is not null

  union

  -- Direct tutor -> student.
  select tsa.student_id
  from public.teacher_student_assignments tsa
  where tsa.teacher_id = auth.uid()

  union

  -- Direct manager -> tutor.
  select mta.teacher_id
  from public.manager_teacher_assignments mta
  where mta.manager_id = auth.uid()

  union

  -- Transitive manager -> student via a tutor the manager oversees.
  select tsa.student_id
  from public.manager_teacher_assignments mta
  join public.teacher_student_assignments tsa using (teacher_id)
  where mta.manager_id = auth.uid()

  union

  -- Class-based legacy path. Retires with class_enrollments.
  select ce.student_id
  from public.class_enrollments ce
  join public.classes c on c.id = ce.class_id
  where c.teacher_id = auth.uid();
$$;

-- Assignments with at least one recipient the caller may view
-- (set form of assignment_has_visible_student; also covers the
-- caller's own assignments as a student).
create or replace function public.visible_recipient_assignment_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select distinct asv.assignment_id
  from public.assignment_students_v2 asv
  where asv.student_id in (select public.visible_user_ids());
$$;

-- Assignments owned by someone the caller may view
-- (set form of assignment_teacher_visible).
create or replace function public.visible_teacher_assignment_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
  from public.assignments_v2 a
  where a.teacher_id in (select public.visible_user_ids());
$$;

-- Same execute grants as can_view(): signed-in users and the service
-- role only.
revoke all on function public.visible_user_ids() from public, anon;
revoke all on function public.visible_recipient_assignment_ids() from public, anon;
revoke all on function public.visible_teacher_assignment_ids() from public, anon;
grant execute on function public.visible_user_ids() to authenticated, service_role;
grant execute on function public.visible_recipient_assignment_ids() to authenticated, service_role;
grant execute on function public.visible_teacher_assignment_ids() to authenticated, service_role;

-- profiles: was can_view(id).
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select
  using (
    id = (select auth.uid())
    or (select public.is_admin())
    or id in (select public.visible_user_ids())
  );

-- study_plans: was can_view(student_id).
drop policy if exists study_plans_select on public.study_plans;
create policy study_plans_select on public.study_plans
  for select to authenticated
  using (
    (select public.is_admin())
    or student_id in (select public.visible_user_ids())
  );

-- plan_tasks: was EXISTS (plan whose student passes can_view).
drop policy if exists plan_tasks_select on public.plan_tasks;
create policy plan_tasks_select on public.plan_tasks
  for select to authenticated
  using (
    plan_id in (
      select p.id
      from public.study_plans p
      where (select public.is_admin())
         or p.student_id in (select public.visible_user_ids())
    )
  );

-- assignments_v2: was can_view(teacher_id)
--   OR is_v2_assignment_student(id, auth.uid())
--   OR assignment_has_visible_student(id).
-- The middle branch is a subset of the last one (you can always view
-- yourself), so two branches remain.
drop policy if exists av2_select on public.assignments_v2;
create policy av2_select on public.assignments_v2
  for select
  using (
    (select public.is_admin())
    or teacher_id in (select public.visible_user_ids())
    or id in (select public.visible_recipient_assignment_ids())
  );

-- assignment_students_v2: was can_view(student_id)
--   OR assignment_teacher_visible(assignment_id).
drop policy if exists asv2_select on public.assignment_students_v2;
create policy asv2_select on public.assignment_students_v2
  for select
  using (
    student_id = (select auth.uid())
    or (select public.is_admin())
    or student_id in (select public.visible_user_ids())
    or assignment_id in (select public.visible_teacher_assignment_ids())
  );

-- practice_sessions: was (user_id = auth.uid()) OR can_view(user_id).
drop policy if exists practice_sessions_select on public.practice_sessions;
create policy practice_sessions_select on public.practice_sessions
  for select
  using (
    user_id = (select auth.uid())
    or (select public.is_admin())
    or user_id in (select public.visible_user_ids())
  );

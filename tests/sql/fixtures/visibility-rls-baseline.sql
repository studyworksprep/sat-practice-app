-- The visibility rules as production ran them on 2026-12-11, before
-- 20261211201500_set_based_visibility_select_policies.sql. Function
-- bodies and policy expressions are copied from the live catalog
-- (pg_get_functiondef / pg_policies), not from older repo files.
-- tests/sql/visibility-rls.sql loads this, records who can see what,
-- applies the migration, and requires the answer to be identical.

create function public.is_admin() returns boolean
language sql stable set search_path to 'public' as $$
  SELECT COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

create function public.can_view_from(viewer uuid, target uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select
    viewer = target
    or exists (
      select 1 from public.teacher_student_assignments tsa
      where tsa.teacher_id = viewer and tsa.student_id = target
    )
    or exists (
      select 1 from public.manager_teacher_assignments mta
      where mta.manager_id = viewer and mta.teacher_id = target
    )
    or exists (
      select 1
      from public.manager_teacher_assignments mta
      join public.teacher_student_assignments tsa using (teacher_id)
      where mta.manager_id = viewer and tsa.student_id = target
    )
    or exists (
      select 1
      from public.class_enrollments ce
      join public.classes c on c.id = ce.class_id
      where ce.student_id = target and c.teacher_id = viewer
    );
$$;

create function public.can_view(target uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can_view_from(auth.uid(), target);
$$;

create function public.assignment_has_visible_student(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.assignment_students_v2 asv
    where asv.assignment_id = p_assignment_id and public.can_view(asv.student_id)
  );
$$;

create function public.assignment_teacher_visible(p_assignment_id uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from public.assignments_v2 a
    where a.id = p_assignment_id and public.can_view(a.teacher_id)
  );
$$;

create function public.is_v2_assignment_student(p_assignment_id uuid, p_student_id uuid) returns boolean
language sql security definer set search_path to '' as $$
  select exists (
    select 1 from public.assignment_students_v2
    where assignment_id = p_assignment_id and student_id = p_student_id
  );
$$;

create function public.list_visible_users(role_filter text default null)
returns table (user_id uuid, role text)
language sql stable security definer set search_path to 'public' as $$
  with visible as (
    select id as user_id from public.profiles where id = auth.uid()
    union
    select id as user_id from public.profiles where public.is_admin()
    union
    select tsa.student_id as user_id
    from public.teacher_student_assignments tsa where tsa.teacher_id = auth.uid()
    union
    select mta.teacher_id as user_id
    from public.manager_teacher_assignments mta where mta.manager_id = auth.uid()
    union
    select tsa.student_id as user_id
    from public.manager_teacher_assignments mta
    join public.teacher_student_assignments tsa using (teacher_id)
    where mta.manager_id = auth.uid()
    union
    select ce.student_id as user_id
    from public.class_enrollments ce
    join public.classes c on c.id = ce.class_id
    where c.teacher_id = auth.uid()
  )
  select distinct p.id as user_id, p.role
  from visible v
  join public.profiles p on p.id = v.user_id
  where role_filter is null or role_filter = '' or p.role = role_filter;
$$;

revoke all on function public.can_view(uuid) from public;
revoke all on function public.can_view_from(uuid, uuid) from public;
revoke all on function public.is_v2_assignment_student(uuid, uuid) from public;
revoke all on function public.list_visible_users(text) from public;
grant execute on function public.can_view(uuid) to authenticated;
grant execute on function public.can_view_from(uuid, uuid) to authenticated;
grant execute on function public.is_v2_assignment_student(uuid, uuid) to authenticated;
grant execute on function public.list_visible_users(text) to authenticated;

create policy profiles_select on public.profiles for select
  using (can_view(id));
create policy study_plans_select on public.study_plans for select to authenticated
  using (can_view(student_id));
create policy plan_tasks_select on public.plan_tasks for select to authenticated
  using (exists (select 1 from study_plans p
                 where p.id = plan_tasks.plan_id and can_view(p.student_id)));
create policy av2_select on public.assignments_v2 for select
  using (can_view(teacher_id)
         or is_v2_assignment_student(id, auth.uid())
         or assignment_has_visible_student(id));
create policy asv2_select on public.assignment_students_v2 for select
  using (can_view(student_id) or assignment_teacher_visible(assignment_id));
create policy practice_sessions_select on public.practice_sessions for select
  using ((user_id = auth.uid()) or can_view(user_id));

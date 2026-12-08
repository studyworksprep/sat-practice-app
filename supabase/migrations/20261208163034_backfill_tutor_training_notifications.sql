-- Backfill the week before rollout for unread, pending training assignments.
-- Anchor the window to rollout so it does not move on retries or later visits.
create or replace function public.get_tutor_dashboard_notifications()
returns table (kind text, subject_id uuid, occurred_at timestamptz, label text)
language sql
stable
security invoker
set search_path = ''
as $function$
  with tutor as (
    select p.id, f.value::timestamptz as start_at
    from public.profiles p
    join public.feature_flags f on f.key = 'tutor_dashboard_notifications_start_at'
    where p.id = (select auth.uid()) and p.role in ('teacher', 'manager', 'admin')
  ),
  notifications as (
    select
      t.id as tutor_id,
      'student'::text as kind,
      r.student_id as subject_id,
      r.created_at as occurred_at,
      coalesce(nullif(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), 'Student') as label
    from tutor t
    join public.teacher_student_assignments r on r.teacher_id = t.id and r.created_at >= t.start_at
    join public.profiles p on p.id = r.student_id
    where p.role = 'student' and p.is_active is distinct from false

    union all

    select
      t.id,
      'assignment'::text,
      a.id,
      r.created_at,
      coalesce(nullif(btrim(a.title), ''), l.title, pt.name, 'Training assignment')
    from tutor t
    join public.assignment_students_v2 r on r.student_id = t.id
      and r.created_at >= t.start_at - interval '7 days'
    join public.assignments_v2 a on a.id = r.assignment_id
    left join public.lessons l on l.id = a.lesson_id
    left join public.practice_tests_v2 pt on pt.id = a.practice_test_id
    -- Match the trainee inbox, which currently supports SAT.
    where r.test_type = 'sat' and r.completed_at is null
      and a.archived_at is null and a.deleted_at is null and a.teacher_id <> t.id
  )
  select n.kind, n.subject_id, n.occurred_at, n.label
  from notifications n
  where not exists (
    select 1 from public.tutor_notification_reads r
    where r.tutor_id = n.tutor_id and r.kind = n.kind
      and r.subject_id = n.subject_id and r.occurred_at = n.occurred_at
  )
  order by n.occurred_at desc, n.kind, n.subject_id;
$function$;

update public.feature_flags
set description = 'Start of tutor dashboard notifications. Student roster notices start at rollout and training assignment notices include the previous seven days.'
where key = 'tutor_dashboard_notifications_start_at';

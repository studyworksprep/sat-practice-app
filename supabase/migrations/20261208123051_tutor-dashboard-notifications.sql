-- Derive new tutor work from roster and assignment links. Read receipts are
-- per event so opening one item clears only that tutor's notification.
create table if not exists public.tutor_notification_reads (
  tutor_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('student', 'assignment')),
  subject_id uuid not null,
  occurred_at timestamptz not null,
  primary key (tutor_id, kind, subject_id, occurred_at)
);

alter table public.tutor_notification_reads enable row level security;
revoke all on public.tutor_notification_reads from public, anon, authenticated;
grant select, insert on public.tutor_notification_reads to authenticated;

drop policy if exists tutor_notification_reads_select on public.tutor_notification_reads;
create policy tutor_notification_reads_select on public.tutor_notification_reads
  for select to authenticated using (tutor_id = (select auth.uid()));

drop policy if exists tutor_notification_reads_insert on public.tutor_notification_reads;
create policy tutor_notification_reads_insert on public.tutor_notification_reads
  for insert to authenticated with check (
    tutor_id = (select auth.uid())
    and coalesce((select auth.jwt()) -> 'app_metadata' ->> 'is_demo', 'false') <> 'true'
    and exists (
      select 1 from public.profiles p
      where p.id = tutor_notification_reads.tutor_id and p.role in ('teacher', 'manager', 'admin')
    )
  );

insert into public.feature_flags (key, value, description)
values (
  'tutor_dashboard_notifications_start_at',
  now()::text,
  'Start of tutor dashboard notifications. Existing roster and assignment links before this timestamp are excluded.'
)
on conflict (key) do nothing;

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
    join public.assignment_students_v2 r on r.student_id = t.id and r.created_at >= t.start_at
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

revoke all on function public.get_tutor_dashboard_notifications() from public, anon;
grant execute on function public.get_tutor_dashboard_notifications() to authenticated;

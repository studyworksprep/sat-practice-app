-- The Assignments list needs counts across a tutor's history, but only
-- the selected page's summaries and names should cross the API boundary.
-- p_as_of is the latest local calendar date considered past due.
create or replace function public.tutor_assignment_page(
  p_teacher_id uuid,
  p_section text,
  p_search text,
  p_sort text,
  p_page integer,
  p_as_of date
)
returns jsonb
language sql stable
security invoker
set search_path = ''
as $$
  with summaries as materialized (
    select a.id, a.title, a.created_at, a.archived_at, a.due_date, a.assignment_type, a.test_type,
      c.student_count, c.completed_count, c.reviewed_count, c.reviewed_unfinished,
      case
        when a.archived_at is not null then 'archived'
        when c.student_count > 0 and c.reviewed_count = c.student_count and not c.reviewed_unfinished
          then 'reviewed'
        else 'active'
      end as section,
      a.archived_at is null and a.due_date is not null and a.due_date <= p_as_of
        and c.has_open_copy as overdue,
      coalesce(c.completed_count::float8 / nullif(c.student_count, 0), 0) as progress
    from public.assignments_v2 a
    -- Scope each recipient scan by the indexed parent key before applying
    -- recipient RLS. No profile lookups are needed for totals.
    cross join lateral (
      select count(*) as student_count, count(r.completed_at) as completed_count,
        count(r.reviewed_at) as reviewed_count,
        count(*) filter (where r.reviewed_at is not null and r.completed_at is null) > 0 as reviewed_unfinished,
        count(*) filter (where r.reviewed_at is null and r.completed_at is null) > 0 as has_open_copy
      from public.assignment_students_v2 r where r.assignment_id = a.id
    ) c
    where a.teacher_id = p_teacher_id and p_teacher_id = (select auth.uid())
      and (select public.is_teacher()) and a.deleted_at is null
  ), totals as (
    select jsonb_build_object(
        'active', count(*) filter (where section = 'active'),
        'reviewed', count(*) filter (where section = 'reviewed'),
        'archived', count(*) filter (where section = 'archived')
      ) as counts,
      coalesce(sum(student_count) filter (where section = 'active'), 0) as assigned,
      coalesce(sum(completed_count) filter (where section = 'active'), 0) as completed,
      count(*) filter (where overdue) as overdue
    from summaries
  ), names as not materialized (
    select p.id, coalesce(nullif(concat_ws(' ', nullif(p.first_name, ''), nullif(p.last_name, '')), ''),
                          p.email, '') as display_name
    from public.profiles p
  ), matches as materialized (
    select s.* from summaries s
    where s.section = p_section
      and (coalesce(btrim(p_search), '') = '' or exists (
        select 1 from public.assignment_students_v2 r
        join names n on n.id = r.student_id
        where r.assignment_id = s.id
          -- Literal substring, including underscores and percent signs.
          and strpos(lower(n.display_name collate pg_catalog."en-US-x-icu"),
                     lower(btrim(p_search) collate pg_catalog."en-US-x-icu")) > 0
        offset 0
      ))
  ), bounds as (
    select count(*) as total, greatest(1, (count(*) + 11) / 12) as pages
    from matches
  ), paging as (
    select total, pages, least(pages, greatest(1, p_page)) as page from bounds
  ), ranked as (
    select m.*, row_number() over (order by
      case when p_sort = 'oldest' then created_at end,
      case when p_sort = 'due-soonest' then due_date end asc nulls last,
      case when p_sort = 'due-latest' then due_date end desc nulls last,
      case when p_sort = 'least-progress' then progress end,
      case when p_sort = 'most-progress' then progress end desc,
      case when p_sort = 'title' then coalesce(title, '') end collate pg_catalog."en-US-x-icu",
      created_at desc, id
    ) as pos from matches m
  ), selected as materialized (
    -- Keep in sync with PAGE_SIZE in assignments/helpers.ts.
    select r.* from ranked r cross join paging p
    where r.pos > (p.page - 1) * 12 and r.pos <= p.page * 12
  ), cards as (
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'title', s.title, 'created_at', s.created_at, 'archived_at', s.archived_at,
      'due_date', s.due_date, 'assignment_type', s.assignment_type, 'test_type', s.test_type,
      'studentNames', coalesce(c.names, '{}'::text[]), 'studentCount', s.student_count,
      'completedCount', s.completed_count, 'reviewedCount', s.reviewed_count,
      'reviewedUnfinished', s.reviewed_unfinished, 'overdue', s.overdue,
      'single', case when s.student_count = 1 then jsonb_build_object(
        'studentId', c.student_id, 'studentName', coalesce(nullif(c.names[1], ''), 'Student'),
        'assignedAt', coalesce(c.assigned_at, s.created_at), 'completedAt', c.completed_at
      ) end
    ) order by s.pos) as items
    from selected s
    cross join lateral (
      select array_agg(coalesce(n.display_name, '') order by r.student_id) as names,
        min(r.student_id::text) as student_id, min(r.created_at) as assigned_at, min(r.completed_at) as completed_at
      from public.assignment_students_v2 r
      left join names n on n.id = r.student_id
      where r.assignment_id = s.id
    ) c
  )
  select jsonb_build_object(
    'view', jsonb_build_object('items', coalesce(c.items, '[]'::jsonb),
      'page', p.page, 'totalPages', p.pages, 'totalCount', p.total),
    'counts', t.counts, 'totalAssignments', t.assigned,
    'totalCompletions', t.completed, 'overdueCount', t.overdue
  )
  from paging p cross join totals t cross join cards c;
$$;

revoke all on function public.tutor_assignment_page(uuid, text, text, text, integer, date) from public, anon;
grant execute on function public.tutor_assignment_page(uuid, text, text, text, integer, date) to authenticated;

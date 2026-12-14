-- One transaction for the Assignments list. Read and lock only the
-- caller's live assignments and their visible recipients, in a consistent
-- order for overlapping requests. Leave individual review policy (including
-- the ability to explicitly review unfinished work) with the existing RPC.
create or replace function public.set_assignments_reviewed(
  p_assignment_ids uuid[],
  p_reviewed boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  recipient record;
  previous_assignment uuid;
  found_assignments integer := 0;
  changed_students uuid[] := '{}';
  skipped integer := 0;
  unchanged integer := 0;
begin
  if actor is null or public.is_teacher() is not true or public.is_demo() is not false then
    raise exception using errcode = '42501', message = 'A tutor with write access is required.';
  end if;

  if p_reviewed is null or p_assignment_ids is null
     or cardinality(p_assignment_ids) not between 1 and 100
     or array_ndims(p_assignment_ids) <> 1
     or (select count(distinct id) from unnest(p_assignment_ids) as ids(id)) <> cardinality(p_assignment_ids) then
    raise exception using errcode = '22023', message = 'Supply a review state and 1 to 100 distinct assignment IDs.';
  end if;

  for recipient in
    select c.assignment_id, c.student_id, c.completed_at, c.reviewed_at
    from public.assignments_v2 a
    join public.assignment_students_v2 c on c.assignment_id = a.id
    where a.id = any(p_assignment_ids) and a.teacher_id = actor
      and a.deleted_at is null and a.archived_at is null
    order by c.assignment_id, c.student_id
    for update of a, c
  loop
    if previous_assignment is distinct from recipient.assignment_id then
      found_assignments := found_assignments + 1;
      previous_assignment := recipient.assignment_id;
    end if;

    if (recipient.reviewed_at is not null) = p_reviewed then
      unchanged := unchanged + 1;
    elsif p_reviewed and recipient.completed_at is null then
      skipped := skipped + 1;
    else
      -- Preserve can_view, original reviewer attribution and demo checks.
      -- Let any exception abort the whole request, including earlier writes.
      perform public.set_assignment_reviewed(recipient.assignment_id, recipient.student_id, p_reviewed);
      changed_students := array_append(changed_students, recipient.student_id);
    end if;
  end loop;

  -- Missing, archived, foreign and empty assignments all have the same
  -- outcome. No partial success, and no disclosure of inaccessible IDs.
  if found_assignments <> cardinality(p_assignment_ids) then
    raise exception using errcode = '42501', message = 'One or more assignments are unavailable.';
  end if;

  return jsonb_build_object(
    'count', cardinality(changed_students), 'student_ids', changed_students,
    'skipped', skipped, 'unchanged', unchanged
  );
end;
$$;

revoke all on function public.set_assignments_reviewed(uuid[], boolean) from public, anon;
grant execute on function public.set_assignments_reviewed(uuid[], boolean) to authenticated;

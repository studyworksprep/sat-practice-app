-- Optimistic concurrency for both tutor draft editors. Introduce a
-- separate entry point so the currently deployed app keeps working
-- while the new server actions roll out. RLS still applies to every write.
create or replace function public.save_tutor_lesson_revision_checked(
  p_revision_id uuid,
  p_expected_updated_at timestamptz,
  p_blocks jsonb,
  p_title text default null,
  p_description text default null,
  p_confirm_clear boolean default false
)
returns timestamptz
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_version timestamptz;
begin
  -- Keep this lock across the comparison, block replacement and return
  -- of the exact DB timestamp (including sub-millisecond precision).
  select r.updated_at into current_version
  from public.lesson_revisions r
  where r.id = p_revision_id and r.owner_id = auth.uid()
    and r.state in ('draft', 'changes_requested')
  for update;
  if not found or not public.can_edit_lesson_revision(p_revision_id) then
    raise exception using errcode = '42501', message = 'This draft is not editable.';
  end if;
  if p_expected_updated_at is null or current_version is distinct from p_expected_updated_at then
    raise exception using errcode = 'PT409', message = 'This draft has changed. Copy your edits before reloading.';
  end if;
  if p_blocks = '[]'::jsonb and p_confirm_clear is not true
    and exists (select 1 from public.lesson_revision_blocks where revision_id = p_revision_id) then
    raise exception using errcode = '22023', message = 'Confirm removal of all saved blocks.';
  end if;

  perform public.save_tutor_lesson_revision(p_revision_id, p_blocks, p_title, p_description);
  select r.updated_at into strict current_version
  from public.lesson_revisions r where r.id = p_revision_id;
  return current_version;
end;
$$;

revoke all on function public.save_tutor_lesson_revision_checked(uuid, timestamptz, jsonb, text, text, boolean)
  from public, anon;
grant execute on function public.save_tutor_lesson_revision_checked(uuid, timestamptz, jsonb, text, text, boolean)
  to authenticated;

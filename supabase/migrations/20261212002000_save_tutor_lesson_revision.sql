-- Save tutor draft metadata and blocks in one transaction. Keep the
-- caller's privileges and row policies; this must never bypass RLS.
create or replace function public.save_tutor_lesson_revision(
  p_revision_id uuid,
  p_blocks jsonb,
  p_title text default null,
  p_description text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if pg_catalog.jsonb_typeof(p_blocks) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Blocks must be an array.';
  end if;
  if p_title is not null and pg_catalog.btrim(p_title) = '' then
    raise exception using errcode = '22023', message = 'Give the lesson a name before saving.';
  end if;
  if not public.can_edit_lesson_revision(p_revision_id) then
    raise exception using errcode = '42501', message = 'This draft is not editable.';
  end if;

  -- The update locks the editable revision for concurrent saves. Repeat
  -- owner/state conditions here rather than trusting the earlier read.
  -- A null title is the advanced editor's blocks-only save.
  update public.lesson_revisions as revision
  set title = coalesce(p_title, revision.title),
      description = case when p_title is null then revision.description else p_description end,
      updated_at = pg_catalog.now()
  where revision.id = p_revision_id
    and revision.owner_id = auth.uid()
    and revision.state in ('draft', 'changes_requested');
  if not found then
    raise exception using errcode = '42501', message = 'This draft is not editable.';
  end if;

  delete from public.lesson_revision_blocks
  where revision_id = p_revision_id;

  -- Do not accept a revision ID from the payload. Any insert error is
  -- intentionally uncaught so the update and delete are rolled back.
  insert into public.lesson_revision_blocks (
    id, revision_id, source_block_id, sort_order, block_type, content
  )
  select block.id, p_revision_id, block.source_block_id, block.sort_order,
         block.block_type, block.content
  from pg_catalog.jsonb_to_recordset(p_blocks) as block(
    id uuid, source_block_id uuid, sort_order integer, block_type text, content jsonb
  );
end;
$$;

revoke execute on function public.save_tutor_lesson_revision(uuid, jsonb, text, text)
  from public, anon;
grant execute on function public.save_tutor_lesson_revision(uuid, jsonb, text, text)
  to authenticated;

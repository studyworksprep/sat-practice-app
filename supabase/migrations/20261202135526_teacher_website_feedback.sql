-- Keep the original admin reports readable. New teacher reports carry a
-- snapshot of the account and page even if the account is later removed.
alter table public.bug_reports
  add column category text check (category in ('bug', 'feature')),
  add column reporter_id uuid,
  add column reporter_role text,
  add column page_path varchar(2048),
  add column browser varchar(512),
  add column viewport varchar(24),
  add column app_revision varchar(64),
  add column submission_key uuid,
  add constraint bug_reports_reporter_submission_key unique (reporter_id, submission_key);

-- Staff may submit as themselves. The existing admin-only policy handles
-- reading and triage. The existing restrictive demo policies still apply.
create policy "Staff submit their own website feedback"
  on public.bug_reports for insert to authenticated
  with check (
    (select public.is_teacher())
    and reporter_id = (select auth.uid())
    and created_by is not distinct from (select auth.jwt() ->> 'email')
    and reporter_role = (select auth.jwt() -> 'app_metadata' ->> 'role')
    and category is not null and submission_key is not null
    and left(page_path, 1) = '/' and left(page_path, 2) <> '//'
    and position(chr(92) in page_path) = 0 and page_path !~ '[?#[:space:][:cntrl:]]'
    and char_length(btrim(title)) between 1 and 120
    and char_length(btrim(description)) between 1 and 4000
    and created_at = now() and status = 'open' and image_url is null
  );

create policy "Keep website feedback private from demo accounts"
  on public.bug_reports as restrictive for select to authenticated
  using (not (select public.is_demo()));

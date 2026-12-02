-- Official ACT scores.
--
-- Until now an ACT student's official results had nowhere to go:
-- sat_official_scores is CHECK test_type in ('SAT','PSAT') and its
-- columns (rw/math, composite = rw + math, 160-800 in steps of 10) are
-- the SAT's shape. Several readers (tutor impact numbers in
-- lib/practice/superscore.js, the progress chart, the LessonWorks sync)
-- assume every row there is on the 1600 scale, so ACT rows get their
-- own table rather than a test_type on that one.
--
-- One row per score report (sitting). Sections are the ACT's 1-36 scale.
-- English, Math and Reading are always reported; Science is optional on
-- the enhanced ACT (Sept 2025 onward), where the composite is the
-- rounded average of English, Math and Reading. On the classic ACT the
-- composite averages all four. The composite is stored as printed on
-- the report and must match one of the two rules (ACT rounds halves up;
-- Postgres round() on numeric does the same for positive values). The
-- STEM score (Math + Science) and superscores are derived in the app.
--
-- Access mirrors sat_official_scores after 20261115210000:
--   read    anyone who can_view the student (the student, their tutors,
--           managers, admins);
--   insert  a tutor who can view the student, or the student for
--           themselves; created_by is pinned to the caller either way,
--           so "self-reported" (created_by = student_id) can't be forged
--           in either direction;
--   delete  a tutor who can view the student, or the student for rows
--           they entered;
--   update  nobody (no policy): remove and re-add to correct a row;
--   demo accounts can never write (restrictive, as on the SAT table).

create table public.act_official_scores (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  test_date date not null,
  english_score integer not null,
  math_score integer not null,
  reading_score integer not null,
  science_score integer,
  composite_score integer not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint act_official_scores_english_range check (english_score between 1 and 36),
  constraint act_official_scores_math_range check (math_score between 1 and 36),
  constraint act_official_scores_reading_range check (reading_score between 1 and 36),
  constraint act_official_scores_science_range check (science_score between 1 and 36),
  constraint act_official_scores_composite_rule check (
    composite_score = round((english_score + math_score + reading_score)::numeric / 3)
    or (science_score is not null
        and composite_score = round((english_score + math_score + reading_score + science_score)::numeric / 4))
  ),
  -- One row per sitting: a tutor and the student entering the same test
  -- would otherwise both count.
  constraint act_official_scores_student_sitting_key unique (student_id, test_date)
);

comment on table public.act_official_scores is
  'Official ACT score reports, one row per sitting. App rules: lib/practice/act-official-scores.ts.';
comment on column public.act_official_scores.science_score is
  'Optional on the enhanced ACT (Sept 2025 onward); always present on the classic ACT.';
comment on column public.act_official_scores.composite_score is
  'As printed on the report: round(avg(E, M, R)) on the enhanced ACT, round(avg(E, M, R, S)) on the classic.';
comment on column public.act_official_scores.created_by is
  'Who entered the row. Equal to student_id means self-reported: shown to tutors with a badge.';

alter table public.act_official_scores enable row level security;

revoke all on public.act_official_scores from anon;
grant select, insert, delete on public.act_official_scores to authenticated;

create policy act_official_scores_select on public.act_official_scores
  for select to authenticated
  using (public.can_view(student_id));

create policy act_official_scores_tutor_insert on public.act_official_scores
  for insert to authenticated
  with check (public.is_teacher() and public.can_view(student_id) and created_by = (select auth.uid()));

create policy act_official_scores_tutor_delete on public.act_official_scores
  for delete to authenticated
  using (public.is_teacher() and public.can_view(student_id));

create policy act_official_scores_student_insert on public.act_official_scores
  for insert to authenticated
  with check (student_id = (select auth.uid()) and created_by = (select auth.uid()));

create policy act_official_scores_student_delete on public.act_official_scores
  for delete to authenticated
  using (student_id = (select auth.uid()) and created_by = (select auth.uid()));

create policy demo_readonly_insert on public.act_official_scores
  as restrictive for insert to authenticated
  with check (not public.is_demo());

create policy demo_readonly_update on public.act_official_scores
  as restrictive for update to authenticated
  using (not public.is_demo()) with check (not public.is_demo());

create policy demo_readonly_delete on public.act_official_scores
  as restrictive for delete to authenticated
  using (not public.is_demo());

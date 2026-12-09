-- =========================================================
-- act_questions.is_unscored: field-test items on online practice tests
-- =========================================================
-- Online practice tests (act_forms.kind = 'practice') carry ACT's
-- unscored field-test items alongside the scored ones, so a section
-- can have more questions than its act_score_conversion scale covers
-- (Practice Test 1 Math: 45 questions, scale raw 0-41). Scoring
-- counted every question, so a strong Math section produced a raw
-- score above the scale and no scaled score (2026-12-09, a student's
-- 43/45 on ACT-25MC1 Math).
--
-- The flag marks those items. lib/practice-test/act-attempt.ts
-- (sectionRawScore) leaves them out of raw correct and raw total;
-- students still answer and review them as usual.
--
-- Values: ACT-25MC1 (Online Practice Test 1) Math 7, 16, 29, 40,
-- supplied by the owner from ACT's answer key on 2026-12-09.

alter table public.act_questions
  add column if not exists is_unscored boolean not null default false;

comment on column public.act_questions.is_unscored is
  'ACT unscored field-test item (online practice tests only). Excluded from raw and scaled scores; still shown and reviewable.';

update public.act_questions
set is_unscored = true
where source_test = 'ACT-25MC1'
  and section = 'math'
  and source_ordinal in (7, 16, 29, 40)
  and deleted_at is null;

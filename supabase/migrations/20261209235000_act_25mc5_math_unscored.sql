-- =========================================================
-- Flag ACT Online Practice Test 2 (ACT-25MC5) unscored Math items
-- =========================================================
-- Follows 20261209234000_act_questions_is_unscored.sql. Numbers come
-- from the "Not Scored" rows of the Mathematics scoring key in ACT's
-- Practice Test 2 PDF (supplied by the owner 2026-12-09): 8, 18, 28, 38.
--
-- Only Math needs flags on ACT-25MC1 and ACT-25MC5. The English,
-- Reading and Science imports already left out their Not Scored items
-- (checked against both PDFs' scoring keys on 2026-12-09), so those
-- sections hold exactly the 40 / 27 / 34 scored questions.

update public.act_questions
set is_unscored = true
where source_test = 'ACT-25MC5'
  and section = 'math'
  and source_ordinal in (8, 18, 28, 38)
  and deleted_at is null;

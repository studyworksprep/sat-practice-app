-- Tutors may complete the domain breakdown on a score they can already manage.
-- Keep the sitting, section scores and self-reported marker fixed.
revoke update on public.sat_official_scores from public, anon, authenticated;
grant update (
  domain_ini, domain_cas, domain_eoi, domain_sec,
  domain_alg, domain_atm, domain_pam, domain_geo
) on public.sat_official_scores to authenticated;

create policy sat_official_scores_tutor_update_domains on public.sat_official_scores
  for update to authenticated
  using ((select public.is_teacher()) and not (select public.is_demo()) and public.can_view(student_id))
  with check ((select public.is_teacher()) and not (select public.is_demo()) and public.can_view(student_id));

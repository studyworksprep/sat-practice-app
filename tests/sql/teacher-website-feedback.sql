-- Run on the development schema. All fixtures are transaction-local.
begin;
set local role authenticated;
do $$
declare
  reporter uuid := gen_random_uuid();
  submission uuid := gen_random_uuid();
  role_name text;
  claims jsonb := jsonb_build_object('email', 'feedback@example.invalid');
begin
  claims := claims || jsonb_build_object('sub', reporter);
  foreach role_name in array array['teacher', 'manager', 'admin', 'student', 'practice', 'contributor', 'demo_teacher'] loop
    perform set_config('request.jwt.claims', (claims || jsonb_build_object('app_metadata', jsonb_build_object(
      'role', case when role_name = 'demo_teacher' then 'teacher' else role_name end,
      'is_demo', role_name = 'demo_teacher'
    )))::text, true);
    begin
      insert into public.bug_reports(title, description, category, page_path, reporter_id, created_by, reporter_role, submission_key)
      values ('Feedback test', 'A reproducible issue', 'bug', '/tutor/assignments', reporter, 'feedback@example.invalid',
        case when role_name = 'demo_teacher' then 'teacher' else role_name end,
        case when role_name = 'teacher' then submission else gen_random_uuid() end);
      if role_name not in ('teacher', 'manager', 'admin') then raise exception 'Unexpected insert by %', role_name; end if;
    exception when insufficient_privilege then
      if role_name in ('teacher', 'manager', 'admin') then raise; end if;
    end;

    if (select count(*) from public.bug_reports where submission_key = submission) <>
      (case when role_name = 'admin' then 1 else 0 end) then
      raise exception 'Unexpected visibility for %', role_name;
    end if;

    if role_name = 'teacher' then
      begin
        insert into public.bug_reports(title, description, category, page_path, reporter_id, created_by, reporter_role, submission_key)
        values ('Duplicate', 'Second delivery', 'bug', '/tutor/roster', reporter, 'feedback@example.invalid', 'teacher', submission);
        raise exception 'Retry created a second report';
      exception when unique_violation then null;
      end;
      begin
        insert into public.bug_reports(title, description, category, page_path, reporter_id, created_by, reporter_role, submission_key)
        values ('Wrong identity', 'Wrong identity', 'feature', '/tutor/roster', gen_random_uuid(), 'feedback@example.invalid', 'teacher', gen_random_uuid());
        raise exception 'Incorrect reporter accepted';
      exception when insufficient_privilege then null;
      end;
    end if;
  end loop;
end $$;
rollback;

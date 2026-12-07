-- Run on the development database after the corresponding migration.
-- All fixtures and their changes are rolled back.
begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  other_teacher uuid := gen_random_uuid();
  manager_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  first_student uuid := gen_random_uuid();
  second_student uuid := gen_random_uuid();
  group_id uuid := gen_random_uuid();
  draft_id uuid := gen_random_uuid();
  act_id uuid := gen_random_uuid();
  lesson_assignment_id uuid := gen_random_uuid();
  test_assignment_id uuid := gen_random_uuid();
  act_test_assignment_id uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  question_id uuid := gen_random_uuid();
  act_question_id uuid;
  lesson_id uuid;
  test_id uuid;
  deletion_result text;
begin
  if has_function_privilege('anon', 'public.delete_unstarted_assignment_recipient(uuid, uuid)', 'execute')
    or not has_function_privilege('authenticated', 'public.delete_unstarted_assignment_recipient(uuid, uuid)', 'execute') then
    raise exception 'Incorrect execute permissions';
  end if;

  select q.id into strict act_question_id from public.act_questions q limit 1;
  select l.id into strict lesson_id from public.lessons l limit 1;
  select t.id into strict test_id from public.practice_tests_v2 t limit 1;

  insert into auth.users (id, email, aud, role)
  select id, id || '@delete-assignment.test', 'authenticated', 'authenticated'
  from unnest(array[owner_id, other_teacher, manager_id, admin_id, first_student, second_student]) as ids(id);

  insert into public.profiles (id, email, role)
  select id, id || '@delete-assignment.test', role
  from (values (owner_id, 'teacher'), (other_teacher, 'teacher'), (manager_id, 'manager'),
               (admin_id, 'admin'), (first_student, 'student'), (second_student, 'student')) as users(id, role)
  on conflict (id) do update set role = excluded.role;

  insert into public.manager_teacher_assignments (manager_id, teacher_id) values (manager_id, owner_id);

  insert into public.study_plans (student_id, status)
  values (first_student, 'active'), (second_student, 'active');

  insert into public.assignments_v2
    (id, teacher_id, assignment_type, test_type, question_ids, lesson_id, practice_test_id, act_source_test)
  values
    (group_id, owner_id, 'questions', 'sat', array[question_id], null, null, null),
    (draft_id, owner_id, 'questions', 'sat', array[question_id], null, null, null),
    (act_id, owner_id, 'questions', 'act', array[act_question_id], null, null, null),
    (lesson_assignment_id, owner_id, 'lesson', 'sat', null, lesson_id, null, null),
    (test_assignment_id, owner_id, 'practice_test', 'sat', null, null, test_id, null),
    (act_test_assignment_id, owner_id, 'practice_test', 'act', null, null, null, 'Deletion Test Form');

  insert into public.assignment_students_v2 (assignment_id, student_id, test_type) values
    (group_id, first_student, 'sat'), (group_id, second_student, 'sat'),
    (draft_id, first_student, 'sat'), (act_id, first_student, 'act'),
    (lesson_assignment_id, first_student, 'sat'), (test_assignment_id, first_student, 'sat'),
    (act_test_assignment_id, first_student, 'act');

  insert into public.practice_sessions (id, user_id, question_ids, filter_criteria, draft_answers) values
    (session_id, first_student, to_jsonb(array[question_id]), jsonb_build_object('assignment_id', group_id), '{}'),
    (gen_random_uuid(), first_student, to_jsonb(array[question_id]), jsonb_build_object('assignment_id', draft_id),
      jsonb_build_object(question_id::text, jsonb_build_object('response_text', '5')));

  insert into public.attempts (user_id, question_id, is_correct, context_type, context_id)
  values (second_student, question_id, false, 'assignment', group_id);

  insert into public.act_attempts (user_id, question_id, is_correct)
  values (first_student, act_question_id, false);

  insert into public.lesson_progress (student_id, lesson_id, completed_blocks)
  values (first_student, lesson_id, array['completed-block']);

  insert into public.practice_test_attempts_v2 (user_id, practice_test_id, status)
  values (first_student, test_id, 'in_progress');

  insert into public.act_practice_test_attempts (user_id, source_test)
  values (first_student, 'Deletion Test Form');

  perform set_config('request.jwt.claims', jsonb_build_object('sub', first_student)::text, true);
  begin
    perform public.delete_unstarted_assignment_recipient(group_id, first_student);
    raise exception 'A student could delete their assignment';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_teacher)::text, true);
  if public.delete_unstarted_assignment_recipient(group_id, first_student) <> 'unavailable' then
    raise exception 'An unrelated teacher could delete an assignment';
  end if;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager_id)::text, true);
  deletion_result := public.delete_unstarted_assignment_recipient(group_id, first_student);
  if deletion_result <> 'student_removed' then
    raise exception 'Manager could not remove one recipient (result %)', deletion_result;
  end if;
  if exists (select 1 from public.assignment_students_v2 where assignment_id = group_id and student_id = first_student)
    or not exists (select 1 from public.assignments_v2 where id = group_id and deleted_at is null)
    or not exists (select 1 from public.assignment_students_v2 where assignment_id = group_id and student_id = second_student)
    or not exists (select 1 from public.practice_sessions where id = session_id and not filter_criteria ? 'assignment_id') then
    raise exception 'Group removal failed to preserve the other enrollment and blank session';
  end if;

  if exists (
    select 1 from public.plan_tasks t join public.study_plans p on p.id = t.plan_id
    where t.payload->>'assignment_id' = group_id::text and p.student_id = first_student
  ) or not exists (
    select 1 from public.plan_tasks t join public.study_plans p on p.id = t.plan_id
    where t.payload->>'assignment_id' = group_id::text and p.student_id = second_student
  ) then
    raise exception 'Assignment removal did not clean up only the selected student''s plan';
  end if;

  begin
    insert into public.practice_sessions (user_id, filter_criteria)
    values (first_student, jsonb_build_object('assignment_id', group_id));
    raise exception 'A removed enrollment could still launch an assigned session' using errcode = 'assert_failure';
  exception when raise_exception then null;
  end;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_id)::text, true);
  if public.delete_unstarted_assignment_recipient(group_id, second_student) <> 'started'
    or public.delete_unstarted_assignment_recipient(draft_id, first_student) <> 'started'
    or public.delete_unstarted_assignment_recipient(act_id, first_student) <> 'started'
    or public.delete_unstarted_assignment_recipient(lesson_assignment_id, first_student) <> 'started'
    or public.delete_unstarted_assignment_recipient(test_assignment_id, first_student) <> 'started'
    or public.delete_unstarted_assignment_recipient(act_test_assignment_id, first_student) <> 'started' then
    raise exception 'Could remove an enrollment with saved work';
  end if;

  perform set_config('request.jwt.claims', '{}', true);
  insert into public.assignments_v2 (id, teacher_id, assignment_type, question_ids)
  values (gen_random_uuid(), owner_id, 'questions', array[question_id]) returning id into group_id;
  insert into public.assignment_students_v2 (assignment_id, student_id) values (group_id, first_student);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin_id)::text, true);
  deletion_result := public.delete_unstarted_assignment_recipient(group_id, first_student);
  if deletion_result <> 'assignment_deleted'
    or not exists (select 1 from public.assignments_v2 where id = group_id and deleted_at is not null)
    or public.delete_unstarted_assignment_recipient(group_id, first_student) <> 'unavailable' then
    raise exception 'Last recipient deletion or retry failed';
  end if;
end;
$$;

rollback;

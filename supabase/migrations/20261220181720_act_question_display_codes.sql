-- One permanent display code per ACT bank row. UUIDs remain the join keys
-- and external_id retains its original import value. Apply in one transaction.
set local lock_timeout = '5s';
alter table public.act_questions add column if not exists display_code text;

-- Consume the same sequences as future inserts. Sorting before nextval gives
-- tied import timestamps a stable form/ordinal order. Replays never reset a
-- sequence or recycle a deleted question's number, even in an empty section.
do $backfill$
declare
  subject text;
  seq_name text;
  seq regclass;
begin
  foreach subject in array array['english','math','reading','science'] loop
    seq_name := 'act_questions_' || subject || '_code_seq';
    execute format('create sequence if not exists public.%I', seq_name);
    seq := ('public.' || seq_name)::regclass;
    execute format('revoke all on sequence %s from public, anon, authenticated, service_role', seq);
    execute format('grant usage on sequence %s to authenticated, service_role', seq);

    with numbered as materialized (
      select id, nextval(seq)::text as num
      from public.act_questions
      where section = subject and display_code is null
      order by created_at, source_test, source_ordinal, id
    )
    update public.act_questions q
    set display_code = 'ACT-' || upper(left(subject, 1)) || '-' ||
                       lpad(n.num, greatest(5, length(n.num)), '0')
    from numbered n where n.id = q.id;
  end loop;
end
$backfill$;

-- The placeholder default makes the column optional for generated insert
-- clients. The trigger always supplies the real code, even on explicit input.
alter table public.act_questions
  alter column display_code set default '',
  alter column display_code set not null;

create unique index if not exists act_questions_display_code_key
  on public.act_questions (display_code);

create or replace function public.assign_act_question_code()
returns trigger
language plpgsql security invoker set search_path = ''
as $function$
declare
  num text;
begin
  if tg_op = 'UPDATE' then
    if new.display_code is distinct from old.display_code or new.section is distinct from old.section then
      raise exception 'ACT question code and section cannot be reassigned' using errcode = '23514';
    end if;
    return new;
  end if;

  if new.section is null or new.section not in ('english','math','reading','science') then
    raise exception 'Invalid ACT section' using errcode = '23514';
  end if;
  num := nextval(('public.act_questions_' || new.section || '_code_seq')::regclass)::text;
  new.display_code := 'ACT-' || upper(left(new.section, 1)) || '-' ||
                      lpad(num, greatest(5, length(num)), '0');
  return new;
end
$function$;

revoke all on function public.assign_act_question_code() from public, anon, authenticated, service_role;
create or replace trigger assign_act_question_code
  before insert or update of display_code, section on public.act_questions
  for each row execute function public.assign_act_question_code();

comment on column public.act_questions.display_code is
  'Permanent ACT-E/M/R/S code with a per-section number of at least five digits. Use id for joins and external_id for legacy references.';

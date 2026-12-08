-- =========================================================
-- Sign in as ("act as") sessions
-- =========================================================
-- A tutor, manager, or admin can use the app as someone they
-- supervise: a tutor as one of their students, a manager as one of
-- their tutors or those tutors' students, an admin as anyone
-- (owner decision 2026-12-07; outside tutors included).
--
-- How it works (lib/act-as/, proxy.js):
--   1. The Start action checks can_act_as(), mints a real Supabase
--      session for the target with the service role, encrypts the
--      session's cookies, and hands them to act_as_begin(). The
--      browser only gets an opaque httpOnly cookie:
--      "<row id>.<secret>".
--   2. On every request the proxy calls act_as_resolve() as the staff
--      member. A hit returns the encrypted cookies, which the proxy
--      opens and passes to the app in a request header. The browser
--      keeps the staff member's own session the whole time and never
--      holds the target's tokens.
--   3. Exit calls act_as_end(). Sessions also end on their own after
--      two hours, when the staff member starts another one, or when
--      the relationship that allowed it goes away.
--
-- This table is the audit log: one row per session, kept after it
-- ends (the cookies are cleared, the who/whom/when stays).
--
-- Privilege boundary. Nothing is granted on the table except an
-- admin-only read of the audit columns. Every write goes through the
-- SECURITY DEFINER functions below, which are the only code that can
-- see secret_hash and session_cookies.
--
-- session_cookies is ciphertext. The app seals it (AES-256-GCM,
-- lib/act-as/core.ts) under a key derived from a server-only secret
-- and the secret in the staff member's cookie, of which this table
-- holds only a hash. So the staff member, who can call
-- act_as_resolve() directly, gets back something they cannot open;
-- and neither a copy of this table nor the server secret alone
-- yields a login.
-- =========================================================

create table public.act_as_sessions (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references auth.users(id) on delete cascade,
  target_id uuid not null references auth.users(id) on delete cascade,
  actor_role text not null,
  target_role text not null,
  secret_hash text not null,
  session_cookies jsonb,
  return_path text,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text,
  constraint act_as_sessions_not_self check (actor_id <> target_id),
  constraint act_as_sessions_end_reason_known check (
    end_reason is null
    or end_reason in ('exit', 'expired', 'revoked', 'replaced', 'session_lost', 'mismatch')
  ),
  constraint act_as_sessions_ended_holds_no_cookies check (
    ended_at is null or session_cookies is null
  )
);

comment on table public.act_as_sessions is
  'Sign in as: one row per session in which a staff member (actor) used the app as another user (target). Audit log; written only by the act_as_* functions. App code: lib/act-as/.';
comment on column public.act_as_sessions.secret_hash is
  'sha256 hex of the secret half of the browser''s sw-act-as cookie. The secret itself is never stored.';
comment on column public.act_as_sessions.session_cookies is
  'The target''s Supabase session cookies while the session is live, sealed by the app (a one-element array holding AES-256-GCM ciphertext; sealSession in lib/act-as/core.ts); null once it ends. Opening it takes the app server''s key and the secret in the actor''s cookie.';
comment on column public.act_as_sessions.return_path is
  'Page the actor started from; Exit sends them back there.';
comment on column public.act_as_sessions.end_reason is
  'exit (the actor left), expired (two-hour limit), revoked (can_act_as stopped being true), replaced (the actor started another session), session_lost (the target''s session stopped working), mismatch (the stored session was not the target''s).';

create index act_as_sessions_target_idx
  on public.act_as_sessions (target_id, started_at desc);
create index act_as_sessions_actor_live_idx
  on public.act_as_sessions (actor_id)
  where ended_at is null;

alter table public.act_as_sessions enable row level security;

-- No direct writes for anyone, and no read of the secret columns.
-- (No demo_readonly_* policies: with no INSERT/UPDATE/DELETE grant
-- there is nothing for them to restrict.)
revoke all on public.act_as_sessions from anon, authenticated;
grant select (
  id, actor_id, target_id, actor_role, target_role,
  started_at, expires_at, ended_at, end_reason
) on public.act_as_sessions to authenticated;

create policy act_as_sessions_admin_select on public.act_as_sessions
  for select to authenticated
  using (public.is_admin());

-- =========================================================
-- can_act_as(target) — who may sign in as whom
-- =========================================================
-- The single rule, used by the Start action, by act_as_begin and
-- act_as_resolve, and by the pages that decide whether to show the
-- button. Roles come from profiles (what the app's requireRole reads),
-- relationships from can_view_from (the same paths RLS uses).
--
--   admin   -> anyone but themselves
--   manager -> a tutor on their team, or a student they can see
--   teacher -> a student they can see (Studyworks or outside tutor)
--
-- The role ceilings matter: can_view_from alone would let a tutor
-- "see" a colleague who happens to sit on their roster as a trainee.
-- Demo accounts can never act as anyone.

create or replace function public.can_act_as(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    (select auth.uid()) is not null
    and p_target is not null
    and p_target <> (select auth.uid())
    and not public.is_demo()
    and exists (
      select 1
      from public.profiles actor
      join public.profiles target on target.id = p_target
      where actor.id = (select auth.uid())
        and (
          actor.role = 'admin'
          or (
            actor.role = 'manager'
            and target.role in ('teacher', 'student', 'practice')
            and public.can_view_from(actor.id, target.id)
          )
          or (
            actor.role = 'teacher'
            and target.role in ('student', 'practice')
            and public.can_view_from(actor.id, target.id)
          )
        )
    );
$$;

comment on function public.can_act_as(uuid) is
  'True when the calling user may sign in as p_target: admin -> anyone, manager -> their tutors and visible students, teacher -> visible students. See lib/act-as/.';

-- =========================================================
-- act_as_begin — record a new session
-- =========================================================
-- Called by the Start action as the staff member, after it has minted
-- the target's session. Re-checks can_act_as, ends any session the
-- actor already has open (one at a time), and stores the cookies.
-- The session lasts two hours.

create or replace function public.act_as_begin(
  p_target uuid,
  p_secret_hash text,
  p_session_cookies jsonb,
  p_return_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_role text;
  v_target_role text;
  v_id uuid;
begin
  if not public.can_act_as(p_target) then
    raise exception 'You cannot sign in as this user' using errcode = '42501';
  end if;
  if p_secret_hash is null or p_secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid secret hash' using errcode = '22023';
  end if;
  if p_session_cookies is null
     or jsonb_typeof(p_session_cookies) <> 'array'
     or jsonb_array_length(p_session_cookies) = 0
     or length(p_session_cookies::text) > 32768 then
    raise exception 'Invalid session cookies' using errcode = '22023';
  end if;

  select p.role into v_actor_role from public.profiles p where p.id = v_actor;
  select p.role into v_target_role from public.profiles p where p.id = p_target;

  update public.act_as_sessions s
     set ended_at = now(), end_reason = 'replaced', session_cookies = null
   where s.actor_id = v_actor
     and s.ended_at is null;

  insert into public.act_as_sessions (
    actor_id, target_id, actor_role, target_role,
    secret_hash, session_cookies, return_path, expires_at
  )
  values (
    v_actor, p_target, v_actor_role, v_target_role,
    p_secret_hash, p_session_cookies,
    -- A same-site path only: starts with one slash, never "//" or "/\".
    case
      when length(p_return_path) <= 512 and p_return_path ~ '^/([^/\\]|$)' then p_return_path
    end,
    now() + interval '2 hours'
  )
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.act_as_begin(uuid, text, jsonb, text) is
  'Start a sign-in-as session for the calling user against p_target. Returns the session id. Fails with 42501 unless can_act_as(p_target).';

-- =========================================================
-- act_as_resolve — the per-request check
-- =========================================================
-- Called by the proxy as the staff member on every request that
-- carries the sw-act-as cookie. Returns the target's (sealed) cookies
-- only to the session's own actor, only with the right secret, only
-- while the session is live and can_act_as still holds. An expired or
-- no-longer-allowed session is ended here.
-- Returns {target_id, session_cookies, expires_at}, or null.

create or replace function public.act_as_resolve(p_id uuid, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.act_as_sessions%rowtype;
begin
  select s.* into r
    from public.act_as_sessions s
   where s.id = p_id
     and s.actor_id = auth.uid()
     and s.ended_at is null
     and s.secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  if not found then
    return null;
  end if;

  if r.expires_at <= now() then
    update public.act_as_sessions s
       set ended_at = now(), end_reason = 'expired', session_cookies = null
     where s.id = r.id;
    return null;
  end if;

  if not public.can_act_as(r.target_id) then
    update public.act_as_sessions s
       set ended_at = now(), end_reason = 'revoked', session_cookies = null
     where s.id = r.id;
    return null;
  end if;

  return jsonb_build_object(
    'target_id', r.target_id,
    'session_cookies', r.session_cookies,
    'expires_at', r.expires_at
  );
end;
$$;

comment on function public.act_as_resolve(uuid, text) is
  'Per-request check for a sign-in-as session. Returns {target_id, session_cookies, expires_at} to the session''s actor, or null (and ends the session when it has expired or is no longer allowed).';

-- =========================================================
-- act_as_store — save the target's refreshed session cookies
-- =========================================================
-- The target's access token is refreshed server-side about once an
-- hour; the proxy writes the new cookies back here.

create or replace function public.act_as_store(
  p_id uuid,
  p_secret text,
  p_session_cookies jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_session_cookies is null
     or jsonb_typeof(p_session_cookies) <> 'array'
     or jsonb_array_length(p_session_cookies) = 0
     or length(p_session_cookies::text) > 32768 then
    raise exception 'Invalid session cookies' using errcode = '22023';
  end if;

  update public.act_as_sessions s
     set session_cookies = p_session_cookies
   where s.id = p_id
     and s.actor_id = auth.uid()
     and s.ended_at is null
     and s.expires_at > now()
     and s.secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  return found;
end;
$$;

comment on function public.act_as_store(uuid, text, jsonb) is
  'Replace the stored session cookies of the calling actor''s live sign-in-as session (after a token refresh).';

-- =========================================================
-- act_as_end — end a session
-- =========================================================
-- Callable with the secret by either side of the session: the proxy
-- runs as the actor, the Exit action runs inside the swapped request
-- (as the target). Returns the page to go back to ('' when none was
-- recorded), or null when no live session matched.

create or replace function public.act_as_end(
  p_id uuid,
  p_secret text,
  p_reason text default 'exit'
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_path text;
begin
  update public.act_as_sessions s
     set ended_at = now(),
         end_reason = case
           when p_reason in ('exit', 'session_lost', 'mismatch') then p_reason
           else 'exit'
         end,
         session_cookies = null
   where s.id = p_id
     and auth.uid() in (s.actor_id, s.target_id)
     and s.ended_at is null
     and s.secret_hash = encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex')
  returning coalesce(s.return_path, '') into v_path;

  return v_path;
end;
$$;

comment on function public.act_as_end(uuid, text, text) is
  'End a live sign-in-as session (either party, with the secret). Returns the return path, '''' if none, or null when nothing matched.';

revoke all on function public.can_act_as(uuid) from public, anon;
revoke all on function public.act_as_begin(uuid, text, jsonb, text) from public, anon;
revoke all on function public.act_as_resolve(uuid, text) from public, anon;
revoke all on function public.act_as_store(uuid, text, jsonb) from public, anon;
revoke all on function public.act_as_end(uuid, text, text) from public, anon;

grant execute on function public.can_act_as(uuid) to authenticated, service_role;
grant execute on function public.act_as_begin(uuid, text, jsonb, text) to authenticated, service_role;
grant execute on function public.act_as_resolve(uuid, text) to authenticated, service_role;
grant execute on function public.act_as_store(uuid, text, jsonb) to authenticated, service_role;
grant execute on function public.act_as_end(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 20261201100000_join_first.sql
--
-- PLAIN ENGLISH
-- Join first, verify later (Franky, Dec 1, 2026). A student types a school
-- email, picks a username and password, makes a profile and uses Vibe. The
-- emailed code comes later, from Settings, and only a code gives the check.
--
--   1. users.open_access: may use every feature without the check. Off for
--      every account that exists. Only the server sets it (POST
--      /api/auth/start), and no API role can write it.
--   2. typed_school_emails: the address typed at sign-up, a private note.
--      Not unique, never used to sign in, reset, find or block an account.
--      Service role only; deleted with the account.
--   3. can_publish_now() and can_view_org_channel(): the check OR
--      open_access, with nothing else changed. Each is read, checked against
--      its fingerprint and rewritten in place.
--
-- ORDER: this file first, then the app. The old app ignores all of it.
-- ROLLBACK: put `u.school_verified` back in both functions. Keep the column
-- and the table: accounts made with them need both.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

alter table public.users add column if not exists open_access boolean not null default false;
comment on column public.users.open_access is
  'May use Vibe without the school email check (20261201100000). Set by the server only. It is never proof of a school email.';

-- Search reads people as the signed-in viewer, so it needs this column, the
-- way it has school_verified. Read only.
grant select (open_access) on public.users to authenticated;

create table if not exists public.typed_school_emails (
  user_id  uuid primary key references public.users(id) on delete cascade,
  address  text not null check (address = lower(address) and length(address) <= 254),
  typed_at timestamptz not null default now()
);
alter table public.typed_school_emails enable row level security;
revoke all on public.typed_school_emails from public, anon, authenticated;
grant select, insert, update, delete on public.typed_school_emails to service_role;
comment on table public.typed_school_emails is
  'The school email typed at sign-up, not proven (20261201100000). Private: service role only. Never used to sign in, reset, find or block an account.';

do $$
declare
  pub constant regprocedure := 'public.can_publish_now()'::regprocedure;
  chan constant regprocedure := 'public.can_view_org_channel(uuid,uuid)'::regprocedure;
  def text;
begin
  def := pg_get_functiondef(pub);
  if position('u.open_access' in def) = 0 then
    if md5(def) is distinct from 'ba3e2bd3c0f1f8d45bfabc8a55aed18f' then
      raise exception 'join-first: can_publish_now drifted (md5 %)', md5(def);
    end if;
    execute replace(def, 'and u.school_verified)', 'and (u.school_verified or u.open_access))');
  end if;

  def := pg_get_functiondef(chan);
  if position('u.open_access' in def) = 0 then
    if md5(def) is distinct from '09cdfa379e3d374c9f0cd2924cf56357' then
      raise exception 'join-first: can_view_org_channel drifted (md5 %)', md5(def);
    end if;
    execute replace(def, 'AND u.school_verified', 'AND (u.school_verified OR u.open_access)');
  end if;

  if position('u.open_access' in pg_get_functiondef(pub)) = 0
     or position('u.open_access' in pg_get_functiondef(chan)) = 0 then
    raise exception 'join-first: a function was not updated';
  end if;
  if has_column_privilege('authenticated', 'public.users', 'open_access', 'update')
     or has_column_privilege('anon', 'public.users', 'open_access', 'update')
     or has_column_privilege('authenticated', 'public.users', 'open_access', 'insert') then
    raise exception 'join-first: an API role can write users.open_access';
  end if;
  if has_table_privilege('authenticated', 'public.typed_school_emails', 'select')
     or has_table_privilege('anon', 'public.typed_school_emails', 'select') then
    raise exception 'join-first: an API role can read typed_school_emails';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

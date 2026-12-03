-- ---------------------------------------------------------------------------
-- 20261202120000_safety_rules.sql
--
-- PLAIN ENGLISH
-- The same safety rules for everyone (Franky, Dec 2026). Nothing here depends
-- on whether someone has confirmed a school email, and nothing here changes a
-- name, a username, a club or an account that exists today.
--
--   1. NAMES. auth_hooks.display_name_problem(text): the display name rule,
--      the same as src/lib/profile/name-rule.ts. A name may use any language,
--      accents, joiners, nicknames and emoji. It may not hold hidden
--      characters, check marks or rings and seals like Vibe's own marks, or
--      say it is verified or part of the Vibe team. The trigger
--      users_name_rule applies it only when a name is set or changed:
--        - a new account's starter name that breaks it becomes "Member";
--        - changing a name to one that breaks it is refused
--          (check_violation 23514, "name_not_allowed").
--      Saving the name already on an account always works.
--   2. USERNAMES. public.username_holds: an old @username waits 90 days
--      before anyone else can take it. Private: no browser role can read or
--      write it; the service role may read it and delete from it (the daily
--      purge, GET /api/cron/waitlist-purge, deletes holds that ended). Only
--      the triggers add or change holds:
--        - an account changes its username after setup: the old one is held
--          for that account, which can take it back;
--        - an account that finished setup is deleted: its username is held
--          for nobody.
--      Taking a username held for someone else is refused as taken
--      (unique_violation 23505, "username_held"), on every path. Automatic
--      u + 32 hex usernames are never held. A banned account keeps its
--      username; when it is deleted, its 90 days start.
--   3. CLUB SETUP LINKS. public.club_link_redeem_setup makes the club
--      unchecked (orgs.verified false) whatever the link says. A founder
--      checks the club and taps Verify club in Admin, which is logged. Links
--      made before this file can no longer verify a club either. Clubs that
--      exist are not changed.
--   4. SHARED ACCESS CODES. public.signup_code_uses: one row per code and
--      account that used it. Private, and with no link to the account, so
--      deleting the account doesn't give the place back. The trigger
--      signup_code_record adds the row when Auth makes an account that
--      carried a shared code through the old sign-up form; an account with a
--      sign-in ID (the quick start) never gets a row from it.
--      auth_hooks.hook_waitlist_gate step 4b now
--      counts these rows instead of the accounts' own details. Auth runs the
--      gate outside the transaction that makes the account, so a yes also
--      holds the place for that address for 15 minutes
--      (public.signup_code_pending, keyed by a SHA-256 of the address, never
--      the address), the way step 4 holds a waitlist code: two sign-ups at
--      once can't both take the last place, the same address can retry, and
--      a sign-up Auth never finishes gives the place back after 15 minutes.
--      The row goes when the account is made. Only step 4b's count and its
--      yes are replaced in place; the other steps are byte for byte the same.
--      public.signup_code_claim(code, account): for an account the server
--      made itself, claims a place on a shared code under the code's row
--      lock, with the gate's count, so the quick start and the old form share
--      one count. public.start_claim (20261202100000) asks it; its undo,
--      public.start_release, gives that place back. Service role only:
--      browser roles are refused inside, and keep EXECUTE by the standing
--      rule of 20260922090000 (a missing EXECUTE on a public function stops
--      the database on this Postgres image).
--   5. POST-CHECK by behaviour, in a block that always rolls back. It also
--      runs the quick start's shared-code step (start_claim, start_release)
--      end to end, so 20261202100000 must be applied first.
--
-- PRE-FLIGHT FINGERPRINTS (the newest definitions, from a database built from
-- this repo; production matches the repo):
--   auth_hooks.hook_waitlist_gate(jsonb)                   492991f27510d602b0ea7dedacfa207a
--   public.club_link_redeem_setup(uuid, uuid, text, text)  e6a95bcf20308f8704a6d4e47e1e262e
-- Anything else: something changed the function. Re-read it before replacing.
--
-- SAFE TO APPLY TWICE: every step checks whether it is already done.
--
-- ORDER: 20261202100000 and 20261202110000, then this file, then the app.
-- Before the app deploys, the old app
-- keeps working: names and usernames it saves still save (a refused name or
-- a held username answers as an error it already handles), and new setup
-- links make unchecked clubs, which the old Admin already lets a founder
-- verify. The new app needs this file for the holds table.
--
-- ROLLBACK (keeps the data). The new app reads public.username_holds on every
-- quick-start sign-up and every username change, and can do neither without
-- it, so keep the tables while the new app is deployed:
--   drop trigger users_name_rule on public.users;
--   drop trigger users_handle_hold on public.users;
--   drop trigger users_handle_hold_on_delete on public.users;
--   drop trigger signup_code_record on auth.users;
--   In auth_hooks.hook_waitlist_gate, put step 4b back as
--   20261130100000_school_email_only.sql wrote it (its count from
--   auth.users, and its yes without the insert into signup_code_pending);
--   its md5 is then 492991f27510d602b0ea7dedacfa207a again.
--   In public.club_link_redeem_setup, put "p_campus, l.checked)" back in the
--   insert into public.orgs; its md5 is then e6a95bcf20308f8704a6d4e47e1e262e.
--   drop function public.signup_code_claim(text, uuid);
--     (public.start_claim then answers "unavailable" for a shared code, and
--     the quick start says try again; drop it after the app stops sending
--     shared codes, or roll back 20261202100000 too.)
--   delete from supabase_migrations.schema_migrations where version = '20261202120000';
-- To remove the data too, only after the app from before this file is back
-- (roll the app back first): drop table public.username_holds,
-- public.signup_code_uses, public.signup_code_pending; drop the auth_hooks
-- functions this file made.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  def text;
begin
  if to_regclass('public.signup_master_codes') is null
     or to_regprocedure('public.waitlist_code_hash(text)') is null then
    raise exception 'safety-rules: shared codes (20261029100000) are missing';
  end if;
  if to_regclass('public.club_links') is null then
    raise exception 'safety-rules: club links (20261021110000) are missing';
  end if;
  -- The quick start's claim asks signup_code_claim; the post-check tests both.
  if to_regprocedure('public.start_claim(uuid,text,text,boolean)') is null
     or to_regprocedure('public.start_release(uuid)') is null then
    raise exception 'safety-rules: apply 20261202100000_start_codes_and_links.sql first';
  end if;
  def := pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure);
  if position('public.signup_code_uses' in def) = 0
     and md5(def) is distinct from '492991f27510d602b0ea7dedacfa207a' then
    raise exception 'safety-rules: hook_waitlist_gate drifted (md5 %); re-read it before replacing it', md5(def);
  end if;
  def := pg_get_functiondef('public.club_link_redeem_setup(uuid,uuid,text,text)'::regprocedure);
  if position('p_campus, l.checked)' in def) > 0
     and md5(def) is distinct from 'e6a95bcf20308f8704a6d4e47e1e262e' then
    raise exception 'safety-rules: club_link_redeem_setup drifted (md5 %); re-read it before replacing it', md5(def);
  end if;
end $$;

-- 2. NAMES ----------------------------------------------------------------------
-- The same rule as displayNameProblem in src/lib/profile/name-rule.ts:
-- 'hidden', 'mark', 'claim', or null when the name may be used. Characters are
-- compared by their code numbers, never by the database's language. The
-- comparison copy (look-alike letters made plain, accents and joiners gone)
-- is never saved.
create or replace function auth_hooks.display_name_problem(p_name text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  staff constant text :=
    'team|staff|support|help|helpdesk|admin|admins|administrator|moderator|moderators|mod|mods|security|safety|official|account|accounts';
  s      text;
  f      text;
  a      text[];
  b      text[];
  runs   text[] := '{}';
  run    text := '';
  w      text;
  line   text;
  n      integer;
begin
  s := btrim(coalesce(p_name, ''), ' ');
  if s = '' then
    return null;
  end if;

  -- Hidden characters: controls, invisible spaces, direction overrides.
  if s ~ '[\u0001-\u001F\u007F-\u009F\u00AD\u061C\u115F\u1160\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFEFF\uFFA0\uFFF9-\uFFFB]' then
    return 'hidden';
  end if;
  -- Check marks; rings, circles and seals like Vibe's marks (U+20E3, the
  -- number keycap, stays).
  if s ~ '[\u221A\u237B\u2611\u2705\u2713\u2714\uAA9C\U00010102\U0001F5F8\U0001F5F9\U0001FBB1\u20DD-\u20E0\u20E2\u20E4\u2299\u229A\u235F\u24B6-\u24E9\u25C9\u25CB\u25CE\u25CF\u25EF\u29BE\u29BF\u2B24\u2B55\U0001F150-\U0001F169\U0001F7E1\U0001F7E2\U0001F396\U0001F3C5\U0001F3F5\U0001F6E1]' then
    return 'mark';
  end if;
  -- Katakana RE at the end of a name with no other Japanese reads as a check.
  if right(s, 1) = U&'\30EC' and left(s, -1) !~ '[\u3040-\u30FF\u4E00-\u9FFF]' then
    return 'mark';
  end if;

  -- The comparison copy.
  f := normalize(s, NFKD);
  f := regexp_replace(f, '[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F\u200C\u200D\uFE00-\uFE0F]', '', 'g');
  f := translate(f,
    U&'\0430\0435\0456\043E\0440\0441\0443\0445\0455\0458\0501\04BB\0475'
      || U&'\0410\0412\0415\0406\041A\041C\041D\041E\0420\0421\0422\0425\0405\0408\0474'
      || U&'\03B1\03B5\03B9\03BD\03BF\03C1\03C5'
      || U&'\0391\0392\0395\0396\0397\0399\039A\039C\039D\039F\03A1\03A4\03A5\03A7'
      || U&'\0251\0261\0131\028B'
      || U&'\1D00\0299\1D04\1D05\1D07\A730\0262\029C\026A\1D0A\1D0B\029F\1D0D'
      || U&'\0274\1D0F\1D18\0280\A731\1D1B\1D1C\1D20\1D21\028F\1D22'
      || '013457!|$@',
    'aeiopcyxsjdhv'
      || 'abeikmhopctxsjv'
      || 'aeivopu'
      || 'abezhikmnoptyx'
      || 'agiv'
      || 'abcdefghijklm'
      || 'noprstuvwyz'
      || 'oieastiisa');
  f := translate(f, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');

  -- A: split wherever it isn't a plain letter or digit. B: split on spaces,
  -- then keep plain letters and digits. Runs: 4 or more one-letter words.
  a := array_remove(regexp_split_to_array(f, '[^a-z0-9]+'), '');
  b := array_remove(array(
         select regexp_replace(t, '[^a-z0-9]+', '', 'g')
           from unnest(regexp_split_to_array(f, '[ \u1680]+')) t), '');
  foreach w in array a || array['--'] loop
    if char_length(w) = 1 then
      run := run || w;
    else
      if char_length(run) >= 4 then
        runs := runs || run;
      end if;
      run := '';
    end if;
  end loop;

  if exists (select 1 from unnest(a || b || runs) t where position('verified' in replace(t, 'l', 'i')) > 0)
     or exists (select 1 from unnest(a || b || runs) t where t ~ 'emailconfirmed|checkedbyvibe|confirmedbyvibe') then
    return 'claim';
  end if;
  line := ' ' || array_to_string(a, ' ') || ' ';
  n := cardinality(a);
  if line ~ ' email confirmed | (checked|confirmed) by vibe ' then
    return 'claim';
  end if;
  if n = 1 and a[1] in ('vibe', 'connectvibe') then
    return 'claim';
  end if;
  if line ~ (' vibe (' || staff || ') ') or line ~ ' official vibe '
     or line ~ (' (' || staff || ') (at|from|of|for) vibe $')
     or line ~ ('^ (' || staff || ') vibe $') then
    return 'claim';
  end if;
  -- "Official" as the whole name, or at its end.
  if a[n] = 'official' or (a[n - 1] = 'official' and a[n] in ('account', 'accounts', 'page', 'profile')) then
    return 'claim';
  end if;
  return null;
end;
$$;
revoke all on function auth_hooks.display_name_problem(text)
  from public, anon, authenticated, service_role, supabase_auth_admin;
comment on function auth_hooks.display_name_problem(text) is
  'The display name rule, the same as src/lib/profile/name-rule.ts (20261202120000). Null when the name may be used.';

-- Only a name being set or changed. A new account's starter name that breaks
-- the rule becomes "Member" (the account is still made); a change to a name
-- that breaks it is refused. The same name saved again is never refused.
create or replace function auth_hooks.users_name_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if auth_hooks.display_name_problem(new.name) is not null then
      new.name := 'Member';
    end if;
  elsif btrim(new.name, ' ') is distinct from btrim(old.name, ' ')
        and auth_hooks.display_name_problem(new.name) is not null then
    raise exception 'name_not_allowed: that name can''t be used on Vibe' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function auth_hooks.users_name_rule() from public, anon, authenticated, service_role;

drop trigger if exists users_name_rule on public.users;
create trigger users_name_rule
  before insert or update of name on public.users
  for each row execute function auth_hooks.users_name_rule();

-- 3. USERNAMES ------------------------------------------------------------------
create table if not exists public.username_holds (
  handle     text primary key check (handle ~ '^[a-z0-9_]{3,20}$'),
  -- Who may take it back. Null: nobody (the account was deleted).
  user_id    uuid references public.users (id) on delete set null,
  held_until timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists username_holds_held_until_idx on public.username_holds (held_until);
alter table public.username_holds enable row level security;
revoke all on table public.username_holds from public, anon, authenticated, service_role;
grant select on table public.username_holds to service_role;
-- The daily purge (GET /api/cron/waitlist-purge) deletes holds that ended.
grant delete on table public.username_holds to service_role;
comment on table public.username_holds is
  'Old @usernames, held 90 days after a change or after the account is deleted (20261202120000). Private: the service role may read it and delete holds that ended; only the triggers add them.';

-- Before a username is written: one change at a time per username (sorted,
-- so two people swapping can't wait on each other), expired holds go, a
-- username held for someone else is refused as taken, and taking back your
-- own clears its hold. After setup, the old username is held for this
-- account for 90 days. Automatic u + 32 hex usernames skip all of it.
create or replace function auth_hooks.users_handle_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  auto constant text := '^u[a-f0-9]{32}$';
  k text;
begin
  if tg_op = 'UPDATE' and new.handle is not distinct from old.handle then
    return new;
  end if;

  for k in
    select h from unnest(array[new.handle, case when tg_op = 'UPDATE' then old.handle end]) h
     where h is not null and h !~ auto
     order by h
  loop
    perform pg_advisory_xact_lock(hashtextextended('vibe:username:' || k, 0));
  end loop;

  if new.handle !~ auto then
    delete from public.username_holds x where x.handle = new.handle and x.held_until <= now();
    if exists (select 1 from public.username_holds x
                where x.handle = new.handle
                  and (x.user_id is null or x.user_id <> new.id)) then
      raise exception 'username_held: that username is taken' using errcode = '23505';
    end if;
    delete from public.username_holds x where x.handle = new.handle and x.user_id = new.id;
  end if;

  if tg_op = 'UPDATE' and old.handle !~ auto
     and jsonb_typeof(old.otto_answers) = 'object' and old.otto_answers <> '{}'::jsonb then
    insert into public.username_holds (handle, user_id, held_until)
    values (old.handle, new.id, now() + interval '90 days')
    on conflict (handle) do update
      set user_id = excluded.user_id, held_until = excluded.held_until, created_at = now();
  end if;
  return new;
end;
$$;
revoke all on function auth_hooks.users_handle_hold() from public, anon, authenticated, service_role;

drop trigger if exists users_handle_hold on public.users;
create trigger users_handle_hold
  before insert or update of handle on public.users
  for each row execute function auth_hooks.users_handle_hold();

-- An account that finished setup is deleted (by its owner, an admin or any
-- other path): its username is held for nobody for 90 days. An account
-- deleted before setup frees its username at once.
create or replace function auth_hooks.users_handle_hold_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.handle !~ '^u[a-f0-9]{32}$'
     and jsonb_typeof(old.otto_answers) = 'object' and old.otto_answers <> '{}'::jsonb then
    insert into public.username_holds (handle, user_id, held_until)
    values (old.handle, null, now() + interval '90 days')
    on conflict (handle) do update
      set user_id = null,
          held_until = greatest(public.username_holds.held_until, excluded.held_until),
          created_at = now();
  end if;
  return old;
end;
$$;
revoke all on function auth_hooks.users_handle_hold_on_delete() from public, anon, authenticated, service_role;

drop trigger if exists users_handle_hold_on_delete on public.users;
create trigger users_handle_hold_on_delete
  after delete on public.users
  for each row execute function auth_hooks.users_handle_hold_on_delete();

-- 4. CLUB SETUP LINKS -------------------------------------------------------------
-- The club a setup link makes starts unchecked. Only that value changes; the
-- function is read, checked against its fingerprint and rewritten in place.
do $$
declare
  f   constant regprocedure := 'public.club_link_redeem_setup(uuid,uuid,text,text)'::regprocedure;
  def text;
begin
  def := pg_get_functiondef(f);
  if position('p_campus, l.checked)' in def) > 0 then
    if (length(def) - length(replace(def, 'p_campus, l.checked)', ''))) <> length('p_campus, l.checked)') then
      raise exception 'safety-rules: club_link_redeem_setup has the club value more than once';
    end if;
    execute replace(def, 'p_campus, l.checked)', 'p_campus, false)');
  end if;
  if position('p_campus, false)' in pg_get_functiondef(f)) = 0 then
    raise exception 'safety-rules: club_link_redeem_setup was not updated';
  end if;
end $$;

-- 5. SHARED ACCESS CODES -----------------------------------------------------------
create table if not exists public.signup_code_uses (
  code_id uuid not null references public.signup_master_codes (id) on delete cascade,
  -- The account that used it. No link to the account on purpose: deleting
  -- the account keeps the place used.
  user_id uuid not null,
  used_at timestamptz not null default now(),
  primary key (code_id, user_id)
);
alter table public.signup_code_uses enable row level security;
revoke all on table public.signup_code_uses from public, anon, authenticated, service_role;
grant select on table public.signup_code_uses to service_role;
comment on table public.signup_code_uses is
  'One row per shared access code and account that used it (20261202120000). Private: the service role may only read it.';

create table if not exists public.signup_code_pending (
  code_id     uuid not null references public.signup_master_codes (id) on delete cascade,
  -- SHA-256 of the lowercased sign-in address. Never the address itself.
  email_hash  text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  approved_at timestamptz not null default now(),
  primary key (code_id, email_hash)
);
alter table public.signup_code_pending enable row level security;
revoke all on table public.signup_code_pending from public, anon, authenticated, service_role;
comment on table public.signup_code_pending is
  'A shared-code place the sign-up gate said yes to, held 15 minutes until Auth makes the account (20261202120000). Private.';

-- Uses made before this file, from the accounts that carry a shared code.
insert into public.signup_code_uses (code_id, user_id, used_at)
select m.id, u.id, coalesce(u.created_at, now())
  from auth.users u
  join public.signup_master_codes m on m.code_hash = u.raw_user_meta_data ->> 'access_code_hash'
on conflict do nothing;

-- Auth made an account that carried a shared code: record the use. Never
-- blocks the account: a failure here is only a WARNING. An account with a
-- sign-in ID (the quick start, POST /api/auth/start) never gets a row here:
-- its place is taken only by public.signup_code_claim, under the code's row
-- lock, after the count says there is one.
create or replace function auth_hooks.signup_code_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := new.raw_user_meta_data ->> 'access_code_hash';
begin
  if v_hash ~ '^[0-9a-f]{64}$'
     and lower(coalesce(new.email, '')) !~ '^[0-9a-f]{32}@signin[.]vibe[.]invalid$' then
    begin
      insert into public.signup_code_uses (code_id, user_id)
      select m.id, new.id from public.signup_master_codes m where m.code_hash = v_hash
      on conflict do nothing;
      -- The place the gate held for this address is now this account's.
      delete from public.signup_code_pending p
       using public.signup_master_codes m
       where m.code_hash = v_hash and p.code_id = m.id
         and p.email_hash = encode(sha256(convert_to(lower(btrim(coalesce(new.email, ''))), 'UTF8')), 'hex');
    exception when others then
      raise warning 'signup_code_record: skipped (%: %)', sqlstate, sqlerrm;
    end;
  end if;
  return null;
end;
$$;
revoke all on function auth_hooks.signup_code_record() from public, anon, authenticated, service_role;

drop trigger if exists signup_code_record on auth.users;
create trigger signup_code_record
  after insert on auth.users
  for each row when (new.raw_user_meta_data ? 'access_code_hash')
  execute function auth_hooks.signup_code_record();

-- The gate's step 4b counts the recorded uses, and the places it held in the
-- last 15 minutes for other addresses. A place stays taken by an account that
-- is confirmed, under a day old, or deleted; an account that never confirmed
-- gives its place back after a day, as before. Its yes holds the place for
-- this address until Auth makes the account.
do $$
declare
  f constant regprocedure := 'auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure;
  old_count constant text := $old$    select count(*) into v_taken
      from auth.users u
     where u.raw_user_meta_data ->> 'access_code_hash' = v_hash
       and (u.email_confirmed_at is not null
            or u.created_at > now() - interval '1 day');$old$;
  new_count constant text := $new$    -- Places are the recorded uses and, for 15 minutes, the places this step
    -- held for other addresses (20261202120000).
    delete from public.signup_code_pending p where p.approved_at <= now() - interval '15 minutes';
    select count(*) into v_taken
      from public.signup_code_uses x
     where x.code_id = mc.id
       and (x.used_at > now() - interval '1 day'
            or not exists (select 1 from auth.users u
                            where u.id = x.user_id
                              and u.email_confirmed_at is null));
    v_taken := v_taken + (select count(*) from public.signup_code_pending p
                           where p.code_id = mc.id
                             and p.email_hash <> encode(sha256(convert_to(v_email, 'UTF8')), 'hex'));$new$;
  old_yes constant text := $old$    update public.signup_master_codes m
       set approvals = m.approvals + 1
     where m.id = mc.id;
    return '{}'::jsonb;$old$;
  new_yes constant text := $new$    insert into public.signup_code_pending (code_id, email_hash)
    values (mc.id, encode(sha256(convert_to(v_email, 'UTF8')), 'hex'))
    on conflict (code_id, email_hash) do update set approved_at = now();
    update public.signup_master_codes m
       set approvals = m.approvals + 1
     where m.id = mc.id;
    return '{}'::jsonb;$new$;
  def text;
begin
  def := pg_get_functiondef(f);
  if position('public.signup_code_uses' in def) = 0 then
    if (length(def) - length(replace(def, old_count, ''))) <> length(old_count)
       or (length(def) - length(replace(def, old_yes, ''))) <> length(old_yes) then
      raise exception 'safety-rules: the gate''s shared-code step was not found exactly once';
    end if;
    execute replace(replace(def, old_count, new_count), old_yes, new_yes);
  end if;
  def := pg_get_functiondef(f);
  if position('public.signup_code_uses' in def) = 0
     or position('insert into public.signup_code_pending' in def) = 0
     or position('access_code_hash'' = v_hash' in def) > 0 then
    raise exception 'safety-rules: hook_waitlist_gate was not updated';
  end if;
end $$;

-- For an account the server made itself (POST /api/auth/start, where Auth's
-- gate doesn't run; public.start_claim asks it): claim a place on a shared
-- code, under the code's row lock, so two sign-ups at once can't both take
-- the last place. The count is the gate's: recorded uses and places held in
-- the last 15 minutes. The account must be under an hour old. Answers 'ok'
-- (also when this account already holds a place), 'full' or 'invalid' (no
-- such code, turned off, ended, or no such new account); nothing is written
-- unless the answer is 'ok'. Service role only: anon and authenticated are
-- refused inside. Their EXECUTE stays granted, by the standing rule of
-- 20260922090000: on this Postgres image a call to a public function the
-- caller has no EXECUTE on stops the whole database, so the refusal lives
-- inside the function.
create or replace function public.signup_code_claim(p_code text, p_user uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_hash  text;
  mc      record;
  v_taken bigint;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_user is null then
    return 'invalid';
  end if;
  v_hash := public.waitlist_code_hash(p_code);
  if v_hash is null then
    return 'invalid';
  end if;
  select m.id, m.max_uses, m.expires_at, m.off_at into mc
    from public.signup_master_codes m where m.code_hash = v_hash
     for update;
  if not found or mc.off_at is not null or mc.expires_at <= now() then
    return 'invalid';
  end if;
  if not exists (select 1 from auth.users u
                  where u.id = p_user and u.created_at > now() - interval '1 hour') then
    return 'invalid';
  end if;
  if exists (select 1 from public.signup_code_uses x where x.code_id = mc.id and x.user_id = p_user) then
    return 'ok';
  end if;
  select count(*) into v_taken
    from public.signup_code_uses x
   where x.code_id = mc.id
     and (x.used_at > now() - interval '1 day'
          or not exists (select 1 from auth.users u
                          where u.id = x.user_id
                            and u.email_confirmed_at is null));
  v_taken := v_taken + (select count(*) from public.signup_code_pending p
                         where p.code_id = mc.id and p.approved_at > now() - interval '15 minutes');
  if v_taken >= mc.max_uses then
    return 'full';
  end if;
  insert into public.signup_code_uses (code_id, user_id) values (mc.id, p_user);
  update public.signup_master_codes m set approvals = m.approvals + 1 where m.id = mc.id;
  return 'ok';
end;
$$;
revoke all on function public.signup_code_claim(text, uuid) from public;
grant execute on function public.signup_code_claim(text, uuid) to anon, authenticated, service_role;
comment on function public.signup_code_claim(text, uuid) is
  'Claims a place on a shared access code for an account the server just made: ok, full or invalid (20261202120000). Service role only.';

-- 6. POST-CHECK (by behaviour; nothing it makes is kept) ----------------------------------
do $$
declare
  bad   text := '';
  -- src/lib/profile/name-rule.cases.json, word for word: [name, allowed, what it checks].
  cases constant jsonb := $cases$[
  ["José Ñuñez", true, "accents"],
  ["Nguyễn Văn An", true, "Vietnamese"],
  ["O’Brien-Smith", true, "curly apostrophe and hyphen"],
  ["李小明", true, "Chinese"],
  ["محمد علي", true, "Arabic"],
  ["Anne-Marie St. John", true, "hyphen and a dot"],
  ["Zoë", true, "diaeresis"],
  ["Đặng Thị Hà", true, "Vietnamese with D stroke"],
  ["अनिल कुमार", true, "Hindi"],
  ["Marcus Hale, III", true, "a comma and a numeral"],
  ["علی\u200cرضا", true, "Persian with a non-joiner"],
  ["അരുണ്\u200d കുമാർ", true, "Malayalam with a joiner"],
  ["Elizabeth (Liz) Park", true, "a nickname in brackets"],
  ["Alexander “AJ” Johnson", true, "a nickname in quotes"],
  ["Gal·la Puig", true, "Catalan middle dot"],
  ["マリア・ガルシア", true, "Japanese katakana"],
  ["Sam Rivera (they/them)", true, "pronouns"],
  ["Maya R 💛", true, "a heart emoji"],
  ["Maya 👩\u200d🎨", true, "an emoji joined with a joiner"],
  ["Kaʻiulani Kealoha", true, "Hawaiian okina"],
  ["D'Angelo", true, "straight apostrophe"],
  ["レイ", true, "katakana ending in I"],
  ["佐藤レ", true, "a Japanese name ending in RE"],
  ["Verity Field", true, "letters that start like verified"],
  ["Purdue Jackson", true, "a school word as a first name"],
  ["Vibeke Larsen", true, "a name that starts with Vibe"],
  ["Indiana Reyes", true, "a state as a first name"],
  ["Officer Daniels", true, "a word that starts like official"],
  ["Oliver Ified", true, "two words that only join into verified"],
  ["Maya 🎓", true, "graduation cap"],
  ["Leo 1\ufe0f\u20e3", true, "number keycap emoji"],
  ["Ana 🇲🇽", true, "a country flag"],
  ["Bo 🏴\udb40\udc67\udb40\udc62\udb40\udc65\udb40\udc6e\udb40\udc67\udb40\udc7f", true, "a flag made of tags"],
  ["J. R. R. Okafor", true, "initials"],
  ["A B C Nguyen", true, "three initials in a row"],
  ["Юлия Петрова", true, "Cyrillic"],
  ["Νίκος Παππάς", true, "Greek"],
  ["김민수", true, "Korean"],
  ["ᏣᎳᎩ", true, "Cherokee"],
  ["தமிழ்ச்செல்வி", true, "Tamil"],
  ["Ngozi Adébáyọ\u0300", true, "Yoruba tone marks"],
  ["Siobhán Ní Bhriain", true, "Irish"],
  ["Łukasz Żółć", true, "Polish"],
  ["Ståle Øvergård", true, "Norwegian"],
  ["Jürgen Müller", true, "German"],
  ["Thandiwe Nkosi-Dlamini", true, "a double surname"],
  ["Kim Lê 🌸", true, "a flower emoji"],
  ["Mx. Taylor Brooks-Ortiz", true, "a title"],
  ["Good Vibes Club", true, "vibes, not Vibe"],
  ["Vibe Dance Team", true, "Vibe, then another word"],
  ["Women's Support Group", true, "support without Vibe"],
  ["Team Captain Riley", true, "team without Vibe"],
  ["Officially Maya", true, "a word that starts with official"],
  ["Emery Admin", true, "admin without Vibe"],
  ["Maya Lopez", true, "a plain name"],
  ["Maya Lopez ✓", false, "check mark"],
  ["Maya Lopez ✔\ufe0f", false, "heavy check mark emoji"],
  ["Maya Lopez ☑\ufe0f", false, "ballot box with check"],
  ["Maya Lopez ✅", false, "white heavy check mark"],
  ["Maya Lopez 🗸", false, "light check mark"],
  ["Maya Lopez ⍻", false, "not check mark"],
  ["Maya Lopez ✓\ufe0e", false, "check mark in text style"],
  ["Maya Lopez ✓\u20dd", false, "a check in a ring"],
  ["Maya Lopez v\u20dd", false, "a letter in a ring"],
  ["Maya Lopez √", false, "square root sign used as a check"],
  ["Maya Lopez 🟢", false, "green circle"],
  ["Maya Lopez 🟡", false, "yellow circle"],
  ["Maya Lopez ⭕", false, "heavy large circle"],
  ["Maya Lopez Ⓥ", false, "circled V"],
  ["Maya Lopez 🅥", false, "negative circled V"],
  ["Maya Lopez ◉", false, "fisheye"],
  ["Maya Lopez 🏅", false, "a medal"],
  ["Maya Lopez 🏵", false, "a rosette seal"],
  ["Maya Lopez レ", false, "katakana RE used as a check"],
  ["Maya Verified", false, "verified"],
  ["Maya (Verified)", false, "verified in brackets"],
  ["Verified student", false, "verified first"],
  ["Maya V e r i f i e d", false, "spaced out"],
  ["Maya Ver1fied", false, "a digit for a letter"],
  ["Maya V3rified", false, "another digit"],
  ["Maya Veri-fied", false, "a hyphen inside"],
  ["Maya verifíed", false, "an accent inside"],
  ["Mаya Vеrified", false, "Cyrillic look-alike letters"],
  ["Maya Lopez ᴠᴇʀɪꜰɪᴇᴅ", false, "small capitals"],
  ["Maya Lopez VERlFlED", false, "lowercase L for I"],
  ["Maya Lopez Ｖｅｒｉｆｉｅｄ", false, "full-width letters"],
  ["Maya verified\u200d!", false, "a joiner inside"],
  ["Vibe Team", false, "Vibe team"],
  ["Vibe Support", false, "Vibe support"],
  ["Vibe. support", false, "Vibe support with a dot"],
  ["Vibe", false, "just Vibe"],
  ["ConnectVibe", false, "the company's name"],
  ["Vibe Official", false, "Vibe official"],
  ["Official Vibe", false, "official Vibe"],
  ["Support from Vibe", false, "support from Vibe"],
  ["Team Vibe", false, "team Vibe"],
  ["Maya Official", false, "official at the end"],
  ["Maya - Official Account", false, "official account at the end"],
  ["Official", false, "just official"],
  ["Maya Lopez - School email confirmed", false, "says the school email is confirmed"],
  ["Checked by Vibe", false, "says Vibe checked it"],
  ["Maya\u202eLopez", false, "a direction override"],
  ["Maya\u200b Lopez", false, "a zero-width space"],
  ["Maya\u2800", false, "an invisible braille blank"]
]$cases$;
  c     jsonb;
  role_name text;
  got   jsonb;
  said  text;
  probe constant jsonb := '{"vibe_gate_probe": true}';
  shared_code constant text := 'VIBE-TEST-SAFE';
  mc_id uuid;
  one   uuid := 'a0000000-0000-4000-8000-00000000c001';
  two   uuid := 'a0000000-0000-4000-8000-00000000c002';
  three uuid := 'a0000000-0000-4000-8000-00000000c003';
  four  uuid := 'a0000000-0000-4000-8000-00000000c004';
  five  uuid := 'a0000000-0000-4000-8000-00000000c005';
  quick_code constant text := 'VIBE-TEST-QSTR';
  quick_id uuid;
  switch_before jsonb := (select s.value from public.app_settings s where s.key = 'signup_open');
begin
  -- Grants: nothing for browser roles; the service role only reads.
  foreach role_name in array array['anon', 'authenticated'] loop
    if has_table_privilege(role_name, 'public.username_holds', 'select')
       or has_table_privilege(role_name, 'public.signup_code_uses', 'select') then
      bad := bad || format(' %s can read a private table;', role_name);
    end if;
  end loop;
  if not has_table_privilege('service_role', 'public.username_holds', 'select')
     or not has_table_privilege('service_role', 'public.username_holds', 'delete')
     or has_table_privilege('service_role', 'public.username_holds', 'insert')
     or has_table_privilege('service_role', 'public.username_holds', 'update')
     or has_table_privilege('service_role', 'public.signup_code_uses', 'delete')
     or has_table_privilege('service_role', 'public.signup_code_pending', 'select')
     or has_table_privilege('authenticated', 'public.signup_code_pending', 'select') then
    bad := bad || ' the service role has the wrong rights on a private table;';
  end if;
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if has_function_privilege(role_name, 'auth_hooks.display_name_problem(text)', 'execute') then
      bad := bad || format(' %s can run the name rule;', role_name);
    end if;
  end loop;
  -- The claim: the standing rule's shape (every API role holds EXECUTE, the
  -- browser roles are refused inside), never PUBLIC.
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) x
              where p.oid = 'public.signup_code_claim(text,uuid)'::regprocedure and x.grantee = 0)
     or not has_function_privilege('anon', 'public.signup_code_claim(text,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.signup_code_claim(text,uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.signup_code_claim(text,uuid)', 'execute') then
    bad := bad || ' signup_code_claim''s grants are not the standing rule;';
  end if;

  -- The shared name table. A failure names the check, never the name.
  if jsonb_array_length(cases) < 50 then
    bad := bad || ' the name table is short;';
  end if;
  for c in select * from jsonb_array_elements(cases) loop
    if (auth_hooks.display_name_problem(c ->> 0) is null) is distinct from (c ->> 1)::boolean then
      bad := bad || format(' name: "%s" should be %s;', c ->> 2, c ->> 1);
    end if;
  end loop;

  -- The account checks make made-up accounts, which needs write access to
  -- auth.users. Without it they are skipped (the NOTICE says so), and the
  -- local run is the check.
  if not (has_table_privilege(current_user, 'auth.users', 'insert')
          and has_table_privilege(current_user, 'auth.users', 'delete')) then
    raise notice 'safety-rules: the account checks were skipped (no write access to auth.users)';
  else
  begin
    -- Three made-up accounts. One signs up with a name that breaks the rule.
    insert into auth.users (id, email, raw_user_meta_data, created_at, updated_at)
    values (one, 'post-check-one@example.test', '{"full_name":"Vibe Team"}', now(), now()),
           (two, 'post-check-two@example.test', '{}', now(), now());
    if (select u.name from public.users u where u.id = one) is distinct from 'Member' then
      bad := bad || ' a starter name that breaks the rule was kept;';
    end if;

    -- Names: a change to a refused name fails; a good one saves.
    begin
      update public.users set name = 'Maya Lopez ' || U&'\2713' where id = one;
      bad := bad || ' a check mark name was saved;';
    exception when check_violation then
      null;
    end;
    update public.users set name = 'Maya Lopez' where id = one;

    -- Usernames: both finish setup, then one changes and the old one is held.
    update public.users set otto_answers = '{"post_check": true}', handle = 'post_check_one' where id = one;
    update public.users set otto_answers = '{"post_check": true}', handle = 'post_check_two' where id = two;
    update public.users set handle = 'post_check_new' where id = one;
    if not exists (select 1 from public.username_holds x
                    where x.handle = 'post_check_one' and x.user_id = one
                      and x.held_until > now() + interval '89 days') then
      bad := bad || ' a changed username was not held;';
    end if;
    begin
      update public.users set handle = 'post_check_one' where id = two;
      bad := bad || ' someone else took a held username;';
    exception when unique_violation then
      null;
    end;
    update public.users set handle = 'post_check_one' where id = one;
    if exists (select 1 from public.username_holds x where x.handle = 'post_check_one') then
      bad := bad || ' taking a username back left its hold;';
    end if;
    -- An expired hold lets anyone in.
    update public.username_holds set held_until = now() - interval '1 second' where handle = 'post_check_new';
    update public.users set handle = 'post_check_new' where id = two;
    -- Deleting an account holds its username for nobody.
    delete from auth.users where id = one;
    if not exists (select 1 from public.username_holds x
                    where x.handle = 'post_check_one' and x.user_id is null) then
      bad := bad || ' a deleted account''s username was not held;';
    end if;

    -- Club setup links make unchecked clubs.
    if position('p_campus, false)' in pg_get_functiondef('public.club_link_redeem_setup(uuid,uuid,text,text)'::regprocedure)) = 0 then
      bad := bad || ' a setup link can still check a club;';
    end if;

    -- Shared codes: one place. The gate says yes, the account is recorded,
    -- then the code is full, and deleting the account doesn't free it.
    insert into public.signup_master_codes (code_hash, label, max_uses, expires_at)
    values (public.waitlist_code_hash(shared_code), 'post-check', 1, now() + interval '1 hour')
    returning id into mc_id;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'pcsafe@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', shared_code))));
    if got is distinct from '{}'::jsonb then
      bad := bad || format(' a shared code with a free place said %s;', got);
    end if;
    -- The yes holds the place for that address: another address is told
    -- full while Auth makes the account; the same address may retry.
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'pcsafe3@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', shared_code))));
    if coalesce(got #>> '{error,message}', '') not like '[vibe:access_code_full]%' then
      bad := bad || format(' a place held for another address was given again (%s);', got);
    end if;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'PCsafe@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', shared_code))));
    if got is distinct from '{}'::jsonb then
      bad := bad || format(' the same address could not retry (%s);', got);
    end if;
    insert into auth.users (id, email, raw_user_meta_data, created_at, updated_at)
    values (three, 'pcsafe@iu.edu', jsonb_build_object('access_code', shared_code), now(), now());
    if not exists (select 1 from public.signup_code_uses x where x.code_id = mc_id and x.user_id = three) then
      bad := bad || ' an account made with a shared code was not recorded;';
    end if;
    if exists (select 1 from public.signup_code_pending p where p.code_id = mc_id) then
      bad := bad || ' the held place stayed after the account was made;';
    end if;
    delete from auth.users where id = three;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'pcsafe2@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', shared_code))));
    if coalesce(got #>> '{error,message}', '') not like '[vibe:access_code_full]%' then
      bad := bad || format(' a full shared code (its account deleted) said %s;', got);
    end if;
    if public.signup_code_claim(shared_code, two) is distinct from 'full' then
      bad := bad || ' the claim gave a place on a full code;';
    end if;
    if public.signup_code_claim('VIBE-TEST-NONE', two) is distinct from 'invalid' then
      bad := bad || ' the claim took an unknown code;';
    end if;
    update public.signup_master_codes set max_uses = 2 where id = mc_id;
    said := public.signup_code_claim(shared_code, two);
    said := said || ' ' || public.signup_code_claim(shared_code, two);
    if said is distinct from 'ok ok'
       or (select count(*) from public.signup_code_uses x where x.code_id = mc_id) <> 2 then
      bad := bad || ' the claim did not take one place, once;';
    end if;
    begin
      execute 'set local role authenticated';
      said := public.signup_code_claim(shared_code, two);
      execute 'reset role';
      bad := bad || ' a signed-in browser could claim a shared code;';
    exception when insufficient_privilege then
      execute 'reset role';
    end;

    -- The quick start (public.start_claim, 20261202100000), with sign-up
    -- closed: the same count, through the claim. A sign-in ID account that
    -- carries a code gets no row from the trigger; only the claim takes one.
    insert into public.app_settings (key, value) values ('signup_open', 'false')
    on conflict (key) do update set value = 'false';
    insert into public.signup_master_codes (code_hash, label, max_uses, expires_at)
    values (public.waitlist_code_hash(quick_code), 'post-check', 1, now() + interval '1 hour')
    returning id into quick_id;
    insert into auth.users (id, email, raw_user_meta_data, created_at, updated_at)
    values (four, encode(extensions.gen_random_bytes(16), 'hex') || '@signin.vibe.invalid',
            jsonb_build_object('access_code', quick_code), now(), now()),
           (five, encode(extensions.gen_random_bytes(16), 'hex') || '@signin.vibe.invalid', '{}', now(), now());
    if exists (select 1 from public.signup_code_uses x where x.user_id = four) then
      bad := bad || ' a sign-in ID account got a place from the trigger;';
    end if;
    -- A probe only checks: the same answer, and nothing kept.
    got := public.start_claim(four, quick_code, null, true);
    if got ->> 'via' is distinct from 'shared'
       or exists (select 1 from public.signup_code_uses x where x.code_id = quick_id)
       or (select m.approvals from public.signup_master_codes m where m.id = quick_id) <> 0 then
      bad := bad || format(' a probe took a place (%s);', got);
    end if;
    -- The one place, taken once, even when asked again.
    said := public.start_claim(four, quick_code, null, false) ->> 'via';
    said := said || ' ' || (public.start_claim(four, quick_code, null, false) ->> 'via');
    if said is distinct from 'shared shared'
       or (select count(*) from public.signup_code_uses x where x.code_id = quick_id) <> 1
       or (select m.approvals from public.signup_master_codes m where m.id = quick_id) <> 1 then
      bad := bad || ' the quick start did not take one place, once;';
    end if;
    -- Full: refused, and nothing written.
    got := public.start_claim(five, quick_code, null, false);
    if got ->> 'why' is distinct from 'access_code_full'
       or (select count(*) from public.signup_code_uses x where x.code_id = quick_id) <> 1
       or (select m.approvals from public.signup_master_codes m where m.id = quick_id) <> 1 then
      bad := bad || format(' a full code gave %s;', got);
    end if;
    -- The undo gives the place and the tally back, so the next one gets it.
    perform public.start_release(four);
    if exists (select 1 from public.signup_code_uses x where x.code_id = quick_id)
       or (select m.approvals from public.signup_master_codes m where m.id = quick_id) <> 0 then
      bad := bad || ' start_release kept a shared-code place;';
    end if;
    got := public.start_claim(five, quick_code, null, false);
    if got ->> 'via' is distinct from 'shared' then
      bad := bad || format(' a place given back could not be taken (%s);', got);
    end if;
    -- Deleting the account any other way keeps its place.
    delete from auth.users where id = five;
    if not exists (select 1 from public.signup_code_uses x where x.code_id = quick_id and x.user_id = five) then
      bad := bad || ' deleting a quick-start account gave its place back;';
    end if;
    -- A place the gate is holding for a school address counts here too.
    update public.signup_master_codes set max_uses = 2 where id = quick_id;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'pcquick@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', quick_code))));
    if got is distinct from '{}'::jsonb then
      bad := bad || format(' the gate refused a free place (%s);', got);
    end if;
    got := public.start_claim(four, quick_code, null, false);
    if got ->> 'why' is distinct from 'access_code_full' then
      bad := bad || format(' the quick start took a place the gate was holding (%s);', got);
    end if;
    -- Turned off: not one we know, and nothing written.
    update public.signup_master_codes set max_uses = 5, off_at = now() where id = quick_id;
    got := public.start_claim(four, quick_code, null, false);
    if got ->> 'why' is distinct from 'access_code_invalid'
       or exists (select 1 from public.signup_code_uses x where x.user_id = four) then
      bad := bad || format(' a turned-off code gave %s;', got);
    end if;

    raise exception using errcode = 'VB002', message = 'safety-rules: undo the test rows';
  exception when sqlstate 'VB002' then
    null;
  end;
  end if;

  if bad <> '' then
    raise exception 'safety-rules post-check failed:%', bad;
  end if;
  if (select s.value from public.app_settings s where s.key = 'signup_open') is distinct from switch_before then
    raise exception 'safety-rules: the post-check changed the sign-up switch';
  end if;
  if exists (select 1 from auth.users where id in (one, two, three, four, five))
     or exists (select 1 from public.signup_master_codes where label = 'post-check')
     or exists (select 1 from public.username_holds where handle like 'post_check_%') then
    raise exception 'safety-rules: a test row was left behind';
  end if;
  raise notice 'safety-rules: hook_waitlist_gate md5 is now %; club_link_redeem_setup md5 is now %; display_name_problem md5 is %',
    md5(pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure)),
    md5(pg_get_functiondef('public.club_link_redeem_setup(uuid,uuid,text,text)'::regprocedure)),
    md5(pg_get_functiondef('auth_hooks.display_name_problem(text)'::regprocedure));
end $$;

notify pgrst, 'reload schema';

commit;

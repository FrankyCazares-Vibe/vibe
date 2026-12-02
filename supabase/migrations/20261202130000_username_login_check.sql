-- ---------------------------------------------------------------------------
-- 20261202130000_username_login_check.sql
--
-- PLAIN ENGLISH
-- Four small helpers for the server, so it no longer signs in to Auth on a
-- student's behalf.
--
--   1. public.username_login_check(p_sign_in, p_password) answers true or
--      false, and nothing else: is this the password of the account that
--      signs in with this address? POST /api/auth/username-login asks it for
--      an @username, or for a school or personal email an account with a
--      sign-in ID has confirmed. On a yes, the server answers with a
--      one-time sign-in token (Auth's admin generateLink, as POST
--      /api/auth/start does), and the browser trades it for its session.
--      It answers yes only for an ordinary account whose email is confirmed,
--      that is not banned now (banned_until), not deleted, and has a
--      password. It never returns the scrambled password (the hash).
--      When no such account exists, it still compares the password, with a
--      scrambled password nobody knows, so "no such account" takes as long
--      as "wrong password". The password is compared with
--      extensions.crypt, the way Auth stores it (bcrypt, "$2a$"), and is
--      never stored or written anywhere.
--   2. public.other_account_signs_in_with(p_address, p_account) answers true
--      when an account other than p_account can sign in with p_address:
--      Auth has it as that account's email, the email is confirmed, and the
--      account is not deleted. An address another account only typed, at a
--      sign-up nobody confirmed, counts for nothing. A password reset for an
--      email that an account with a sign-in ID confirmed asks it first
--      (src/lib/auth/signin-id-lookup.ts). On a yes, the reset goes the
--      usual way, to the account that signs in with it.
--   3. public.rate_limit_refund(p_key, p_window_seconds) takes one back from
--      a count public.rate_limit_hit made in the current window, never
--      below zero. @username sign-in counts each try against what was typed
--      before the password is checked, and gives the count back when the
--      password was right or nothing was checked, so only wrong passwords
--      stay counted.
--   4. public.known_device_stamp(p_account) answers a stamp for an account's
--      password: 32 hex characters of a sha256 over a fixed purpose and the
--      scrambled password. Any password change changes it, even to the same
--      password again. It never returns the scrambled password itself, and
--      answers null for no account, a deleted one, or one with no password.
--      The server signs the known-device cookie over it
--      (src/lib/auth/known-device.ts), so a cookie issued before a password
--      change gives nothing after it.
--
-- All four are service role only: anon and authenticated are refused
-- inside, and keep EXECUTE (the standing rule of 20260922090000: a missing
-- EXECUTE on a public function stops the database on this Postgres image).
--
-- The password reaches the database only as a query parameter, for this one
-- comparison. Nothing should log query parameters: log_min_duration_statement
-- -1, log_parameter_max_length_on_error 0 and pgaudit.log none, and
-- auto_explain must never reach its log_min_duration (it logs parameters in
-- full when log_parameter_max_length is -1) before the statement_timeout of
-- the role that runs the check stops it. The post-check prints all of these,
-- with the statement_timeout set for authenticator and for service_role, so
-- applying the file shows the database's own. Keep them that way.
--
-- ORDER: this file, then the app. Nothing calls these until the new app
-- deploys. The new app without this file: @username sign-in answers "try
-- again in a minute", and a reset to a confirmed email goes the usual way.
--
-- SAFE TO APPLY TWICE: each function is replaced only when it is still the
-- one this file made (fingerprints below). Applies inside one transaction,
-- with or without the begin and commit here.
--
-- ROLLBACK (after the app stops calling them):
--   drop function public.username_login_check(text, text);
--   drop function public.other_account_signs_in_with(text, uuid);
--   drop function public.rate_limit_refund(text, integer);
--   drop function public.known_device_stamp(uuid);
--   delete from supabase_migrations.schema_migrations where version = '20261202130000';
--   notify pgrst, 'reload schema';
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  chk regprocedure := to_regprocedure('public.username_login_check(text,text)');
  oth regprocedure := to_regprocedure('public.other_account_signs_in_with(text,uuid)');
  ref regprocedure := to_regprocedure('public.rate_limit_refund(text,integer)');
  stp regprocedure := to_regprocedure('public.known_device_stamp(uuid)');
begin
  if to_regprocedure('extensions.crypt(text,text)') is null
     or to_regprocedure('extensions.gen_salt(text,integer)') is null then
    raise exception 'username-login-check: pgcrypto is not in the extensions schema';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'auth' and table_name = 'users'
         and column_name in ('id', 'email', 'encrypted_password', 'email_confirmed_at', 'banned_until',
                             'deleted_at', 'is_sso_user', 'aud')) <> 8 then
    raise exception 'username-login-check: auth.users is not the shape this file reads';
  end if;
  if to_regprocedure('public.rate_limit_hit(text,integer,integer)') is null
     or (select count(*) from information_schema.columns
          where table_schema = 'public' and table_name = 'rate_limits'
            and column_name in ('key', 'window_start', 'count')) <> 3 then
    raise exception 'username-login-check: public.rate_limits is not the shape this file writes';
  end if;
  -- A second run replaces only what this file made.
  if chk is not null and md5(pg_get_functiondef(chk)) is distinct from '93c2c172a1e0e78333063251dc3f786b' then
    raise exception 'username-login-check: public.username_login_check was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(chk));
  end if;
  if oth is not null and md5(pg_get_functiondef(oth)) is distinct from 'f5e8b74bec741c35004a1e57c9d23f54' then
    raise exception 'username-login-check: public.other_account_signs_in_with was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(oth));
  end if;
  if ref is not null and md5(pg_get_functiondef(ref)) is distinct from '645317bae107d2f30aae54409a4312bc' then
    raise exception 'username-login-check: public.rate_limit_refund was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(ref));
  end if;
  if stp is not null and md5(pg_get_functiondef(stp)) is distinct from '8e10584da5597c0554acd08ddd2deb1f' then
    raise exception 'username-login-check: public.known_device_stamp was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(stp));
  end if;
end $$;

-- 2. THE PASSWORD CHECK ----------------------------------------------------------
create or replace function public.username_login_check(p_sign_in text, p_password text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- A scrambled password nobody knows (bcrypt, cost 10, as Auth makes them).
  -- With no account to check, the password is compared with this instead,
  -- so every answer costs one comparison.
  v_decoy constant text := '$2a$10$UisR19llIF/JE7B1KeNk/OhWIBwB59B/h8V.ed4626g8yjvvQlLfi';
  v_hash  text;
  v_try   text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The account Auth signs in with this address and a password: not a
  -- single sign-on account, email confirmed, not banned now, not deleted,
  -- and a password Auth made.
  select u.encrypted_password into v_hash
    from auth.users u
   where u.email = lower(btrim(coalesce(p_sign_in, '')))
     and u.is_sso_user = false
     and u.aud = 'authenticated'
     and u.email_confirmed_at is not null
     and (u.banned_until is null or u.banned_until <= now())
     and u.deleted_at is null
     and u.encrypted_password ~ '^\$2a\$[0-9]{2}\$[./A-Za-z0-9]{53}$';

  v_try := extensions.crypt(coalesce(p_password, ''), coalesce(v_hash, v_decoy));
  return v_hash is not null and coalesce(p_password, '') <> '' and v_try = v_hash;
end;
$$;

comment on function public.username_login_check(text, text) is
  'True when p_password is the password of the account that signs in with p_sign_in (confirmed, not banned, not deleted). Never returns the hash. Service role only (20261202130000).';

-- 3. WHO ELSE SIGNS IN WITH AN ADDRESS ---------------------------------------------
create or replace function public.other_account_signs_in_with(p_address text, p_account uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_address text := lower(btrim(coalesce(p_address, '')));
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_address = '' then
    return false;
  end if;
  -- Only an account that can sign in with it: Auth's own record, with the
  -- email confirmed and the account not deleted. An address that was only
  -- typed, at a sign-up nobody confirmed, counts for nothing.
  return exists (select 1 from auth.users u
                  where u.email = v_address
                    and u.id is distinct from p_account
                    and u.email_confirmed_at is not null
                    and u.deleted_at is null);
end;
$$;

comment on function public.other_account_signs_in_with(text, uuid) is
  'True when an account other than p_account can sign in with p_address (auth.users: email confirmed, not deleted). Service role only (20261202130000).';

-- 3b. GIVING ONE BACK TO A COUNT ---------------------------------------------------
create or replace function public.rate_limit_refund(p_key text, p_window_seconds integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_key is null or p_window_seconds is null or p_window_seconds < 1 then
    return;
  end if;
  -- The window public.rate_limit_hit counts in, worked out the same way.
  update public.rate_limits
     set count = count - 1
   where key = p_key
     and window_start = to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)
     and count > 0;
end;
$$;

comment on function public.rate_limit_refund(text, integer) is
  'Takes one back from the current window''s count for p_key (public.rate_limit_hit), never below zero. Service role only (20261202130000).';

-- 3c. A STAMP FOR AN ACCOUNT'S PASSWORD ----------------------------------------------
create or replace function public.known_device_stamp(p_account uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select u.encrypted_password into v_hash
    from auth.users u
   where u.id = p_account
     and u.deleted_at is null
     and u.encrypted_password ~ '^\$2a\$[0-9]{2}\$[./A-Za-z0-9]{53}$';
  if v_hash is null then
    return null;
  end if;
  -- Each password change makes a new scrambled password (a new salt), so
  -- the stamp changes with it.
  return left(encode(sha256(convert_to('vibe-known-device-stamp-v1|' || v_hash, 'UTF8')), 'hex'), 32);
end;
$$;

comment on function public.known_device_stamp(uuid) is
  'A stamp that changes whenever p_account''s password changes: 32 hex characters of a sha256 over a fixed purpose and the scrambled password. Never returns the scrambled password. Null for no account, a deleted one, or no password. Service role only (20261202130000).';

-- 4. GRANTS (the standing rule's shape) ---------------------------------------------
revoke all on function public.username_login_check(text, text) from public;
revoke all on function public.other_account_signs_in_with(text, uuid) from public;
revoke all on function public.rate_limit_refund(text, integer) from public;
revoke all on function public.known_device_stamp(uuid) from public;
grant execute on function public.username_login_check(text, text) to anon, authenticated, service_role;
grant execute on function public.other_account_signs_in_with(text, uuid) to anon, authenticated, service_role;
grant execute on function public.rate_limit_refund(text, integer) to anon, authenticated, service_role;
grant execute on function public.known_device_stamp(uuid) to anon, authenticated, service_role;

-- 5. POST-CHECK (by behaviour; every test row is rolled back) ----------------------------
do $$
declare
  bad   text := '';
  chk   regprocedure := 'public.username_login_check(text,text)'::regprocedure;
  oth   regprocedure := 'public.other_account_signs_in_with(text,uuid)'::regprocedure;
  ref   regprocedure := 'public.rate_limit_refund(text,integer)'::regprocedure;
  stp   regprocedure := 'public.known_device_stamp(uuid)'::regprocedure;
  pw    text := encode(extensions.gen_random_bytes(12), 'hex');
  hash  text := extensions.crypt(pw, extensions.gen_salt('bf', 4));
  decoy text := substring(pg_get_functiondef(chk) from '\$2a\$10\$[./A-Za-z0-9]{53}');
  -- a signs in; b unconfirmed; c banned now; d's ban is over; e no password; f deleted.
  ids   uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                        gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  sid   text[] := array(select encode(extensions.gen_random_bytes(16), 'hex') || '@signin.vibe.invalid'
                          from generate_series(1, 7));
  other text := 'check-' || encode(extensions.gen_random_bytes(6), 'hex') || '@example.test';
  rkey  text := 'username-login-check:' || encode(extensions.gen_random_bytes(8), 'hex');
  r     text;
  n     integer;
  s1    text;
  s2    text;
  s3    text;
  db    oid := (select d.oid from pg_database d where d.datname = current_database());
  t_au  text;
  t_sr  text;
  extra text;
  t0    timestamptz;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = chk)
     or not (select p.prosecdef from pg_proc p where p.oid = oth)
     or not (select p.prosecdef from pg_proc p where p.oid = ref)
     or not (select p.prosecdef from pg_proc p where p.oid = stp) then
    bad := bad || ' a function is not SECURITY DEFINER;';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid in (chk, oth, ref, stp) and x.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE;';
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not has_function_privilege(r, chk, 'EXECUTE') or not has_function_privilege(r, oth, 'EXECUTE')
       or not has_function_privilege(r, ref, 'EXECUTE') or not has_function_privilege(r, stp, 'EXECUTE') then
      bad := bad || format(' %s lost EXECUTE;', r);
    end if;
  end loop;
  -- With no account, the password is still compared with a real bcrypt hash.
  if decoy is null or length(extensions.crypt('x', decoy)) <> 60 or extensions.crypt('x', decoy) = decoy then
    bad := bad || ' the stand-in password is not a bcrypt hash;';
  end if;

  begin
    -- The API roles are refused inside.
    foreach r in array array['anon', 'authenticated'] loop
      begin
        execute format('set local role %I', r);
        perform public.username_login_check(sid[1], pw);
        bad := bad || format(' %s could ask username_login_check;', r);
      exception when insufficient_privilege then
        null;
      end;
      execute 'reset role';
      begin
        execute format('set local role %I', r);
        perform public.other_account_signs_in_with(sid[1], null);
        bad := bad || format(' %s could ask other_account_signs_in_with;', r);
      exception when insufficient_privilege then
        null;
      end;
      execute 'reset role';
      begin
        execute format('set local role %I', r);
        perform public.rate_limit_refund(rkey, 300);
        bad := bad || format(' %s could ask rate_limit_refund;', r);
      exception when insufficient_privilege then
        null;
      end;
      execute 'reset role';
      begin
        execute format('set local role %I', r);
        perform public.known_device_stamp(ids[1]);
        bad := bad || format(' %s could ask known_device_stamp;', r);
      exception when insufficient_privilege then
        null;
      end;
      execute 'reset role';
    end loop;

    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                            banned_until, deleted_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values
      (ids[1], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[1], hash, now(),
       null, null, '{}', '{}', now(), now()),
      (ids[2], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[2], hash, null,
       null, null, '{}', '{}', now(), now()),
      (ids[3], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[3], hash, now(),
       now() + interval '1 day', null, '{}', '{}', now(), now()),
      (ids[4], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[4], hash, now(),
       now() - interval '1 day', null, '{}', '{}', now(), now()),
      (ids[5], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[5], '', now(),
       null, null, '{}', '{}', now(), now()),
      (ids[6], '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', sid[6], hash, now(),
       null, now(), '{}', '{}', now(), now());

    -- The password check.
    if public.username_login_check(sid[1], pw) is not true then bad := bad || ' the right password gave no;'; end if;
    if public.username_login_check(' ' || upper(sid[1]) || ' ', pw) is not true then
      bad := bad || ' the address in capitals gave no;';
    end if;
    if public.username_login_check(sid[1], pw || 'x') is not false then bad := bad || ' a wrong password gave yes;'; end if;
    if public.username_login_check(sid[1], '') is not false then bad := bad || ' an empty password gave yes;'; end if;
    if public.username_login_check(sid[1], null) is not false then bad := bad || ' no password gave yes;'; end if;
    if public.username_login_check(sid[2], pw) is not false then bad := bad || ' an unconfirmed account gave yes;'; end if;
    if public.username_login_check(sid[3], pw) is not false then bad := bad || ' a banned account gave yes;'; end if;
    if public.username_login_check(sid[4], pw) is not true then bad := bad || ' an ended ban gave no;'; end if;
    if public.username_login_check(sid[5], '') is not false then bad := bad || ' an account with no password gave yes;'; end if;
    if public.username_login_check(sid[6], pw) is not false then bad := bad || ' a deleted account gave yes;'; end if;
    if public.username_login_check(sid[7], pw) is not false then bad := bad || ' an unknown address gave yes;'; end if;
    if public.username_login_check(null, pw) is not false then bad := bad || ' no address gave yes;'; end if;
    -- "No such account" still runs one cost-10 comparison, which takes far
    -- longer than 5 ms on any server; skipping it takes well under 1 ms.
    t0 := clock_timestamp();
    perform public.username_login_check(sid[7], pw);
    if clock_timestamp() - t0 < interval '5 milliseconds' then
      bad := bad || ' an unknown address skipped the comparison;';
    end if;

    -- Who else signs in with an address: only an account whose email is
    -- confirmed and that is not deleted.
    if public.other_account_signs_in_with(sid[1], ids[1]) is not false then bad := bad || ' an account counted as other than itself;'; end if;
    if public.other_account_signs_in_with(upper(sid[1]), ids[2]) is not true then bad := bad || ' another account in Auth was missed;'; end if;
    if public.other_account_signs_in_with(sid[2], ids[1]) is not false then bad := bad || ' an unconfirmed sign-up counted;'; end if;
    if public.other_account_signs_in_with(sid[6], ids[1]) is not false then bad := bad || ' a deleted account counted;'; end if;
    if public.other_account_signs_in_with(sid[3], ids[1]) is not true then bad := bad || ' a banned account lost its address;'; end if;
    update public.users set email = other where id = ids[1];
    if public.other_account_signs_in_with(other, ids[2]) is not false then bad := bad || ' the users-table copy counted;'; end if;
    if public.other_account_signs_in_with(sid[7], ids[1]) is not false then bad := bad || ' an unknown address was held;'; end if;
    if public.other_account_signs_in_with('', ids[1]) is not false
       or public.other_account_signs_in_with(null, ids[1]) is not false then
      bad := bad || ' no address was held;';
    end if;

    -- Giving one back: only to this window's count, and never below zero.
    perform public.rate_limit_hit(rkey, 30, 300);
    perform public.rate_limit_hit(rkey, 30, 300);
    perform public.rate_limit_refund(rkey, 300);
    select rl.count into n from public.rate_limits rl where rl.key = rkey;
    if n is distinct from 1 then bad := bad || ' a refund did not take one back;'; end if;
    perform public.rate_limit_refund(rkey, 300);
    perform public.rate_limit_refund(rkey, 300);
    select rl.count into n from public.rate_limits rl where rl.key = rkey;
    if n is distinct from 0 then bad := bad || ' a refund went below zero;'; end if;
    perform public.rate_limit_refund(rkey || 'x', 300);
    perform public.rate_limit_refund(null, 300);
    perform public.rate_limit_refund(rkey, 0);
    if exists (select 1 from public.rate_limits rl where rl.key = rkey || 'x') then bad := bad || ' a refund made a count;'; end if;

    -- The password stamp: 32 hex characters, the same each time, never the
    -- scrambled password, and new whenever the password changes.
    s1 := public.known_device_stamp(ids[1]);
    if s1 is null or s1 !~ '^[0-9a-f]{32}$' then bad := bad || ' the stamp is not 32 hex characters;'; end if;
    if public.known_device_stamp(ids[1]) is distinct from s1 then bad := bad || ' the stamp changed by itself;'; end if;
    if s1 = left(encode(sha256(convert_to(hash, 'UTF8')), 'hex'), 32) then bad := bad || ' the stamp has no purpose of its own;'; end if;
    if public.known_device_stamp(ids[5]) is not null then bad := bad || ' an account with no password has a stamp;'; end if;
    if public.known_device_stamp(ids[6]) is not null then bad := bad || ' a deleted account has a stamp;'; end if;
    if public.known_device_stamp(gen_random_uuid()) is not null or public.known_device_stamp(null) is not null then
      bad := bad || ' no account has a stamp;';
    end if;
    update auth.users set encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf', 4)) where id = ids[1];
    s2 := public.known_device_stamp(ids[1]);
    if s2 is null or s2 = s1 then bad := bad || ' the same password set again kept its stamp;'; end if;
    update auth.users set encrypted_password = extensions.crypt(pw || 'x', extensions.gen_salt('bf', 4)) where id = ids[1];
    s3 := public.known_device_stamp(ids[1]);
    if s3 is null or s3 in (s1, s2) then bad := bad || ' a new password kept its stamp;'; end if;
    if public.username_login_check(sid[1], pw || 'x') is not true then bad := bad || ' the new password gave no;'; end if;

    raise exception using errcode = 'VB004', message = 'username-login-check: undo the test rows';
  exception when sqlstate 'VB004' then
    null;
  end;

  if bad <> '' then
    raise exception 'username-login-check post-check failed:%', bad;
  end if;
  if exists (select 1 from auth.users where id = any (ids)) or exists (select 1 from public.users where id = any (ids))
     or exists (select 1 from public.rate_limits rl where rl.key in (rkey, rkey || 'x')) then
    raise exception 'username-login-check: a test row was left behind';
  end if;

  -- What the database logs. The check runs as service_role through
  -- authenticator, so their statement_timeout (pg_db_role_setting) must stop
  -- a statement before auto_explain's log_min_duration is reached.
  select string_agg(substr(c, length('statement_timeout=') + 1), ',') into t_au
    from pg_db_role_setting s, unnest(s.setconfig) c
   where s.setrole = to_regrole('authenticator') and s.setdatabase in (0, db) and c like 'statement_timeout=%';
  select string_agg(substr(c, length('statement_timeout=') + 1), ',') into t_sr
    from pg_db_role_setting s, unnest(s.setconfig) c
   where s.setrole = to_regrole('service_role') and s.setdatabase in (0, db) and c like 'statement_timeout=%';
  select string_agg(coalesce(r.rolname, 'every role') || ' ' || c, '; ' order by r.rolname nulls first, c) into extra
    from pg_db_role_setting s
    left join pg_roles r on r.oid = s.setrole
    cross join lateral unnest(s.setconfig) c
   where (s.setrole = 0 or r.rolname in ('authenticator', 'service_role'))
     and s.setdatabase in (0, db)
     and (c like 'log\_%' or c like 'auto\_explain.%' or c like 'pgaudit.%' or (s.setrole = 0 and c like 'statement\_timeout=%'));
  raise notice 'username-login-check: logs: log_statement %, log_min_duration_statement %, log_parameter_max_length_on_error %, pgaudit.log %',
    current_setting('log_statement', true), current_setting('log_min_duration_statement', true),
    current_setting('log_parameter_max_length_on_error', true), coalesce(current_setting('pgaudit.log', true), 'off');
  raise notice 'username-login-check: auto_explain.log_min_duration %, auto_explain.log_parameter_max_length %; statement_timeout for authenticator %, for service_role %; other log settings on those roles: %',
    coalesce(current_setting('auto_explain.log_min_duration', true), 'not loaded'),
    coalesce(current_setting('auto_explain.log_parameter_max_length', true), 'not loaded'),
    coalesce(t_au, 'not set'), coalesce(t_sr, 'not set (it runs under authenticator''s)'), coalesce(extra, 'none');
  raise notice 'username-login-check: username_login_check md5 is %; other_account_signs_in_with md5 is %; rate_limit_refund md5 is %; known_device_stamp md5 is %',
    md5(pg_get_functiondef(chk)), md5(pg_get_functiondef(oth)), md5(pg_get_functiondef(ref)), md5(pg_get_functiondef(stp));
end $$;

notify pgrst, 'reload schema';

commit;

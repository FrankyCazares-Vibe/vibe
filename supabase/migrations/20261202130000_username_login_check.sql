-- ---------------------------------------------------------------------------
-- 20261202130000_username_login_check.sql
--
-- PLAIN ENGLISH
-- Two small helpers for the server, so it no longer signs in to Auth on a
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
--      when an account other than p_account signs in with p_address: in
--      Auth (auth.users.email) or in the app's copy (public.users.email).
--      A password reset for an email that an account with a sign-in ID
--      confirmed asks it first (src/lib/auth/signin-id-lookup.ts). On a yes,
--      the reset goes the usual way, to the account that signs in with it.
--
-- Both are service role only: anon and authenticated are refused inside,
-- and keep EXECUTE (the standing rule of 20260922090000: a missing EXECUTE
-- on a public function stops the database on this Postgres image).
--
-- The password reaches the database only as a query parameter, for this one
-- comparison. Supabase's database image logs no query parameters
-- (log_min_duration_statement -1, log_parameter_max_length_on_error 0,
-- pgaudit.log none). The post-check prints these settings, so applying the
-- file shows the database's own. Keep them that way.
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
begin
  if to_regprocedure('extensions.crypt(text,text)') is null
     or to_regprocedure('extensions.gen_salt(text,integer)') is null then
    raise exception 'username-login-check: pgcrypto is not in the extensions schema';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = 'auth' and table_name = 'users'
         and column_name in ('email', 'encrypted_password', 'email_confirmed_at', 'banned_until',
                             'deleted_at', 'is_sso_user', 'aud')) <> 7 then
    raise exception 'username-login-check: auth.users is not the shape this file reads';
  end if;
  -- A second run replaces only what this file made.
  if chk is not null and md5(pg_get_functiondef(chk)) is distinct from '93c2c172a1e0e78333063251dc3f786b' then
    raise exception 'username-login-check: public.username_login_check was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(chk));
  end if;
  if oth is not null and md5(pg_get_functiondef(oth)) is distinct from 'ab29fe2bbe8817eeff611d93ca5eee51' then
    raise exception 'username-login-check: public.other_account_signs_in_with was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(oth));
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
  -- Auth's own record, and the app's copy, which a change made in Auth
  -- does not update.
  return exists (select 1 from auth.users u
                  where u.email = v_address and u.id is distinct from p_account)
      or exists (select 1 from public.users pu
                  where pu.email = v_address and pu.id is distinct from p_account);
end;
$$;

comment on function public.other_account_signs_in_with(text, uuid) is
  'True when an account other than p_account signs in with p_address (auth.users or public.users). Service role only (20261202130000).';

-- 4. GRANTS (the standing rule's shape) ---------------------------------------------
revoke all on function public.username_login_check(text, text) from public;
revoke all on function public.other_account_signs_in_with(text, uuid) from public;
grant execute on function public.username_login_check(text, text) to anon, authenticated, service_role;
grant execute on function public.other_account_signs_in_with(text, uuid) to anon, authenticated, service_role;

-- 5. POST-CHECK (by behaviour; every test row is rolled back) ----------------------------
do $$
declare
  bad   text := '';
  chk   regprocedure := 'public.username_login_check(text,text)'::regprocedure;
  oth   regprocedure := 'public.other_account_signs_in_with(text,uuid)'::regprocedure;
  pw    text := encode(extensions.gen_random_bytes(12), 'hex');
  hash  text := extensions.crypt(pw, extensions.gen_salt('bf', 4));
  decoy text := substring(pg_get_functiondef(chk) from '\$2a\$10\$[./A-Za-z0-9]{53}');
  -- a signs in; b unconfirmed; c banned now; d's ban is over; e no password; f deleted.
  ids   uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                        gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  sid   text[] := array(select encode(extensions.gen_random_bytes(16), 'hex') || '@signin.vibe.invalid'
                          from generate_series(1, 7));
  other text := 'check-' || encode(extensions.gen_random_bytes(6), 'hex') || '@example.test';
  r     text;
  t0    timestamptz;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = chk)
     or not (select p.prosecdef from pg_proc p where p.oid = oth) then
    bad := bad || ' a function is not SECURITY DEFINER;';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid in (chk, oth) and x.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE;';
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not has_function_privilege(r, chk, 'EXECUTE') or not has_function_privilege(r, oth, 'EXECUTE') then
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

    -- Who else signs in with an address.
    if public.other_account_signs_in_with(sid[1], ids[1]) is not false then bad := bad || ' an account counted as other than itself;'; end if;
    if public.other_account_signs_in_with(upper(sid[1]), ids[2]) is not true then bad := bad || ' another account in Auth was missed;'; end if;
    update public.users set email = other where id = ids[2];
    if public.other_account_signs_in_with(other, ids[1]) is not true then bad := bad || ' another account in users was missed;'; end if;
    if public.other_account_signs_in_with(other, ids[2]) is not false then bad := bad || ' the users copy counted itself;'; end if;
    if public.other_account_signs_in_with(sid[7], ids[1]) is not false then bad := bad || ' an unknown address was held;'; end if;
    if public.other_account_signs_in_with('', ids[1]) is not false
       or public.other_account_signs_in_with(null, ids[1]) is not false then
      bad := bad || ' no address was held;';
    end if;

    raise exception using errcode = 'VB004', message = 'username-login-check: undo the test rows';
  exception when sqlstate 'VB004' then
    null;
  end;

  if bad <> '' then
    raise exception 'username-login-check post-check failed:%', bad;
  end if;
  if exists (select 1 from auth.users where id = any (ids)) or exists (select 1 from public.users where id = any (ids)) then
    raise exception 'username-login-check: a test row was left behind';
  end if;
  raise notice 'username-login-check: logs: log_statement %, log_min_duration_statement %, log_parameter_max_length_on_error %, pgaudit.log %',
    current_setting('log_statement', true), current_setting('log_min_duration_statement', true),
    current_setting('log_parameter_max_length_on_error', true), coalesce(current_setting('pgaudit.log', true), 'off');
  raise notice 'username-login-check: username_login_check md5 is %; other_account_signs_in_with md5 is %',
    md5(pg_get_functiondef(chk)), md5(pg_get_functiondef(oth));
end $$;

notify pgrst, 'reload schema';

commit;

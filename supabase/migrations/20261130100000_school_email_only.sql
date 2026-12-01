-- ---------------------------------------------------------------------------
-- 20261130100000_school_email_only.sql
--
-- PLAIN ENGLISH
-- A new account needs an IU or Purdue school email (Franky, Nov 30: "Have
-- students sign up with their school email only. Then later on once they have
-- made their profile they can choose to add personal emails"). The sign-up
-- page asks for one, and this makes the database refuse anything else, so
-- skipping the page doesn't get around it. It applies however the person
-- arrived: open sign-up, an access code, a shared code or a club link. The
-- only way past is public.signup_allowlist (review and team accounts).
-- NOBODY WHO HAS AN ACCOUNT IS TOUCHED. Supabase Auth runs this hook only
-- when it is about to make a new account through sign-up, an invite, a
-- sign-in link or a code; never on sign-in, never for an account that
-- exists (confirmed or not), and never for auth.admin.createUser.
--
-- WHAT IT CHANGES
--   1. PRE-FLIGHT: auth_hooks.hook_waitlist_gate is exactly the body
--      20261029100000_signup_master_code.sql wrote (fingerprint below).
--   2. auth_hooks.is_new_school_email(text): the address rule, the same as
--      src/lib/auth/new-school-email.ts. Only the owner may run it (the gate
--      is SECURITY DEFINER), so no API role can ask it anything.
--   3. auth_hooks.hook_waitlist_gate: the same body with ONE new step, right
--      after the address is read and before the club link's step 0:
--        not the rule, not on the allowlist -> [vibe:school_email_only].
--      It comes first so a refused sign-up takes no club place, claims no
--      access code and adds nothing to a shared code's tally. Steps 0 to 5
--      are untouched. A probe meets it too (a probe only makes it stricter).
--      What changes for a refused address: it now always hears
--      school_email_only, where a club link or a shared code used to say
--      club_link_school_email or access_code_school_email (both stay as they
--      are, as a second lock).
--   4. POST-CHECK by behaviour. Its test rows are made in a block that always
--      rolls back, so nothing is kept. It runs the shared table
--      (src/lib/auth/new-school-email.cases.json, copied here word for word;
--      new-school-email.test.ts compares the two), every way in, and that a
--      refusal claims nothing.
--
-- PURDUE'S SWITCH. PURDUE_SIGNUPS_ENABLED (school-email-domains.ts) is on, and
-- a database can't read it. If it is ever turned off, write a new migration
-- that takes the Purdue line out of is_new_school_email too;
-- new-school-email.test.ts fails until the two match. Until then the server
-- refuses Purdue school proof, so nobody gets into campus on it.
--
-- BEFORE APPLYING ON PRODUCTION. Franky's yes to this file, and to the
-- read-only counts it depends on (kept privately, not in this repo).
-- md5(pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)')) must read
-- 8a0d16a7d7027252def84901f0e24555 (the local stack on Nov 30, and production
-- on Oct 26; allowed by the counts-only rule). Anything else: something
-- changed the gate. After, the post-check's NOTICE prints both new md5s; read
-- them on production too, and they must equal the local ones (the connector
-- once dropped comments inside function bodies, Oct 21).
--
-- APPLYING IT WITH SUPABASE'S CONNECTOR (apply_migration): send this file
-- without its outer `begin;` and `commit;`, in one call. The connector saves
-- the history row under its own timestamp, and the rollback below needs this
-- file's version, so find the row by name and rename it. It must say UPDATE 1:
--   update supabase_migrations.schema_migrations
--      set version = '20261130100000', name = 'school_email_only'
--    where name = 'school_email_only';
-- However it was applied, read both md5s and compare them with the handoff:
--   select md5(pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure)) as gate,
--          md5(pg_get_functiondef('auth_hooks.is_new_school_email(text)'::regprocedure)) as rule;
--
-- ORDER: the app deploy first, then this file soon after. Either order is
-- safe:
--   new app, old hook   the page and the server already ask for a school
--                       email. A request that skips the page can still make
--                       an account, as it can today, but no school proof.
--   old app, new hook   the refusal is right, but the old page doesn't know
--                       school_email_only and says "Something went wrong. Try
--                       again in a minute." That is why the app goes first.
--
-- TURNING IT ON: nothing to switch. The hook already points at this function;
-- CREATE OR REPLACE keeps its grants and the hook's configuration.
--
-- ROLLBACK: re-run section 3 of 20261029100000_signup_master_code.sql (the
-- create or replace, with its comment), then
--   drop function auth_hooks.is_new_school_email(text);
--   delete from supabase_migrations.schema_migrations where version = '20261130100000';
-- Check that the delete says DELETE 1 (0 means the history row still has
-- another version: find it by name), and that the gate's md5 is
-- 8a0d16a7d7027252def84901f0e24555 again:
--   select md5(pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure));
-- The database then lets any address sign up again whenever sign-up is open.
-- The page and the server keep their own checks.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  fp text;
begin
  if to_regclass('public.signup_allowlist') is null then
    raise exception 'school-email-only: public.signup_allowlist is missing';
  end if;
  select md5(pg_get_functiondef('auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure)) into fp;
  if fp is distinct from '8a0d16a7d7027252def84901f0e24555' then
    raise exception 'school-email-only: hook_waitlist_gate drifted (md5 %); re-read it before replacing it',
      coalesce(fp, '(missing)');
  end if;
end $$;

-- 2. THE ADDRESS RULE --------------------------------------------------------------
-- The same rule as newSchoolEmailSystem in src/lib/auth/new-school-email.ts.
-- Plain visible ASCII first, under the "C" collation, so lower() and the
-- letter ranges can't treat a look-alike letter as an English one whatever
-- the database's own language is. Null and empty are false.
create function auth_hooks.is_new_school_email(p_email text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    p_email collate "C" ~ '^[!-~]+$'
    and (
      -- IU usernames: 3 to 8 letters or numbers, a letter first.
      lower(p_email collate "C") ~ '^[a-z][a-z0-9]{2,7}@iu[.]edu$'
      -- Purdue: letters and numbers, with single dots, underscores or hyphens between them.
      or lower(p_email collate "C") ~ '^[a-z0-9]+([._-][a-z0-9]+)*@purdue[.]edu$'
    )
    and length(split_part(p_email, '@', 1)) <= 64
    -- RFC 2142's role mailboxes, and a list's own admin mailbox (its section 6).
    and split_part(lower(p_email collate "C"), '@', 1) not in (
      'abuse', 'ftp', 'hostmaster', 'info', 'marketing',
      'news', 'noc', 'postmaster', 'sales', 'security',
      'support', 'usenet', 'uucp', 'webmaster', 'www'
    )
    and split_part(lower(p_email collate "C"), '@', 1) !~ '-request$',
    false)
$$;
revoke all on function auth_hooks.is_new_school_email(text)
  from public, anon, authenticated, service_role, supabase_auth_admin;

comment on function auth_hooks.is_new_school_email(text) is
  'May a NEW account use this address? The same rule as src/lib/auth/new-school-email.ts (20261130100000). Never asked about an account that exists.';

-- 3. THE GATE, SCHOOL EMAIL FIRST ------------------------------------------------------
-- 20261029100000's body; new: the "School email only" step.
create or replace function auth_hooks.hook_waitlist_gate(event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user     jsonb := coalesce(event -> 'user', '{}'::jsonb);
  v_meta     jsonb;
  v_email    text;
  v_code     text;
  v_hash     text;
  v_club     text;
  v_club_why text;
  v_host     text;
  v_taken    bigint;
  r          record;
  mc         record;
  refuse     constant text := '{"error":{"http_code":403,"message":""}}';
begin
  -- Only Supabase Auth runs the gate. Unreachable over REST anyway (the
  -- schema); this is the second lock.
  if current_setting('role', true) in ('anon', 'authenticated', 'service_role') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  v_meta := case when jsonb_typeof(v_user -> 'user_metadata') = 'object'
                 then v_user -> 'user_metadata' else '{}'::jsonb end;
  v_email := lower(btrim(coalesce(v_user ->> 'email', '')));

  -- School email only (20261130100000). Before every other step, so a
  -- sign-up refused here takes no club place, claims no access code and
  -- counts toward no shared code. It reads the address as Auth sent it. The
  -- allowlist (review and team accounts) is the only way past.
  if not auth_hooks.is_new_school_email(v_user ->> 'email')
     and not (v_email <> '' and exists (
           select 1 from public.signup_allowlist a where a.email = v_email)) then
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:school_email_only] Use your IU or Purdue school email to sign up.'::text));
  end if;

  -- 0. A club link (20261021120000): a setup link or a members' link lets a
  -- school address in on its own terms, open or closed. Asked even when
  -- sign-up is open, so the place it takes tells the app, after onboarding,
  -- which club the person came for. Anything but 'ok' goes on as before; a
  -- failure inside the claim is only a WARNING and counts as no.
  v_club := case when jsonb_typeof(v_meta -> 'club_code') = 'string'
                 then btrim(v_meta ->> 'club_code') end;
  if v_club is not null and v_club <> '' and v_email <> '' then
    begin
      v_club_why := auth_hooks.club_link_claim(v_club, v_email);
    exception when others then
      raise warning 'hook_waitlist_gate: club link step skipped (%: %)', sqlstate, sqlerrm;
      v_club_why := 'invalid';
    end;
    if v_club_why = 'ok' then
      return '{}'::jsonb;
    end if;
  end if;

  -- 1. Open for everyone (the probe can only make it stricter).
  if coalesce(v_meta ->> 'vibe_gate_probe', '') <> 'true' and public.signup_is_open() then
    return '{}'::jsonb;
  end if;

  -- 2. Always-allowed addresses.
  if v_email <> '' and exists (select 1 from public.signup_allowlist a where a.email = v_email) then
    return '{}'::jsonb;
  end if;

  -- 3. A code is needed (and an address to claim it for). A sign-up that
  -- came through a club link that said no hears why in the link's words.
  v_code := case when jsonb_typeof(v_meta -> 'access_code') = 'string'
                 then btrim(v_meta ->> 'access_code') end;
  if v_code is null or v_code = '' or v_email = '' then
    if v_club_why is not null then
      return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
        case v_club_why
          when 'used' then '[vibe:club_link_used] That setup link has already been used.'
          when 'expired' then '[vibe:club_link_expired] That club link has ended.'
          when 'off' then '[vibe:club_link_off] That club link is turned off.'
          when 'full' then '[vibe:club_link_full] That club link is full.'
          when 'in_use' then '[vibe:club_link_in_use] That setup link is being used with a different email right now.'
          when 'school_email' then '[vibe:club_link_school_email] Club links need a school email.'
          else '[vibe:club_link_invalid] That club link is not one we know.'
        end));
    end if;
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:access_code_required] Vibe is opening in waves. Enter the access code from your invite email.'::text));
  end if;
  v_hash := public.waitlist_code_hash(v_code);
  if v_hash is null then
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:access_code_invalid] That access code is not one we know.'::text));
  end if;

  -- 4. Claim it for this address, in one statement. A claim older than 15
  -- minutes passes to another address only when the first address never got
  -- an account (creating it failed after this hook said yes).
  update public.waitlist w
     set code_claimed_email = v_email,
         code_claimed_at    = now(),
         updated_at         = now()
   where w.code_hash = v_hash
     and w.redeemed_at is null
     and w.code_expires_at > now()
     and (w.code_claimed_email is null
          or w.code_claimed_email = v_email
          or (w.code_claimed_at < now() - interval '15 minutes'
              and not exists (select 1 from auth.users u
                               where lower(u.email) = w.code_claimed_email)));
  if found then
    return '{}'::jsonb;
  end if;

  -- 4b. A shared code (20261029100000): one code a founder hands out, good
  -- for school addresses until its cap or its end. A place is an account
  -- holding the code's hash, confirmed or under a day old; the row keeps
  -- only a tally of yeses. The school rule is the club links' (iu.edu,
  -- purdue.edu or a subdomain).
  select m.id, m.max_uses, m.expires_at, m.off_at into mc
    from public.signup_master_codes m where m.code_hash = v_hash
     for update;
  if found then
    if mc.off_at is not null or mc.expires_at <= now() then
      return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
        '[vibe:access_code_invalid] That access code is not one we know.'::text));
    end if;
    v_host := split_part(v_email, '@', 2);
    if v_email !~ '^[^@[:space:]]+@[a-z0-9.-]+$'
       or not (v_host in ('iu.edu', 'purdue.edu')
               or v_host like '%.iu.edu' or v_host like '%.purdue.edu') then
      return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
        '[vibe:access_code_school_email] That access code needs a school email.'::text));
    end if;
    select count(*) into v_taken
      from auth.users u
     where u.raw_user_meta_data ->> 'access_code_hash' = v_hash
       and (u.email_confirmed_at is not null
            or u.created_at > now() - interval '1 day');
    if v_taken >= mc.max_uses then
      return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
        '[vibe:access_code_full] That access code has been used as many times as it can be.'::text));
    end if;
    update public.signup_master_codes m
       set approvals = m.approvals + 1
     where m.id = mc.id;
    return '{}'::jsonb;
  end if;

  -- 5. Why not.
  select w.redeemed_at, w.code_expires_at, w.code_claimed_email into r
    from public.waitlist w where w.code_hash = v_hash;
  if not found then
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:access_code_invalid] That access code is not one we know.'::text));
  end if;
  -- An account already exists for the address that claimed it: as good as used.
  if r.redeemed_at is not null
     or exists (select 1 from auth.users u where lower(u.email) = r.code_claimed_email) then
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:access_code_used] That access code has already been used to make an account.'::text));
  end if;
  if r.code_expires_at <= now() then
    return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
      '[vibe:access_code_expired] That access code has expired.'::text));
  end if;
  return jsonb_set(refuse::jsonb, '{error,message}', to_jsonb(
    '[vibe:access_code_in_use] That access code is being used with a different email right now.'::text));
end;
$$;

comment on function auth_hooks.hook_waitlist_gate(jsonb) is
  'Supabase Auth before-user-created hook: a school email (or the allowlist), then a club link, signup_open, the allowlist, a valid access code, or a shared code.';

-- 4. POST-CHECK (by behaviour; nothing it makes is kept) ----------------------------------
do $$
declare
  bad   text := '';
  f     regprocedure := 'auth_hooks.hook_waitlist_gate(jsonb)'::regprocedure;
  rule  regprocedure := 'auth_hooks.is_new_school_email(text)'::regprocedure;
  -- new-school-email.cases.json, word for word: [address, allowed, what it checks].
  cases constant jsonb := $cases$[
  ["demo@iu.edu", true, "IU username, 4 letters"],
  ["abc@iu.edu", true, "IU username, shortest (3)"],
  ["abcdefgh@iu.edu", true, "IU username, longest (8)"],
  ["demo1234@iu.edu", true, "IU username, letters then numbers"],
  ["d1e2m3o4@iu.edu", true, "IU username, letters and numbers mixed"],
  ["Demo@IU.edu", true, "capital letters"],
  ["demo@purdue.edu", true, "Purdue username"],
  ["d@purdue.edu", true, "Purdue, one letter"],
  ["7demo@purdue.edu", true, "Purdue, starts with a number"],
  ["demo.person@purdue.edu", true, "Purdue, one dot between words"],
  ["demo_person@purdue.edu", true, "Purdue, one underscore between words"],
  ["demo-person@purdue.edu", true, "Purdue, one hyphen between words"],
  ["demo.q_person-9@purdue.edu", true, "Purdue, several single separators"],
  ["DEMO.Person@Purdue.EDU", true, "Purdue, capital letters"],
  ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@purdue.edu", true, "Purdue, longest name (64)"],
  ["ab@iu.edu", false, "IU username too short (2)"],
  ["abcdefghi@iu.edu", false, "IU username too long (9)"],
  ["1demo@iu.edu", false, "IU username starts with a number"],
  ["de-mo@iu.edu", false, "IU username with a hyphen"],
  ["de.mo@iu.edu", false, "IU username with a dot"],
  ["de_mo@iu.edu", false, "IU username with an underscore"],
  ["demo+tag@iu.edu", false, "+tag, IU"],
  ["demo+tag@purdue.edu", false, "+tag, Purdue"],
  ["demo@sub.iu.edu", false, "subdomain, IU"],
  ["demo@sub.purdue.edu", false, "subdomain, Purdue"],
  ["demo@a.b.purdue.edu", false, "deeper subdomain"],
  ["demo@iupui.edu", false, "retired IU domain"],
  ["demo@indiana.edu", false, "another retired IU domain"],
  ["demo@pnw.edu", false, "a Purdue campus domain that isn't open"],
  ["demo@example.com", false, "personal address"],
  ["demo@example.edu", false, "another school"],
  ["demo@notiu.edu", false, "domain that only ends like IU's"],
  ["demo@iu.edu.example.com", false, "domain that only starts like IU's"],
  ["demo@iu.edu@example.com", false, "two @ signs, school first"],
  ["demo@example.com@iu.edu", false, "two @ signs, school last"],
  ["demo@iuxedu", false, "the dot is a real dot, IU"],
  ["demo@purduexedu", false, "the dot is a real dot, Purdue"],
  ["demo@iu.edu.", false, "dot after the domain"],
  ["demo@", false, "no domain"],
  ["@iu.edu", false, "no name"],
  ["iu.edu", false, "no @"],
  ["", false, "empty"],
  ["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa@purdue.edu", false, "Purdue, name too long (65)"],
  [".demo@purdue.edu", false, "Purdue, starts with a dot"],
  ["demo.@purdue.edu", false, "Purdue, ends with a dot"],
  ["-demo@purdue.edu", false, "Purdue, starts with a hyphen"],
  ["demo_@purdue.edu", false, "Purdue, ends with an underscore"],
  ["demo..person@purdue.edu", false, "Purdue, two dots in a row"],
  ["demo._person@purdue.edu", false, "Purdue, two separators in a row"],
  [" demo@iu.edu", false, "space before"],
  ["demo@iu.edu ", false, "space after"],
  ["de mo@iu.edu", false, "space inside"],
  ["demo@ iu.edu", false, "space after the @"],
  ["demo\t@iu.edu", false, "tab"],
  ["demo@iu.edu\n", false, "line break after"],
  ["demo@example.com\ndemo@iu.edu", false, "line break between two addresses"],
  ["demo@iu.edu\r\nx: y", false, "carriage return and a second line"],
  ["\"demo\"@iu.edu", false, "quoted name"],
  ["\"de mo\"@purdue.edu", false, "quoted name with a space"],
  ["demo(note)@iu.edu", false, "comment"],
  ["demo@iu.edu(note)", false, "comment after the domain"],
  ["<demo@iu.edu>", false, "angle brackets"],
  ["Demo <demo@iu.edu>", false, "display name"],
  ["demo@iu.edu,x@iu.edu", false, "two addresses, comma"],
  ["demo@iu.edu;x@iu.edu", false, "two addresses, semicolon"],
  ["demo%example.com@purdue.edu", false, "percent sign"],
  ["demo!x@purdue.edu", false, "exclamation mark"],
  ["demo=40@purdue.edu", false, "equals sign"],
  ["=?utf-8?q?demo?=@iu.edu", false, "encoded word, IU"],
  ["=?utf-8?q?demo?=@purdue.edu", false, "encoded word, Purdue"],
  ["demo\\@purdue.edu", false, "backslash"],
  ["demo'x@purdue.edu", false, "apostrophe"],
  ["d\u0435mo@iu.edu", false, "Cyrillic letter that looks like e"],
  ["demo\u212a@iu.edu", false, "Kelvin sign, which lowercases to k"],
  ["demo\u017f@purdue.edu", false, "long s, which can match s when case is ignored"],
  ["d\u00e9mo@purdue.edu", false, "accented letter"],
  ["demo\uff11@purdue.edu", false, "full-width number"],
  ["de\u200bmo@iu.edu", false, "zero-width space"],
  ["demo@iu.edu\u200b", false, "zero-width space after the domain"],
  ["\ufeffdemo@iu.edu", false, "byte order mark"],
  ["demo\u00a0@iu.edu", false, "non-breaking space"],
  ["\u202edemo@iu.edu", false, "right-to-left mark"],
  ["demo@\u0131u.edu", false, "dotless i in the domain"],
  ["demo@i\u00fc.edu", false, "accented letter in the domain"],
  ["demo@xn--iu-abc.edu", false, "punycode domain"],
  ["demo\u007f@iu.edu", false, "delete character"],
  ["abuse@iu.edu", false, "role name, IU"],
  ["Support@IU.edu", false, "role name, capital letters"],
  ["postmaster@purdue.edu", false, "role name, Purdue"],
  ["www@purdue.edu", false, "short role name"],
  ["demo-request@purdue.edu", false, "role name ending"],
  ["infodemo@iu.edu", true, "a name that only starts with a role name"],
  ["newsdemo@purdue.edu", true, "another one"]
]$cases$;
  c     jsonb;
  role_name text;
  got   jsonb;
  probe constant jsonb := '{"vibe_gate_probe": true}';
  access_code constant text := 'VIBE-TEST-SCH1';
  shared_code constant text := 'VIBE-TEST-SCH2';
  club_code   constant text := 'TESTSCH00NEWGATE';
  wl_id  uuid;
  mc_id  uuid;
  cl_id  uuid;
  addr   text;
  meta   jsonb;
begin
  -- Grants: Auth still reaches the gate, PUBLIC doesn't; only the owner runs the rule.
  if not has_function_privilege('supabase_auth_admin', f, 'execute') then
    bad := bad || ' supabase_auth_admin cannot execute the hook;';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f and a.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE on the hook;';
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = f) then
    bad := bad || ' the hook is no longer SECURITY DEFINER;';
  end if;
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'supabase_auth_admin'] loop
    if has_function_privilege(role_name, rule, 'execute') then
      bad := bad || format(' %s can execute the address rule;', role_name);
    end if;
  end loop;
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if has_schema_privilege(role_name, 'auth_hooks', 'usage') then
      bad := bad || format(' %s has USAGE on auth_hooks;', role_name);
    end if;
  end loop;

  -- The shared table. A failure names the check, never the address.
  if jsonb_array_length(cases) < 90 then
    bad := bad || ' the shared table is short;';
  end if;
  for c in select * from jsonb_array_elements(cases) loop
    if auth_hooks.is_new_school_email(c ->> 0) is distinct from (c ->> 1)::boolean then
      bad := bad || format(' rule: "%s" should be %s;', c ->> 2, c ->> 1);
    end if;
  end loop;
  if auth_hooks.is_new_school_email(null) is distinct from false then
    bad := bad || ' rule: null should be false;';
  end if;

  -- No address, or one that isn't text: refused, not let in.
  foreach got in array array[
    auth_hooks.hook_waitlist_gate('{}'),
    auth_hooks.hook_waitlist_gate('{"user":{"email":null}}'),
    auth_hooks.hook_waitlist_gate('{"user":{"email":""}}'),
    auth_hooks.hook_waitlist_gate('{"user":{"phone":"15555550100"}}')
  ] loop
    if coalesce(got #>> '{error,message}', '') not like '[vibe:school_email_only]%'
       or (got #>> '{error,http_code}') is distinct from '403' then
      bad := bad || format(' a sign-up with no address gave %s;', got);
    end if;
  end loop;

  -- Every way in, with rows that are rolled back at the end of this block.
  begin
    insert into public.waitlist (email, email_key, origin, name, confirmed_at,
                                 code_hash, code_issued_at, code_expires_at)
    values ('post-check@iu.edu', 'post-check@iu.edu', 'founder', 'Post Check', now(),
            public.waitlist_code_hash(access_code), now(), now() + interval '1 hour')
    returning id into wl_id;
    insert into public.signup_master_codes (code_hash, label, max_uses, expires_at)
    values (public.waitlist_code_hash(shared_code), 'post-check', 5, now() + interval '1 hour')
    returning id into mc_id;
    insert into public.club_links (kind, code_hash, club_name, club_handle, max_signups, expires_at)
    values ('setup', public.club_link_hash(club_code), 'Post Check', 'post-check-club', 1, now() + interval '1 hour')
    returning id into cl_id;
    insert into public.signup_allowlist (email, reason)
    values ('post-check-allowed@example.test', 'manual');

    -- Refused on every path, whatever the switch says, and nothing is claimed.
    foreach addr in array array['post-check@example.test', 'demo+tag@iu.edu', 'demo@sub.purdue.edu', 'DEMO+Tag@IU.edu'] loop
      foreach meta in array array[
        '{}'::jsonb,
        probe,
        jsonb_build_object('access_code', access_code),
        probe || jsonb_build_object('access_code', access_code),
        jsonb_build_object('access_code', shared_code),
        probe || jsonb_build_object('access_code', shared_code),
        jsonb_build_object('club_code', club_code),
        probe || jsonb_build_object('club_code', club_code),
        probe || jsonb_build_object('club_code', club_code, 'access_code', access_code)
      ] loop
        got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user',
          jsonb_build_object('email', addr, 'user_metadata', meta)));
        if coalesce(got #>> '{error,message}', '') not like '[vibe:school_email_only]%'
           or (got #>> '{error,http_code}') is distinct from '403' then
          bad := bad || format(' a refused address (%s) got %s;',
            (select coalesce(string_agg(k, '+' order by k), 'nothing') from jsonb_object_keys(meta) k), got);
        end if;
      end loop;
    end loop;
    if exists (select 1 from public.waitlist w where w.id = wl_id and w.code_claimed_email is not null) then
      bad := bad || ' a refused sign-up claimed an access code;';
    end if;
    if (select m.approvals from public.signup_master_codes m where m.id = mc_id) <> 0 then
      bad := bad || ' a refused sign-up counted toward a shared code;';
    end if;
    if exists (select 1 from public.club_link_uses u where u.link_id = cl_id) then
      bad := bad || ' a refused sign-up took a club place;';
    end if;

    -- The allowlist: in with no code, open or closed, any capitals, claiming nothing.
    foreach meta in array array['{}'::jsonb, probe, probe || jsonb_build_object('access_code', access_code)] loop
      got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user',
        jsonb_build_object('email', 'Post-Check-Allowed@example.test', 'user_metadata', meta)));
      if got is distinct from '{}'::jsonb then
        bad := bad || format(' an allowlisted address was refused (%s);', got);
      end if;
    end loop;
    if exists (select 1 from public.waitlist w where w.id = wl_id and w.code_claimed_email is not null) then
      bad := bad || ' an allowlisted address claimed an access code;';
    end if;

    -- A school address, as before: the switch decides with no code; the
    -- probe acts closed; each kind of code lets it in.
    got := auth_hooks.hook_waitlist_gate('{"user":{"email":"demo1@iu.edu","user_metadata":{}}}');
    if public.signup_is_open() then
      if got is distinct from '{}'::jsonb then
        bad := bad || format(' open: a school address was refused (%s);', got);
      end if;
    elsif coalesce(got #>> '{error,message}', '') not like '[vibe:access_code_required]%' then
      bad := bad || format(' closed: a school address with no code gave %s;', got);
    end if;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user',
      jsonb_build_object('email', 'demo1@iu.edu', 'user_metadata', probe)));
    if coalesce(got #>> '{error,message}', '') not like '[vibe:access_code_required]%' then
      bad := bad || format(' the probe with no code gave %s;', got);
    end if;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'demo2@iu.edu', 'user_metadata', probe || jsonb_build_object('access_code', access_code))));
    if got is distinct from '{}'::jsonb
       or (select w.code_claimed_email from public.waitlist w where w.id = wl_id) is distinct from 'demo2@iu.edu' then
      bad := bad || format(' an access code did not let a school address in and claim it (%s);', got);
    end if;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'demo.three@purdue.edu', 'user_metadata', probe || jsonb_build_object('access_code', shared_code))));
    if got is distinct from '{}'::jsonb
       or (select m.approvals from public.signup_master_codes m where m.id = mc_id) <> 1 then
      bad := bad || format(' a shared code did not let a school address in and count it once (%s);', got);
    end if;
    got := auth_hooks.hook_waitlist_gate(jsonb_build_object('user', jsonb_build_object(
      'email', 'demo4@iu.edu', 'user_metadata', probe || jsonb_build_object('club_code', club_code))));
    if got is distinct from '{}'::jsonb
       or (select count(*) from public.club_link_uses u
            where u.link_id = cl_id and u.claimed_email = 'demo4@iu.edu') <> 1 then
      bad := bad || format(' a club link did not let a school address in and hold its place (%s);', got);
    end if;

    raise exception using errcode = 'VB001', message = 'school-email-only: undo the test rows';
  exception when sqlstate 'VB001' then
    null;
  end;

  if bad <> '' then
    raise exception 'school-email-only post-check failed:%', bad;
  end if;
  if exists (select 1 from public.waitlist where email = 'post-check@iu.edu')
     or exists (select 1 from public.signup_allowlist where email = 'post-check-allowed@example.test')
     or exists (select 1 from public.signup_master_codes where label = 'post-check')
     or exists (select 1 from public.club_links where club_handle = 'post-check-club') then
    raise exception 'school-email-only: a test row was left behind';
  end if;
  raise notice 'school-email-only: hook_waitlist_gate md5 is now %; is_new_school_email md5 is %',
    md5(pg_get_functiondef(f)), md5(pg_get_functiondef(rule));
end $$;

notify pgrst, 'reload schema';

commit;

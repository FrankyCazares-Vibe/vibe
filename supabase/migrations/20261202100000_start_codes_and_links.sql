-- ---------------------------------------------------------------------------
-- 20261202100000_start_codes_and_links.sql
--
-- PLAIN ENGLISH
-- The quick start (POST /api/auth/start, join first, verify later) takes an
-- invite code, a shared code or a club link, the way the old sign-up form
-- did. Supabase's admin API makes these accounts, and it skips the sign-up
-- gate (auth_hooks.hook_waitlist_gate), so the server asks these two
-- functions instead. They follow the gate's own rules. What changes is WHO
-- holds a place: the new account itself (its id and its random sign-in ID),
-- never the email someone typed.
--
--   1. public.start_claim(p_user, p_access_code, p_club_code, p_probe):
--      the gate's question for an account POST /api/auth/start made a moment
--      ago. Answers {"ok":true,"via":"club"|"open"|"code"|"shared"} or
--      {"ok":false,"why":...}, with the gate's reasons (club_link_full,
--      access_code_used, access_code_full, ...).
--        a club link first: its place is taken for the account, under a row
--          lock on the link, with the link's own limits and give-backs;
--        then an open sign-up lets everyone in (an invite code is still
--          marked used by this account when nobody claimed it, as today);
--        then, closed, an invite code is claimed AND marked used by this
--          account in one statement;
--        or a shared code: its places are counted in one place for every
--          way in, public.signup_code_uses, the same count the sign-up
--          gate uses. public.signup_code_claim takes a place for this
--          account under the code's row lock, so two sign-ups at once (the
--          quick start, the old form, or both) can't take the last place
--          twice, and asking again for the same account is still one place.
--          The account never carries the code: nothing else counts it.
--      p_probe makes it act closed (the dev-only ?signup=closed); it can
--      only make it stricter. For a shared code a probe only checks: it
--      asks the same claim, then takes it back, so it never holds a place.
--   2. public.start_release(p_user): undoes what start_claim did for an
--      account that is about to be deleted because a later step failed: its
--      club places go, an invite code it used is free again, and its
--      shared-code place goes back. (Deleting the account alone would delete
--      the invite's whole waitlist entry, and would keep the shared-code
--      place, so the server calls this first.) Deleting an account any other
--      way still keeps its shared-code place.
--
-- Both take only accounts with a sign-in ID ("<32 hex>@signin.vibe.invalid",
-- src/lib/auth/signin-id.ts). Service role only: anon and authenticated are
-- refused inside (the standing rule of 20260922090000: no REVOKE on a
-- function reachable over REST). Nothing else changes: the gate, the club
-- link functions and the old sign-up form work as they did.
--
-- SHARED CODES NEED 20261202120000. That file makes public.signup_code_uses
-- and public.signup_code_claim. Until it is applied, the quick start can't
-- take a shared code and answers "unavailable" (the server says try again),
-- and the undo has no shared-code place to give back. Its post-check tests
-- the shared-code step from end to end.
--
-- ORDER: this file, then 20261202110000 and 20261202120000, then the app.
-- Until the app calls them, nothing calls them. Safe to apply twice: each
-- function is replaced only when it is still the one this file made
-- (fingerprints below).
--
-- ROLLBACK (after the app stops calling them):
--   drop function public.start_claim(uuid, text, text, boolean);
--   drop function public.start_release(uuid);
--   delete from supabase_migrations.schema_migrations where version = '20261202100000';
--   notify pgrst, 'reload schema';
-- Accounts already made keep their places and codes.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  claim   regprocedure := to_regprocedure('public.start_claim(uuid,text,text,boolean)');
  release regprocedure := to_regprocedure('public.start_release(uuid)');
begin
  if to_regclass('public.typed_school_emails') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'users' and column_name = 'open_access') then
    raise exception 'start-claims: apply 20261201100000_join_first.sql first';
  end if;
  if to_regclass('public.club_link_uses') is null
     or to_regclass('public.signup_master_codes') is null
     or to_regprocedure('public.waitlist_code_hash(text)') is null
     or to_regprocedure('public.club_link_hash(text)') is null
     or to_regprocedure('public.signup_is_open()') is null then
    raise exception 'start-claims: the waitlist, shared code or club link files are missing';
  end if;
  -- A second run replaces only what this file made.
  if claim is not null and md5(pg_get_functiondef(claim)) is distinct from '3ce47e0048cbfcfa919428ddadd18235' then
    raise exception 'start-claims: public.start_claim was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(claim));
  end if;
  if release is not null and md5(pg_get_functiondef(release)) is distinct from '0a13b38c795bce3d97ac85c9aaf999a6' then
    raise exception 'start-claims: public.start_release was changed (md5 %); read it before replacing it',
      md5(pg_get_functiondef(release));
  end if;
end $$;

-- 2. THE CLAIM ------------------------------------------------------------------
create or replace function public.start_claim(
  p_user uuid, p_access_code text, p_club_code text, p_probe boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sid   text;
  v_open  boolean;
  v_club  text := nullif(btrim(coalesce(p_club_code, '')), '');
  v_code  text := nullif(btrim(coalesce(p_access_code, '')), '');
  v_why   text;
  v_hash  text;
  v_said  text;
  n       integer;
  l       public.club_links%rowtype;
  r       record;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The account POST /api/auth/start made a moment ago, with its sign-in ID.
  select lower(u.email) into v_sid
    from auth.users u where u.id = p_user;
  if not found or coalesce(v_sid, '') !~ '^[0-9a-f]{32}@signin[.]vibe[.]invalid$'
     or not exists (select 1 from public.users pu where pu.id = p_user) then
    return jsonb_build_object('ok', false, 'why', 'account');
  end if;

  -- The probe can only make it stricter.
  v_open := not coalesce(p_probe, false) and public.signup_is_open();

  -- 1. A club link: the gate's step 0 (club_link_claim, 20261021110000), with
  -- the place held by this account instead of an address. The typed school
  -- email was checked by the server; nothing here reads it.
  if v_club is not null then
    v_hash := public.club_link_hash(v_club);
    if v_hash is null then
      v_why := 'invalid';
    else
      select * into l from public.club_links k where k.code_hash = v_hash for update;
      if not found then
        v_why := 'invalid';
      elsif l.off_at is not null then
        v_why := 'off';
      elsif l.kind = 'setup' and l.used_at is not null then
        v_why := 'used';
      elsif l.expires_at <= now() then
        v_why := 'expired';
      elsif l.kind = 'members' and not exists (
              select 1 from public.orgs o
               where o.id = l.org_id and o.verified and o.hidden_at is null) then
        v_why := 'off';
      elsif exists (select 1 from public.club_link_uses u
                     where u.link_id = l.id and u.user_id = p_user and u.claimed_at is not null) then
        -- Asked again for the same account: its place is already held.
        v_why := 'ok';
      else
        -- Places given back, as the gate gives them back.
        delete from public.club_link_uses u
         where u.link_id = l.id
           and u.user_id is null
           and u.claimed_email is not null
           and ((u.claimed_at < now() - interval '15 minutes'
                 and not exists (select 1 from auth.users au
                                  where lower(au.email) = u.claimed_email
                                    and (au.email_confirmed_at is not null
                                         or au.created_at > now() - interval '24 hours')))
                or u.claimed_at < now() - interval '30 days');
        select count(*) into n
          from public.club_link_uses u
         where u.link_id = l.id and u.claimed_at is not null;
        if n >= l.max_signups then
          if l.kind = 'members' then
            v_why := 'full';
          elsif exists (select 1 from public.club_link_uses u
                         where u.link_id = l.id
                           and (u.user_id is not null
                                or exists (select 1 from auth.users au
                                            where lower(au.email) = u.claimed_email
                                              and au.email_confirmed_at is not null))) then
            v_why := 'used';
          else
            v_why := 'in_use';
          end if;
        else
          insert into public.club_link_uses (link_id, user_id, claimed_at)
          values (l.id, p_user, now());
          v_why := 'ok';
        end if;
      end if;
    end if;
    if v_why = 'ok' then
      return jsonb_build_object('ok', true, 'via', 'club');
    end if;
  end if;

  -- 2. Open for everyone. An invite code nobody claimed is marked used by
  -- this account, as handle_new_user does on an open sign-up.
  if v_open then
    if v_code is not null and public.waitlist_code_hash(v_code) is not null then
      update public.waitlist w
         set redeemed_at = now(), redeemed_user_id = p_user,
             code_claimed_email = v_sid, code_claimed_at = now(), updated_at = now()
       where w.code_hash = public.waitlist_code_hash(v_code)
         and w.redeemed_at is null
         and w.code_claimed_email is null;
    end if;
    return jsonb_build_object('ok', true, 'via', 'open')
      || case when v_why is null then '{}'::jsonb else jsonb_build_object('club', v_why) end;
  end if;

  -- 3. Closed: a code is needed. A club link that said no says why.
  if v_code is null then
    return jsonb_build_object('ok', false, 'why',
      case when v_why is not null then 'club_link_' || v_why else 'access_code_required' end);
  end if;
  v_hash := public.waitlist_code_hash(v_code);
  if v_hash is null then
    return jsonb_build_object('ok', false, 'why', 'access_code_invalid');
  end if;

  -- 4. An invite code: claimed for this account and marked used by it, in
  -- one statement. A claim older than 15 minutes passes on only when nobody
  -- has an account with the address that claimed it (the gate's rule).
  update public.waitlist w
     set code_claimed_email = v_sid,
         code_claimed_at    = now(),
         redeemed_at        = coalesce(w.redeemed_at, now()),
         redeemed_user_id   = p_user,
         updated_at         = now()
   where w.code_hash = v_hash
     and (w.redeemed_user_id = p_user
          or (w.redeemed_at is null
              and w.code_expires_at > now()
              and (w.code_claimed_email is null
                   or w.code_claimed_email = v_sid
                   or (w.code_claimed_at < now() - interval '15 minutes'
                       and not exists (select 1 from auth.users u
                                        where lower(u.email) = w.code_claimed_email)))));
  if found then
    return jsonb_build_object('ok', true, 'via', 'code');
  end if;

  -- 4b. A shared code (20261029100000). Its places are counted where the
  -- sign-up gate counts them (public.signup_code_uses), and
  -- public.signup_code_claim takes one for this account under the code's
  -- row lock: 'ok' (also when this account already holds one), 'full', or
  -- 'invalid' (turned off or ended), with nothing written unless 'ok'. Both
  -- come from 20261202120000; before it, a shared code can't be taken here.
  -- A probe asks the same claim and then takes it back: it only checks.
  if exists (select 1 from public.signup_master_codes m where m.code_hash = v_hash) then
    if to_regprocedure('public.signup_code_claim(text,uuid)') is null then
      return jsonb_build_object('ok', false, 'why', 'unavailable');
    end if;
    if coalesce(p_probe, false) then
      begin
        v_said := public.signup_code_claim(v_code, p_user);
        raise exception using errcode = 'VB003', message = 'start_claim: a probe keeps nothing';
      exception when sqlstate 'VB003' then
        null;
      end;
    else
      v_said := public.signup_code_claim(v_code, p_user);
    end if;
    if v_said = 'ok' then
      return jsonb_build_object('ok', true, 'via', 'shared');
    elsif v_said = 'full' then
      return jsonb_build_object('ok', false, 'why', 'access_code_full');
    end if;
    return jsonb_build_object('ok', false, 'why', 'access_code_invalid');
  end if;

  -- 5. Why not (the gate's step 5).
  select w.redeemed_at, w.code_expires_at, w.code_claimed_email into r
    from public.waitlist w where w.code_hash = v_hash;
  if not found then
    return jsonb_build_object('ok', false, 'why', 'access_code_invalid');
  end if;
  if r.redeemed_at is not null
     or exists (select 1 from auth.users u where lower(u.email) = r.code_claimed_email) then
    return jsonb_build_object('ok', false, 'why', 'access_code_used');
  end if;
  if r.code_expires_at <= now() then
    return jsonb_build_object('ok', false, 'why', 'access_code_expired');
  end if;
  return jsonb_build_object('ok', false, 'why', 'access_code_in_use');
end;
$$;

comment on function public.start_claim(uuid, text, text, boolean) is
  'The quick start''s sign-up gate (20261202100000): a club link, open sign-up, an invite code or a shared code '
  '(through public.signup_code_claim), held by the new account (never a typed email). Service role only.';

-- 3. THE UNDO ------------------------------------------------------------------
create or replace function public.start_release(p_user uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_sid text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select lower(u.email) into v_sid from auth.users u where u.id = p_user;
  if not found or coalesce(v_sid, '') !~ '^[0-9a-f]{32}@signin[.]vibe[.]invalid$' then
    return;
  end if;
  -- Club places this account took and hasn't used to make or join a club.
  delete from public.club_link_uses x where x.user_id = p_user and x.joined_at is null;
  -- An invite code it used: free again, before the account's deletion
  -- would take the whole waitlist entry with it (waitlist_forget_user).
  update public.waitlist w
     set redeemed_at = null, redeemed_user_id = null,
         code_claimed_email = null, code_claimed_at = null, updated_at = now()
   where w.redeemed_user_id = p_user and w.code_claimed_email = v_sid;
  -- A shared-code place it took goes back, and the code's tally of yeses
  -- with it. (Deleting an account any other way keeps its place.) The table
  -- comes from 20261202120000; before it, no place was ever taken here.
  if to_regclass('public.signup_code_uses') is not null then
    with gone as (
      delete from public.signup_code_uses x where x.user_id = p_user returning x.code_id)
    update public.signup_master_codes m
       set approvals = greatest(m.approvals - 1, 0)
     where m.id in (select g.code_id from gone g);
  end if;
end;
$$;

comment on function public.start_release(uuid) is
  'Undoes start_claim for an account the quick start is about to delete, shared-code place included (20261202100000). Service role only.';

-- 4. GRANTS (the standing rule's shape) ---------------------------------------------
revoke all on function public.start_claim(uuid, text, text, boolean) from public;
revoke all on function public.start_release(uuid) from public;
grant execute on function public.start_claim(uuid, text, text, boolean) to anon, authenticated, service_role;
grant execute on function public.start_release(uuid) to anon, authenticated, service_role;

-- 5. POST-CHECK (by behaviour; every test row is rolled back) ----------------------------
do $$
declare
  bad     text := '';
  claim   regprocedure := 'public.start_claim(uuid,text,text,boolean)'::regprocedure;
  release regprocedure := 'public.start_release(uuid)'::regprocedure;
  -- Random codes, so the test rows can never meet a real code.
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  raw     bytea := extensions.gen_random_bytes(48);
  invite  text := 'VIBE-' || (select string_agg(substr(alphabet, 1 + get_byte(raw, i) % 32, 1), '' order by i) from generate_series(0, 7) i);
  shared  text := 'VIBE-' || (select string_agg(substr(alphabet, 1 + get_byte(raw, i) % 32, 1), '' order by i) from generate_series(8, 15) i);
  members text := (select string_agg(substr(alphabet, 1 + get_byte(raw, i) % 32, 1), '' order by i) from generate_series(16, 31) i);
  setup   text := (select string_agg(substr(alphabet, 1 + get_byte(raw, i) % 32, 1), '' order by i) from generate_series(32, 47) i);
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  c uuid := gen_random_uuid();
  org   uuid;
  wl_id uuid;
  mc_id uuid;
  got   jsonb;
begin
  if not (select p.prosecdef from pg_proc p where p.oid = claim)
     or not (select p.prosecdef from pg_proc p where p.oid = release) then
    bad := bad || ' a function is not SECURITY DEFINER;';
  end if;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) x where p.oid in (claim, release) and x.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE;';
  end if;

  begin
    -- The API roles are refused inside.
    begin
      set local role authenticated;
      perform public.start_claim(a, null, null, false);
      bad := bad || ' authenticated could ask start_claim;';
    exception when insufficient_privilege then
      null;
    end;
    reset role;

    -- Three new accounts with sign-in IDs (handle_new_user makes their rows).
    -- Like the quick start's, they carry no code.
    insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    select x.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
           encode(extensions.gen_random_bytes(16), 'hex') || '@signin.vibe.invalid', '', now(),
           '{}', '{}', now(), now()
      from (values (a), (b), (c)) as x(id);

    insert into public.orgs (handle, name, owner_id, school, verified)
    values ('start-postcheck', 'Start Postcheck', a, 'IU', true) returning id into org;
    insert into public.club_links (kind, code_hash, code, org_id, max_signups, expires_at)
    values ('members', public.club_link_hash(members), members, org, 2, now() + interval '1 hour');
    insert into public.club_links (kind, code_hash, club_name, club_handle, max_signups, expires_at)
    values ('setup', public.club_link_hash(setup), 'Start Setup', 'start-postcheck-setup', 1, now() + interval '1 hour');
    insert into public.waitlist (email, email_key, origin, name, confirmed_at, code_hash, code_issued_at, code_expires_at)
    values ('start-postcheck@iu.edu', 'start-postcheck@iu.edu', 'founder', 'Start Postcheck', now(),
            public.waitlist_code_hash(invite), now(), now() + interval '1 hour')
    returning id into wl_id;
    insert into public.signup_master_codes (code_hash, label, max_uses, expires_at)
    values (public.waitlist_code_hash(shared), 'start-postcheck', 1, now() + interval '1 hour')
    returning id into mc_id;

    -- Closed (the probe): no code, a code that isn't one.
    got := public.start_claim(a, null, null, true);
    if got ->> 'why' is distinct from 'access_code_required' then
      bad := bad || format(' no code gave %s;', got);
    end if;
    got := public.start_claim(a, 'nope', null, true);
    if got ->> 'why' is distinct from 'access_code_invalid' then
      bad := bad || format(' a bad code gave %s;', got);
    end if;

    -- A members' link with 2 places: a, b in; c told it's full. Twice is still one place.
    got := public.start_claim(a, null, members, true);
    if got ->> 'via' is distinct from 'club' then bad := bad || format(' members a gave %s;', got); end if;
    got := public.start_claim(a, null, members, true);
    if got ->> 'via' is distinct from 'club' then bad := bad || format(' members a again gave %s;', got); end if;
    got := public.start_claim(b, null, members, true);
    if got ->> 'via' is distinct from 'club' then bad := bad || format(' members b gave %s;', got); end if;
    got := public.start_claim(c, null, members, true);
    if got ->> 'why' is distinct from 'club_link_full' then bad := bad || format(' members c gave %s;', got); end if;
    if (select count(*) from public.club_link_uses u join public.club_links k on k.id = u.link_id
         where k.org_id = org and u.claimed_email is null and u.user_id in (a, b)) <> 2 then
      bad := bad || ' the members link does not hold exactly a and b;';
    end if;

    -- A setup link: one account; the next hears it was used.
    got := public.start_claim(a, null, setup, true);
    if got ->> 'via' is distinct from 'club' then bad := bad || format(' setup a gave %s;', got); end if;
    got := public.start_claim(b, null, setup, true);
    if got ->> 'why' is distinct from 'club_link_used' then bad := bad || format(' setup b gave %s;', got); end if;

    -- An invite code: a uses it; b hears it was used; a's undo frees it for b.
    got := public.start_claim(a, invite, null, true);
    if got ->> 'via' is distinct from 'code'
       or (select w.redeemed_user_id from public.waitlist w where w.id = wl_id) is distinct from a then
      bad := bad || format(' the invite code for a gave %s;', got);
    end if;
    got := public.start_claim(b, invite, null, true);
    if got ->> 'why' is distinct from 'access_code_used' then bad := bad || format(' the invite code for b gave %s;', got); end if;
    perform public.start_release(a);
    if exists (select 1 from public.club_link_uses u where u.user_id = a)
       or (select w.redeemed_at from public.waitlist w where w.id = wl_id) is not null then
      bad := bad || ' start_release left a place or a used code;';
    end if;
    got := public.start_claim(b, invite, null, true);
    if got ->> 'via' is distinct from 'code' then bad := bad || format(' the freed invite code for b gave %s;', got); end if;

    -- A shared code is counted by 20261202120000's claim, and that file's
    -- post-check tests it here end to end. Before that file, the quick start
    -- can't take one and says try again, with nothing taken.
    if to_regprocedure('public.signup_code_claim(text,uuid)') is null then
      got := public.start_claim(c, shared, null, true);
      if got ->> 'why' is distinct from 'unavailable'
         or (select m.approvals from public.signup_master_codes m where m.id = mc_id) <> 0 then
        bad := bad || format(' a shared code before its claim existed gave %s;', got);
      end if;
    end if;

    -- Not a sign-in ID: nothing.
    got := public.start_claim(gen_random_uuid(), invite, null, true);
    if got ->> 'why' is distinct from 'account' then bad := bad || format(' an unknown account gave %s;', got); end if;

    raise exception using errcode = 'VB002', message = 'start-claims: undo the test rows';
  exception when sqlstate 'VB002' then
    null;
  end;

  if bad <> '' then
    raise exception 'start-claims post-check failed:%', bad;
  end if;
  if exists (select 1 from public.orgs where handle = 'start-postcheck')
     or exists (select 1 from public.waitlist where email = 'start-postcheck@iu.edu')
     or exists (select 1 from public.signup_master_codes where label = 'start-postcheck') then
    raise exception 'start-claims: a test row was left behind';
  end if;
  raise notice 'start-claims: start_claim md5 is %; start_release md5 is %',
    md5(pg_get_functiondef(claim)), md5(pg_get_functiondef(release));
end $$;

notify pgrst, 'reload schema';

commit;

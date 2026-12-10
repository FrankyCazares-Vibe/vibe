-- ---------------------------------------------------------------------------
-- 20261210130000_club_log_guard.sql
--
-- PLAIN ENGLISH
-- The Club log (20261207120000) made two helper functions that only its own
-- triggers should ever call, and kept everyone else out by REVOKING EXECUTE
-- from anon and authenticated. On this Postgres image that is the crash
-- button 20260922090000 warned about: calling a public function you have no
-- EXECUTE on kills the database backend (signal 11, every connection drops),
-- and the anon key ships in the site, so anyone could POST
-- /rest/v1/rpc/club_log_by_session. This file follows the standing rule
-- instead: GRANT EXECUTE, and refuse inside.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT (in the transaction): both functions exist and read EXACTLY
--      as 20261207120000 created them, or as this file makes them (a second
--      run): md5 of pg_get_functiondef. Nothing depends on either (pg_depend:
--      no index, constraint, default or view), so changing the title helper's
--      language and volatility can't move anything else.
--   2. club_log_by_session: the same body, still SECURITY DEFINER with
--      search_path '', with the guard as its FIRST statement and OUTSIDE the
--      block that swallows errors (so a refused call is a 42501, not a quiet
--      warning). The old body sits unchanged in a nested block.
--   3. club_log_event_title: the same expression, now in plpgsql so it can
--      refuse, and STABLE instead of IMMUTABLE (the guard reads a setting).
--   4. EXECUTE to anon, authenticated and service_role. PUBLIC stays off.
--   5. POST-CHECK in the transaction (any miss aborts the whole file): the
--      definitions, owner (the applying role), search_path and grants; the standing rule over
--      every public function; and BY BEHAVIOUR, in subtransactions rolled
--      back by a private SQLSTATE: anon and authenticated are refused (42501)
--      by both; the service role runs both (no line is written: it has no
--      auth.uid()); the title helper trims exactly as before; and a club
--      officer, signed in as `authenticated`, deleting a throwaway event of
--      their club still gets its "cancelled" line with the event's title.
--   6. notify pgrst.
--
-- THE GUARD, AND WHY IT IS NOT 20261210120000'S.
-- The reminders refuse with current_setting('role', true) in ('anon',
-- 'authenticated'). PostgREST sets that setting (SET LOCAL ROLE) on every API
-- request, so it catches a direct /rest/v1/rpc call. But SECURITY DEFINER
-- changes current_user, NOT that setting: inside club_log_on_db_write, fired
-- by a signed-in officer's own delete, it still reads 'authenticated' (probed
-- on the local stack, Dec 10: role=authenticated, current_user=postgres,
-- pg_trigger_depth()=1). That guard alone would refuse the Club log's only
-- real caller, the trigger would swallow the error, and every line the
-- database writes would silently stop. So the guard here is
--   pg_trigger_depth() = 0 and current_setting('role', true) in ('anon', 'authenticated')
-- An API request runs at trigger depth 0, and an API role can't run SQL of
-- its own inside a trigger (it can create no function or trigger; every
-- trigger body in public is ours and calls these with its own arguments), so
-- a direct call is refused and the Club log's triggers are not.
--
-- WHO CALLS THEM. Only club_log_on_db_write (the six AFTER triggers of
-- 20261207120000). Nothing in src/ calls either over REST: the app writes its
-- own lines with src/lib/club-log/record.ts, through the service client,
-- straight into the table. The service role may now call them too (it held
-- no EXECUTE either, and a refused call crashes for every role):
-- club_log_by_session does nothing for it (auth.uid() is null), and
-- club_log_event_title trims a string.
--
-- THE RULE, GOING FORWARD. 20260924120000_push_notifications.sql's standing-
-- rule check excepts these two by name ("applied to production on Dec 9 with
-- this exception in place"). That file is applied and is not edited; from
-- this file on there is no exception: the POST-CHECK below holds every
-- public function returning anything but trigger / event_trigger to EXECUTE
-- for anon and authenticated. (rls_auto_enable, on production only, returns
-- event_trigger: an event trigger's function, not reachable over REST.)
--
-- LIVE STATE: local stack only (supabase_db_vibe, Dec 10, 2026). Production
-- was NOT read or touched. The PRE-FLIGHT refuses a drifted catalog.
--
-- PRE-FLIGHT (read-only, on production, before applying; catalog only).
-- Expected answers in brackets.
--   1. The two functions as 20261207120000 made them, and who owns them
--      [club_log_by_session(uuid,text,uuid,jsonb) | b83aa9c399cb0736144e2bceec5325ad | v | t | postgres | {postgres=X/postgres}
--       club_log_event_title(text)                | bc86050146df9637dfd9ba573a3a1c7e | i | f | postgres | {postgres=X/postgres}].
--     The md5s must match. The owner must read postgres, the role the
--     connector applies as: create or replace keeps the owner, and the
--     in-transaction pre-flight and post-check both abort when the owner is
--     not the applying role (current_user). Any other owner: stop and ask.
--     select p.oid::regprocedure, md5(pg_get_functiondef(p.oid)), p.provolatile, p.prosecdef,
--            pg_get_userbyid(p.proowner), p.proacl
--       from pg_proc p
--      where p.oid in ('public.club_log_by_session(uuid,text,uuid,jsonb)'::regprocedure,
--                      'public.club_log_event_title(text)'::regprocedure)
--      order by 1;
--   2. Every public function an API role can't execute, trigger functions
--      left out [exactly three rows: club_log_by_session ... | void,
--      club_log_event_title(text) | text, rls_auto_enable() | event_trigger]:
--     select p.oid::regprocedure, format_type(p.prorettype, null)
--       from pg_proc p
--      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
--        and format_type(p.prorettype, null) <> 'trigger'
--        and (not has_function_privilege('anon', p.oid, 'EXECUTE')
--             or not has_function_privilege('authenticated', p.oid, 'EXECUTE'))
--      order by 1;
--   3. Nothing depends on either [0 rows]:
--     select classid::regclass, objid from pg_depend
--      where refobjid in ('public.club_log_by_session(uuid,text,uuid,jsonb)'::regprocedure,
--                         'public.club_log_event_title(text)'::regprocedure);
--
-- HOW TO APPLY. Locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261210130000_club_log_guard.sql
-- On production only the main session applies it, after the founder says yes,
-- with the connector's apply_migration (the body between begin and commit),
-- then renames the connector's auto-timestamp row in
-- supabase_migrations.schema_migrations to '20261210130000' / 'club_log_guard'.
-- Never `supabase db push`.
--
-- DEPLOY ORDER: none. No app code changes with this file, and no app code
-- calls either function.
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. PRE-FLIGHT 1 [club_log_by_session | b2e83afda6b1b273d05b0d533c97149d | v | t | postgres,
--      club_log_event_title | c323b1b855a69bbee04efec505b70d8a | s | f | postgres, and each
--      proacl lists anon=X, authenticated=X, service_role=X and postgres=X;
--      no "=X/" entry for PUBLIC].
--   2. PRE-FLIGHT 2 [one row: rls_auto_enable() | event_trigger].
--   3. A Club log line still lands: the in-transaction probe (5 above) proved
--      it; after deploy, an officer cancelling an event shows in the log.
--
-- ROLLBACK: there is no safe one. Going back to 20261207120000's state means
-- either the revoke (the crash button) or the old bodies with the grant (any
-- signed-in student could write Club log lines in any club's name). If the
-- guard ever misbehaves, replace the guard, keep the grant.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  f_log   regprocedure := to_regprocedure('public.club_log_by_session(uuid,text,uuid,jsonb)');
  f_title regprocedure := to_regprocedure('public.club_log_event_title(text)');
  got     text;
begin
  if f_log is null or f_title is null then
    raise exception 'club-log-guard: a Club log helper is missing; is 20261207120000 applied?';
  end if;

  got := md5(pg_get_functiondef(f_log));
  if got not in ('b83aa9c399cb0736144e2bceec5325ad',   -- as 20261207120000 made it
                 'b2e83afda6b1b273d05b0d533c97149d') then          -- as this file makes it
    raise exception 'club-log-guard: club_log_by_session drifted (md5 %); re-read it first', got;
  end if;

  got := md5(pg_get_functiondef(f_title));
  if got not in ('bc86050146df9637dfd9ba573a3a1c7e',   -- as 20261207120000 made it
                 'c323b1b855a69bbee04efec505b70d8a') then               -- as this file makes it
    raise exception 'club-log-guard: club_log_event_title drifted (md5 %); re-read it first', got;
  end if;

  -- create or replace keeps the owner; the post-check wants the applying role.
  select string_agg(format('%s is owned by %s', p.oid::regprocedure, pg_get_userbyid(p.proowner)), '; ')
    into got
    from pg_proc p
   where p.oid in (f_log, f_title) and pg_get_userbyid(p.proowner) <> current_user;
  if got is not null then
    raise exception 'club-log-guard: % (applying as %); stop and ask', got, current_user;
  end if;

  if exists (select 1 from pg_depend d
              where d.refclassid = 'pg_proc'::regclass and d.refobjid in (f_log, f_title)) then
    raise exception 'club-log-guard: something depends on a Club log helper; read pg_depend first';
  end if;

  raise notice 'club-log-guard: pre-flight ok (%)',
    case when has_function_privilege('anon', f_log, 'EXECUTE')
         then 'already applied' else 'as 20261207120000 left them' end;
end $$;

-- 2. club_log_by_session: the guard first, then 20261207120000's body --------
-- The body below the guard is 20261207120000's, unchanged, in a nested block
-- (its exception handler used to be the function's own; it still covers the
-- same statements, and now the guard's refusal is not swallowed by it).
create or replace function public.club_log_by_session(
  p_org uuid, p_kind text, p_subject uuid, p_detail jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  -- A direct call from an API role is refused; the Club log's own triggers
  -- are not (20261210130000's header says why both halves are needed).
  if pg_trigger_depth() = 0 and current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  begin
    if v_actor is null or p_org is null then
      return;
    end if;
    if not exists (select 1 from public.users u where u.id = v_actor)
       or not exists (select 1 from public.orgs o where o.id = p_org) then
      return;
    end if;
    insert into public.club_log (org_id, actor_id, kind, subject_id, count, detail)
    values (p_org, v_actor, p_kind, p_subject,
            case when p_kind in ('checkin_marked', 'people_let_in') then 1 end,
            jsonb_strip_nulls(coalesce(p_detail, '{}'::jsonb)));
  exception when others then
    raise warning 'club_log: % not written (%)', p_kind, sqlstate;
  end;
end
$$;

-- 3. club_log_event_title: the guard first, then the same expression ---------
create or replace function public.club_log_event_title(p_title text)
returns text
language plpgsql
stable
set search_path to ''
as $$
begin
  if pg_trigger_depth() = 0 and current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return nullif(btrim(left(btrim(coalesce(p_title, '')), 140)), '');
end
$$;

-- 4. GRANTS: the standing rule (20260922090000). Never a revoke from an API
-- role: a refused call crashes this image. PUBLIC stays off.
revoke all on function public.club_log_by_session(uuid, text, uuid, jsonb) from public;
revoke all on function public.club_log_event_title(text) from public;
grant execute on function public.club_log_by_session(uuid, text, uuid, jsonb) to anon, authenticated, service_role;
grant execute on function public.club_log_event_title(text) to anon, authenticated, service_role;

comment on function public.club_log_by_session(uuid, text, uuid, jsonb) is
  'Writes one Club log line as the session''s own user (auth.uid()); called only by club_log_on_db_write. Swallows its own failure with a warning. EXECUTE held by anon, authenticated and service_role (the standing rule); a direct call from anon or authenticated is refused inside with 42501 (20261210130000).';
comment on function public.club_log_event_title(text) is
  'An event''s title as a Club log line keeps it: trimmed, at most 140 characters, null when empty. Called only by club_log_on_db_write. EXECUTE held by anon, authenticated and service_role (the standing rule); a direct call from anon or authenticated is refused inside with 42501 (20261210130000).';

-- 5. POST-CHECK inside the transaction: any miss aborts the whole file --------
do $$
declare
  f_log   regprocedure := 'public.club_log_by_session(uuid,text,uuid,jsonb)'::regprocedure;
  f_title regprocedure := 'public.club_log_event_title(text)'::regprocedure;
  bad     text := '';
  got     text;
  r       text;
begin
  got := md5(pg_get_functiondef(f_log));
  if got <> 'b2e83afda6b1b273d05b0d533c97149d' then
    bad := bad || format(' club_log_by_session reads md5 %s;', got);
  end if;
  got := md5(pg_get_functiondef(f_title));
  if got <> 'c323b1b855a69bbee04efec505b70d8a' then
    bad := bad || format(' club_log_event_title reads md5 %s;', got);
  end if;

  if not exists (select 1 from pg_proc p where p.oid = f_log and p.prosecdef and p.provolatile = 'v'
                   and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
                   and p.proconfig = array['search_path=""']
                   and pg_get_userbyid(p.proowner) = current_user) then
    bad := bad || ' club_log_by_session is not SECURITY DEFINER plpgsql, volatile, search_path '''', owned by the applying role;';
  end if;
  if not exists (select 1 from pg_proc p where p.oid = f_title and not p.prosecdef and p.provolatile = 's'
                   and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
                   and p.proconfig = array['search_path=""']
                   and pg_get_userbyid(p.proowner) = current_user) then
    bad := bad || ' club_log_event_title is not SECURITY INVOKER plpgsql, stable, search_path '''', owned by the applying role;';
  end if;

  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not has_function_privilege(r, f_log, 'EXECUTE') then
      bad := bad || format(' %s cannot execute club_log_by_session;', r);
    end if;
    if not has_function_privilege(r, f_title, 'EXECUTE') then
      bad := bad || format(' %s cannot execute club_log_event_title;', r);
    end if;
  end loop;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) a
              where p.oid in (f_log, f_title) and a.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE on a Club log helper;';
  end if;

  -- The standing rule, with no exception from here on: no public function
  -- but a trigger or event-trigger function denies EXECUTE to an API role.
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into got
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
     and format_type(p.prorettype, null) not in ('trigger', 'event_trigger')
     and (not has_function_privilege('anon', p.oid, 'EXECUTE')
          or not has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if got is not null then
    bad := bad || format(' the standing rule: %s deny EXECUTE to anon or authenticated;', got);
  end if;

  if bad <> '' then
    raise exception 'club-log-guard post-check failed:%', bad;
  end if;
  raise notice 'club-log-guard: definitions and grants ok';
end $$;

-- 5b. BY BEHAVIOUR. Every probe runs in a subtransaction that a private
-- SQLSTATE (P0C16) rolls back: the role switch, the request settings, the
-- throwaway event and its line. Nothing is called as an API role unless that
-- role holds EXECUTE (a refused call would crash the backend).
do $$
declare
  api   text;
  fn    text;
  state text;
  uid   uuid;
  oid_  uuid;
  eid   uuid;
  n     integer;
  t     text;
begin
  foreach api in array array['anon', 'authenticated', 'service_role'] loop
    if not has_function_privilege(api, 'public.club_log_by_session(uuid,text,uuid,jsonb)', 'EXECUTE')
       or not has_function_privilege(api, 'public.club_log_event_title(text)', 'EXECUTE') then
      raise exception 'club-log-guard: % lacks EXECUTE; not probing (a refused call crashes)', api;
    end if;
  end loop;

  -- A club officer who isn't restricted (the policies refuse a restricted one).
  select m.user_id, m.org_id into uid, oid_
    from public.org_members m
    join public.users u on u.id = m.user_id
    join public.orgs o on o.id = m.org_id
   where m.role in ('owner', 'admin')
     and not exists (select 1 from public.account_restrictions r
                      where r.user_id = m.user_id and r.lifted_at is null
                        and r.starts_at <= now() and (r.ends_at is null or r.ends_at > now()))
   order by m.joined_at, m.user_id
   limit 1;

  -- a. anon and authenticated (signed in as that officer, the forging case)
  --    are refused by both, with 42501.
  foreach api in array array['anon', 'authenticated'] loop
    foreach fn in array array[
        format('select public.club_log_by_session(%L::uuid, ''post_edited'', null, ''{}''::jsonb)', oid_),
        'select public.club_log_event_title(''Guard probe'')'] loop
      begin
        perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true);
        perform set_config('request.jwt.claims',
          json_build_object('sub', uid, 'role', api)::text, true);
        execute format('set local role %I', api);
        begin
          execute fn;
          state := 'ran';
        exception when insufficient_privilege then
          state := 'refused';
        end;
        raise exception using errcode = 'P0C16', message = state;
      exception when sqlstate 'P0C16' then
        state := sqlerrm;
      end;
      if state is distinct from 'refused' then
        raise exception 'club-log-guard: % was not refused for % (%)', split_part(fn, '(', 1), api, state;
      end if;
    end loop;
  end loop;

  -- b. The service role runs both: no line (it has no auth.uid()), a trimmed title.
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
    select count(*) into n from public.club_log;
    set local role service_role;
    perform public.club_log_by_session(oid_, 'post_edited', null, '{}'::jsonb);
    t := public.club_log_event_title('  Guard probe  ');
    reset role;
    state := '';
    if (select count(*) from public.club_log) <> n then state := state || ' a line was written;'; end if;
    if t is distinct from 'Guard probe' then state := state || format(' title read "%s";', t); end if;
    raise exception using errcode = 'P0C16', message = coalesce(nullif(state, ''), 'ok');
  exception
    when sqlstate 'P0C16' then state := sqlerrm;
    when others then state := format(' failed: %s %s', sqlstate, sqlerrm);
  end;
  if state is distinct from 'ok' then
    raise exception 'club-log-guard: the service role probe:%', state;
  end if;

  -- c. The title helper trims exactly as 20261207120000's SQL did.
  foreach t in array array[null, '', '   ', '  x  ', ' a b ', repeat('a', 200),
                           ' ' || repeat('b', 139) || 'cd', repeat(' ', 139) || 'z'] loop
    if public.club_log_event_title(t)
       is distinct from nullif(btrim(left(btrim(coalesce(t, '')), 140)), '') then
      raise exception 'club-log-guard: the title helper changed for "%"', t;
    end if;
  end loop;

  -- d. The Club log's own path still writes: the officer, signed in as
  --    `authenticated`, deletes a throwaway event of their club (400 days
  --    ahead, so it is "cancelled", not "ended"); club_log_on_db_write calls
  --    both helpers at trigger depth 1 and the line lands with the title.
  if uid is null then
    raise notice 'club-log-guard: no club officer to probe with; trigger probe skipped';
    raise notice 'club-log-guard: post-check ok';
    return;
  end if;
  begin
    state := '';
    insert into public.events (org_id, creator_id, title, starts_at, ends_at, visibility)
    values (oid_, uid, 'Guard probe', now() + interval '400 days',
            now() + interval '400 days 2 hours', 'everyone')
    returning id into eid;
    perform set_config('request.jwt.claim.sub', uid::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    delete from public.events where id = eid;
    get diagnostics n = row_count;
    reset role;
    if n <> 1 then state := state || format(' the officer''s delete hit %s rows;', n); end if;
    select count(*) into n
      from public.club_log l
     where l.subject_id = eid and l.org_id = oid_ and l.actor_id = uid
       and l.kind = 'event_cancelled' and l.detail = '{"title": "Guard probe"}'::jsonb;
    if n <> 1 then state := state || format(' %s Club log line(s) for the probe event;', n); end if;
    raise exception using errcode = 'P0C16', message = coalesce(nullif(state, ''), 'ok');
  exception
    when sqlstate 'P0C16' then state := sqlerrm;
    when others then state := format(' failed: %s %s', sqlstate, sqlerrm);
  end;
  if state is distinct from 'ok' then
    raise exception 'club-log-guard: the trigger probe:%', state;
  end if;
  if exists (select 1 from public.events where title = 'Guard probe' and creator_id = uid) then
    raise exception 'club-log-guard: the probe event survived the post-check';
  end if;

  raise notice 'club-log-guard: post-check ok';
end $$;

-- 6. tell PostgREST (delivered at commit) -------------------------------------
notify pgrst, 'reload schema';

commit;

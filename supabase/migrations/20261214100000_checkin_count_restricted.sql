-- ---------------------------------------------------------------------------
-- 20261214100000_checkin_count_restricted.sql
--
-- PLAIN ENGLISH
-- The "N checked in" number a student sees leaves out accounts that are
-- suspended or banned right now, as the attendee list already does. Until
-- today the app took them off after the database answered, and it could only
-- do that for people who run the event: nobody else may read other people's
-- check-ins, and the service role has no grant on the table. So a suspended
-- account could still push a public number up, or over the from-5 line.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT: event_checkin_state exists and reads exactly as
--      20261019120000 made it (with its note, or without: production's copy
--      was stored without the `--` line), or as this file makes it (a second
--      run). Anything else stops the file.
--   2. event_checkin_state: the same signature, guard, window and floor. One
--      clause added to the count: not a person with a restriction in force
--      now (not lifted, started, and permanent or not yet run out: the rule
--      user_visible() and the app use). The floor is tested on the number
--      AFTER they are left out, so 6 with 2 restricted shows no number to
--      someone who doesn't run the event, and 4 to someone who does.
--   3. POST-CHECK in the transaction: the definition, its settings and its
--      grants. Any miss undoes the whole file.
--
-- DOES NOT: change a row, a table, a grant or a policy. viewer_checked_in
-- and is_open read as before. The door's own number (event_checkin_door) and
-- the Going / Interested numbers are unchanged: the app already takes
-- restricted accounts off those for everyone who sees them.
--
-- WHY THE RULE IS WRITTEN OUT instead of calling user_visible(): that is a
-- SECURITY DEFINER function, so it would run once per check-in row; the
-- clause below uses account_restrictions_active_user once.
--
-- ORDER. Apply this, then ship the code that stops subtracting. In between,
-- a restricted person's check-in comes off twice for an event's officers
-- (nobody was restricted when this was written).
--
-- HOW TO APPLY. Locally: psql on this file (docker exec, as in
-- 20261019120000's header). On production, after Franky's yes: the Supabase
-- connector's apply_migration with the body WITHOUT `begin;` and `commit;`
-- (it brings its own transaction), then give the history row it records this
-- file's version.
--
-- UNDO: the event_checkin_state of 20261019120000, with `create or replace`,
-- and the code before this change.
--
-- Checked on the local stack by scripts/sql/event-checkins-check.sql (part G).
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

do $$
declare
  f   regprocedure := to_regprocedure('public.event_checkin_state(uuid[])');
  got text;
begin
  if f is null then
    raise exception 'checkin-count-restricted: event_checkin_state is missing; is 20261019120000 applied?';
  end if;
  got := md5(pg_get_functiondef(f));
  if got not in ('4342da2ad57264102e8a17daba36e402',   -- as 20261019120000 made it
                 'f9c24e3a817647a62290ac55b46f0244',   -- the same, stored without its note (production)
                 '6f7036a42aaaea13b3a53f66370a20ba') then                       -- as this file makes it
    raise exception 'checkin-count-restricted: event_checkin_state drifted (md5 %); re-read it first', got;
  end if;
end $$;

create or replace function public.event_checkin_state(p_event_ids uuid[])
returns table (event_id uuid, is_open boolean, viewer_checked_in boolean, checked_in_count integer)
language plpgsql
stable
security definer
set search_path = ''
as $fn$
#variable_conflict use_column
begin
  if coalesce(cardinality(p_event_ids), 0) > 1000 then
    raise exception 'too many ids (max 1000)' using errcode = '22023';
  end if;
  if (select auth.uid()) is null then
    return;
  end if;
  return query
    select e.id,
           (s.event_id is not null
              and o.hidden_at is null
              and now() >= e.starts_at - interval '1 hour'
              and now() <= e.ends_at + interval '1 hour'),
           exists (select 1 from public.event_checkins mine
                    where mine.event_id = e.id and mine.user_id = (select auth.uid())),
           (select case when n.total >= 5 or public.can_manage_event(e.id) then n.total end
              from (select count(*)::integer as total
                      from public.event_checkins c
                     where c.event_id = e.id
                       and not exists (select 1
                                         from public.account_restrictions r
                                        where r.user_id = c.user_id
                                          and r.lifted_at is null
                                          and r.starts_at <= now()
                                          and (r.ends_at is null or r.ends_at > now()))) n)
      from public.events e
      left join public.orgs o on o.id = e.org_id
      left join public.event_checkin_sessions s on s.event_id = e.id
     where e.id = any(p_event_ids)
       and public.event_visible(e.org_id, e.creator_id, e.id);
end
$fn$;

comment on function public.event_checkin_state(uuid[]) is
  'Event check-in (20261019120000, 20261214100000): per visible event (event_visible), is_open (started and inside the window, club not hidden), viewer_checked_in, and checked_in_count without accounts restricted now: exact for the event''s managers (can_manage_event), else the number from 5 up and null below. Numbers only. Max 1000 ids (22023). Nothing for anon or the service role.';

do $$
declare
  f   regprocedure := 'public.event_checkin_state(uuid[])'::regprocedure;
  bad text := '';
  got text := md5(pg_get_functiondef('public.event_checkin_state(uuid[])'::regprocedure));
  r   text;
begin
  if got <> '6f7036a42aaaea13b3a53f66370a20ba' then
    bad := bad || format(' event_checkin_state reads md5 %s;', got);
  end if;
  if not exists (select 1 from pg_proc p
                  where p.oid = f and p.prosecdef and p.provolatile = 's'
                    and p.proconfig = array['search_path=""']) then
    bad := bad || ' event_checkin_state is not SECURITY DEFINER, stable, search_path '''';';
  end if;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not has_function_privilege(r, f, 'EXECUTE') then
      bad := bad || format(' %s cannot execute event_checkin_state;', r);
    end if;
  end loop;
  if exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = f and a.grantee = 0) then
    bad := bad || ' PUBLIC holds EXECUTE on event_checkin_state;';
  end if;
  if bad <> '' then
    raise exception 'checkin-count-restricted post-check failed:%', bad;
  end if;
  raise notice 'checkin-count-restricted: definition and grants ok';
end $$;

notify pgrst, 'reload schema';

commit;

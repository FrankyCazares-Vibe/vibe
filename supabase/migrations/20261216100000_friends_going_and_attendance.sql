-- ---------------------------------------------------------------------------
-- 20261216100000_friends_going_and_attendance.sql
--
-- PLAIN ENGLISH
-- Franky's design calls of Dec 16, 2026 (handoffs/2026-12-16-club-four/SPEC.md):
-- b, friends going: on an event you see the people you follow each other with
--    who marked Going, if they turned on "Show friends when I'm going" (off
--    until they do).
-- c, attendance per member: a club's owner and officers see, for each member,
--    how many of the club's events this term they checked in at; each member
--    sees their own number.
--
-- WHAT IT DOES
--   0. PRE-FLIGHT (catalog reads only): every table and column the two
--      functions read is there, event_visible and can_manage_event are the
--      SECURITY DEFINER helpers the app relies on, Going is still 'going' and
--      the officer roles are still owner/admin, and nothing this file makes
--      exists yet. A second run stops here, on purpose, with nothing changed.
--   1. public.friends_going_prefs: the switch. One row per person who touched
--      it, no row = off. Private: RLS on, no policy, no grant to the browser
--      roles; the server reads and writes it with the service role, the same
--      as message_request_prefs (20261202110000).
--   2. public.event_friends_going(p_event_ids uuid[]): for the signed-in
--      person V and up to 60 events, the people P who show: P is not V, they
--      follow each other, P's switch is on, P is Going (not Interested), V can
--      see the event (event_visible), no block either way, P has no active
--      account restriction, V has not muted P. At most 3 people per event, in
--      the order they said Going, each with the event's friends_total.
--      Nobody signed in: no rows.
--   3. public.club_term_attendance(p_org_id, p_since): check-ins at events the
--      club hosted (events.org_id, hidden events included, invited-club events
--      not), started at or after p_since, never earlier than a year ago (a
--      null p_since means a year ago). The club's owner or an officer (an
--      org_members row with role owner or admin, the same test as
--      can_manage_event and the term list's officer gate; orgs.owner_id is
--      not read): one row per current member (org_members), leaving out
--      members with an active account restriction. Any other member: their
--      own row. Everyone else: no rows. service_role has no grant on
--      event_checkins, so this function does the read.
--      Both functions are STABLE SECURITY DEFINER on an empty search_path,
--      every name schema-qualified, as the house's definer functions are.
--   4. GRANTS: the standing rule (20260922090000): a public function the
--      caller can't EXECUTE crashes this Postgres image, so EXECUTE goes to
--      anon, authenticated and service_role, PUBLIC loses it, and both
--      functions answer nothing to anyone signed out. The SPEC's "revoke from
--      anon" is met by that answer, not by a revoke.
--   5. POST-CHECK in the transaction: md5 of both bodies, definer settings,
--      grants, the table's privacy; then BY BEHAVIOUR in one block the
--      private SQLSTATE P0C42 always rolls back.
--   6. notify pgrst.
--
-- THE RESTRICTION RULE is written out (lifted_at null, started, not ended):
-- the clause user_visible() and event_checkin_state use. Calling
-- user_visible() would run a SECURITY DEFINER function per row.
--
-- NO COMMENTS INSIDE FUNCTION BODIES, and no backslash-u anywhere: the
-- production connector drops the first and decodes the second.
--
-- HOW TO APPLY. Locally, through the unix socket:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261216100000_friends_going_and_attendance.sql
-- then record it:
--   insert into supabase_migrations.schema_migrations (version, name)
--   values ('20261216100000', 'friends_going_and_attendance');
-- Never `supabase db push`, `db reset` or `migration up`. On production only
-- the main session applies it, after Franky's yes (NOT given yet), with the
-- connector's apply_migration (the body between begin and commit), then
-- renames the connector's row to '20261216100000' /
-- 'friends_going_and_attendance'. The behaviour probe borrows fourteen existing
-- accounts and two throwaway clubs, all rolled back; it prints nothing about
-- a person. With fewer than fourteen plain accounts it skips with a notice.
--
-- DEPLOY ORDER: this file, then the code. The old code never calls these.
--
-- ROLLBACK (one transaction): drop function if exists
-- public.event_friends_going(uuid[]); drop function if exists
-- public.club_term_attendance(uuid, timestamptz); drop table if exists
-- public.friends_going_prefs; delete from supabase_migrations.schema_migrations
-- where version = '20261216100000'; notify pgrst, 'reload schema'; commit.
-- Everyone's switch is gone with the table (all off again, the default).
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 0. PRE-FLIGHT (catalog reads only) ---------------------------------------------
do $$
declare
  got text;
  r   record;
begin
  for r in
    select * from (values
      ('public.users', array['id', 'handle', 'name', 'avatar_url', 'is_platform_admin']),
      ('public.connections', array['follower_id', 'following_id']),
      ('public.rsvps', array['event_id', 'user_id', 'status', 'created_at']),
      ('public.events', array['id', 'org_id', 'creator_id', 'starts_at', 'ends_at', 'deleted_at', 'visibility']),
      ('public.orgs', array['id', 'owner_id', 'hidden_at']),
      ('public.org_members', array['org_id', 'user_id', 'role']),
      ('public.blocks', array['blocker_id', 'blocked_id']),
      ('public.mutes', array['muter_id', 'muted_id', 'until']),
      ('public.account_restrictions', array['user_id', 'starts_at', 'ends_at', 'lifted_at']),
      ('public.event_checkins', array['event_id', 'user_id']),
      ('public.event_invited_clubs', array['event_id', 'org_id'])
    ) as t (tbl, cols)
  loop
    if to_regclass(r.tbl) is null then
      raise exception 'friends-attendance: % is missing', r.tbl;
    end if;
    if (select count(*) from pg_attribute a where a.attrelid = r.tbl::regclass and not a.attisdropped
          and a.attname = any (r.cols)) <> cardinality(r.cols) then
      raise exception 'friends-attendance: a column this file reads is missing on %', r.tbl;
    end if;
  end loop;

  for r in
    select * from (values
      ('public.event_visible(uuid,uuid,uuid)'),
      ('public.can_manage_event(uuid)'),
      ('public.user_visible(uuid)')
    ) as t (sig)
  loop
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(r.sig)
                      and p.prosecdef and p.prorettype = 'boolean'::regtype) then
      raise exception 'friends-attendance: % is missing or not a SECURITY DEFINER boolean', r.sig;
    end if;
  end loop;

  select pg_get_constraintdef(c.oid) into got from pg_constraint c
   where c.conrelid = 'public.rsvps'::regclass and c.conname = 'rsvps_status_check';
  if got is distinct from 'CHECK ((status = ANY (ARRAY[''going''::text, ''maybe''::text, ''no''::text])))' then
    raise exception 'friends-attendance: rsvps_status_check drifted: %; re-read who is Going', coalesce(got, '(missing)');
  end if;
  select pg_get_constraintdef(c.oid) into got from pg_constraint c
   where c.conrelid = 'public.org_members'::regclass and c.conname = 'org_members_role_check';
  if got is distinct from 'CHECK ((role = ANY (ARRAY[''owner''::text, ''admin''::text, ''member''::text])))' then
    raise exception 'friends-attendance: org_members_role_check drifted: %; re-read who is an officer', coalesce(got, '(missing)');
  end if;

  if to_regclass('public.friends_going_prefs') is not null then
    raise exception 'friends-attendance: public.friends_going_prefs exists; this file was applied before';
  end if;
  select string_agg(p.oid::regprocedure::text, ', ') into got
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('event_friends_going', 'club_term_attendance');
  if got is not null then
    raise exception 'friends-attendance: already there: %; this file was applied before', got;
  end if;

  raise notice 'friends-attendance: pre-flight ok';
end $$;

-- 1. The switch ------------------------------------------------------------------
create table public.friends_going_prefs (
  user_id    uuid primary key references public.users(id) on delete cascade,
  show_going boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.friends_going_prefs enable row level security;
revoke all on public.friends_going_prefs from public, anon, authenticated;
grant select, insert, update, delete on public.friends_going_prefs to service_role;
comment on table public.friends_going_prefs is
  'The Show friends when I''m going switch (20261216100000). No row means off. Private: the server reads and writes it for the signed-in person; event_friends_going reads it.';

-- 2. Friends going ----------------------------------------------------------------
create function public.event_friends_going(p_event_ids uuid[])
returns table (event_id uuid, user_id uuid, handle text, display_name text, avatar_url text, friends_total integer)
language sql
stable
security definer
set search_path = ''
as $fn$
  with viewer as (
    select (select auth.uid()) as id
  ),
  asked as (
    select distinct a.id
      from unnest(p_event_ids) with ordinality as a (id, n)
     where a.n <= 60 and a.id is not null
  ),
  shown as (
    select e.id as event_id, r.user_id, r.created_at
      from viewer v
      join asked a on true
      join public.events e on e.id = a.id
      join public.rsvps r on r.event_id = e.id and r.status = 'going'
      join public.friends_going_prefs f on f.user_id = r.user_id and f.show_going
     where v.id is not null
       and r.user_id <> v.id
       and public.event_visible(e.org_id, e.creator_id, e.id)
       and exists (select 1 from public.connections c
                    where c.follower_id = v.id and c.following_id = r.user_id)
       and exists (select 1 from public.connections c
                    where c.follower_id = r.user_id and c.following_id = v.id)
       and not exists (select 1 from public.blocks b
                        where (b.blocker_id = v.id and b.blocked_id = r.user_id)
                           or (b.blocker_id = r.user_id and b.blocked_id = v.id))
       and not exists (select 1
                         from public.account_restrictions x
                        where x.user_id = r.user_id
                          and x.lifted_at is null
                          and x.starts_at <= now()
                          and (x.ends_at is null or x.ends_at > now()))
       and not exists (select 1 from public.mutes m
                        where m.muter_id = v.id and m.muted_id = r.user_id
                          and (m.until is null or m.until > now()))
  ),
  ranked as (
    select s.event_id, s.user_id,
           row_number() over (partition by s.event_id order by s.created_at, s.user_id) as n,
           (count(*) over (partition by s.event_id))::integer as total
      from shown s
  )
  select k.event_id, k.user_id, u.handle, u.name, u.avatar_url, k.total
    from ranked k
    join public.users u on u.id = k.user_id
   where k.n <= 3
   order by k.event_id, k.n;
$fn$;

-- 3. Attendance per member ----------------------------------------------------------
create function public.club_term_attendance(p_org_id uuid, p_since timestamptz)
returns table (user_id uuid, came integer)
language sql
stable
security definer
set search_path = ''
as $fn$
  with viewer as (
    select (select auth.uid()) as id
  ),
  officer as (
    select exists (select 1 from public.org_members o, viewer v
                    where o.org_id = p_org_id and o.user_id = v.id
                      and o.role in ('owner', 'admin')) as yes
  )
  select m.user_id,
         (select count(distinct c.event_id)::integer
            from public.event_checkins c
            join public.events e on e.id = c.event_id
           where c.user_id = m.user_id
             and e.org_id = p_org_id
             and e.starts_at >= greatest(p_since, now() - interval '1 year'))
    from public.org_members m, viewer v, officer k
   where m.org_id = p_org_id
     and v.id is not null
     and (m.user_id = v.id
          or (k.yes
              and not exists (select 1
                                from public.account_restrictions x
                               where x.user_id = m.user_id
                                 and x.lifted_at is null
                                 and x.starts_at <= now()
                                 and (x.ends_at is null or x.ends_at > now()))))
   order by m.user_id;
$fn$;

-- 4. Grants: PUBLIC loses EXECUTE, the three API roles keep it (see the header) ------
revoke all on function public.event_friends_going(uuid[]) from public;
revoke all on function public.club_term_attendance(uuid, timestamptz) from public;
grant execute on function public.event_friends_going(uuid[]) to anon, authenticated, service_role;
grant execute on function public.club_term_attendance(uuid, timestamptz) to anon, authenticated, service_role;

comment on function public.event_friends_going(uuid[]) is
  'Friends going (20261216100000): for the signed-in person and up to 60 events, up to 3 people per event they follow each other with who are Going and turned on Show friends when I''m going, with the event''s friends_total. Nothing for anyone signed out.';
comment on function public.club_term_attendance(uuid, timestamptz) is
  'Attendance per member (20261216100000): check-ins at events the club hosted, hidden ones included, started at or after p_since (never earlier than a year ago). Owner and officers: every current member not under an active restriction. Other members: their own row. Everyone else: nothing.';

-- 5. POST-CHECK inside the transaction: any miss undoes the whole file -------------
do $$
declare
  bad text := '';
  got text;
  r   record;
  api text;
begin
  for r in
    select * from (values
      ('public.event_friends_going(uuid[])', '8146c219cbc39abdadb379737a6caf9d',
       'TABLE(event_id uuid, user_id uuid, handle text, display_name text, avatar_url text, friends_total integer)'),
      ('public.club_term_attendance(uuid,timestamptz)', '4d19c0acc539fe6686e4ea88d7dc0963',
       'TABLE(user_id uuid, came integer)')
    ) as t (sig, want, result)
  loop
    select md5(p.prosrc) into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if got is distinct from r.want then
      bad := bad || format(' %s reads md5 %s;', r.sig, coalesce(got, '(missing)'));
      continue;
    end if;
    if not exists (select 1 from pg_proc p where p.oid = to_regprocedure(r.sig)
                      and p.prosecdef and p.provolatile = 's'
                      and p.proconfig = array['search_path=""']
                      and pg_get_function_result(p.oid) = r.result) then
      bad := bad || format(' %s is not a STABLE SECURITY DEFINER on an empty search_path returning %s;', r.sig, r.result);
    end if;
    foreach api in array array['anon', 'authenticated', 'service_role'] loop
      if not has_function_privilege(api, to_regprocedure(r.sig), 'execute') then
        bad := bad || format(' %s lacks EXECUTE on %s;', api, r.sig);
      end if;
    end loop;
    if exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                where p.oid = to_regprocedure(r.sig) and a.grantee = 0) then
      bad := bad || format(' PUBLIC holds EXECUTE on %s;', r.sig);
    end if;
  end loop;

  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.friends_going_prefs'::regclass) then
    bad := bad || ' friends_going_prefs has no RLS;';
  end if;
  if exists (select 1 from pg_policy p where p.polrelid = 'public.friends_going_prefs'::regclass) then
    bad := bad || ' friends_going_prefs has a policy;';
  end if;
  foreach api in array array['anon', 'authenticated'] loop
    if has_table_privilege(api, 'public.friends_going_prefs', 'select, insert, update, delete, truncate, references, trigger') then
      bad := bad || format(' %s holds a privilege on friends_going_prefs;', api);
    end if;
  end loop;
  if exists (select 1 from pg_class c, aclexplode(c.relacl) a
              where c.oid = 'public.friends_going_prefs'::regclass and a.grantee = 0) then
    bad := bad || ' PUBLIC holds a privilege on friends_going_prefs;';
  end if;
  if not has_table_privilege('service_role', 'public.friends_going_prefs', 'select')
     or not has_table_privilege('service_role', 'public.friends_going_prefs', 'insert')
     or not has_table_privilege('service_role', 'public.friends_going_prefs', 'update')
     or not has_table_privilege('service_role', 'public.friends_going_prefs', 'delete') then
    bad := bad || ' service_role can''t read and write friends_going_prefs;';
  end if;

  if bad <> '' then
    raise exception 'friends-attendance post-check failed:%', bad;
  end if;
  raise notice 'friends-attendance: definitions, grants and the switch''s privacy ok';
end $$;

-- 5b. BY BEHAVIOUR. Every step runs in its own subtransaction; all of them sit
-- in one block that the private SQLSTATE P0C42 rolls back: the two throwaway
-- clubs, their events, RSVPs, follows, blocks, mutes, restrictions, switches
-- and check-ins, and the fourteen accounts' school_verified. [what, role, sql,
-- answer]: the answer is the statement's one value as text, 'ok' for a
-- statement with none, or the SQLSTATE that refused it. People are written as
-- labels (v, p1 ...), never as ids. One wrong answer undoes the whole file.
-- Events: 1 upcoming, 2 upcoming Members only, 3 upcoming hidden, 4 upcoming
-- with only the viewer Going, 5 ten days ago, 6 five days ago and hidden,
-- 7 sixty days ago, 8 four hundred days ago, 9 three days ago, hosted by the
-- second club with the first one invited.
do $$
declare
  oa    uuid := gen_random_uuid();
  ob    uuid := gen_random_uuid();
  ev    uuid[] := array(select gen_random_uuid() from generate_series(1, 9));
  nm    text[] := array['v', 'p1', 'p2', 'p3', 'p4', 'pi', 'po', 'pn', 'pf', 'pb', 'pv', 'pr', 'pm', 'uo'];
  ids   uuid[];
  v uuid; p1 uuid; p2 uuid; p3 uuid; p4 uuid; pi uuid; po uuid;
  pn uuid; pf uuid; pb uuid; pv uuid; pr uuid; pm uuid; uo uuid;
  mutual uuid[];
  lab   text;
  r0    text := current_setting('role', true);
  c0    text := current_setting('request.jwt.claims', true);
  steps text[];
  step  text[];
  got   text;
  bad   text := '';
  ran   integer := 0;
  ins   constant text := 'insert into public.events (id, org_id, creator_id, title, starts_at, ends_at, visibility, deleted_at) values (%L, %L, %L, ''Friends probe'', %L, %L, %L, %L)';
  rsvp  constant text := '(%L, %L, %L, %L)';
  rsvps constant text := 'insert into public.rsvps (event_id, user_id, status, created_at) values ';
  ban   constant text := '(%L, ''personal'', %L, %L, %L, %L, %L, ''other'')';
  bans  constant text := 'insert into public.account_restrictions (identity_key, key_kind, user_id, kind, starts_at, ends_at, lifted_at, reason_code) values ';
  who   constant text := 'select set_config(''request.jwt.claims'', %L, true) is not null';
  fg    constant text := 'select coalesce(string_agg((case f.user_id %s else ''other'' end) || ''@'' || f.friends_total, '','' order by f.o), ''none'') from public.event_friends_going(%L::uuid[]) with ordinality as f (event_id, user_id, handle, display_name, avatar_url, friends_total, o)';
  att   constant text := 'select coalesce(string_agg(z.l || ''='' || z.came, '','' order by z.l), ''none'') from (select (case a.user_id %s else ''other'' end) as l, a.came from public.club_term_attendance(%L::uuid, %L::timestamptz) a) z';
begin
  select array_agg(z.id order by z.created_at, z.id) into ids
    from (select p.id, p.created_at from public.users p
           where exists (select 1 from auth.users x where x.id = p.id)
             and not p.is_platform_admin
             and not exists (select 1 from public.blocks x where p.id in (x.blocker_id, x.blocked_id))
             and not exists (select 1 from public.mutes x where p.id in (x.muter_id, x.muted_id))
             and not exists (select 1 from public.account_restrictions x where x.user_id = p.id)
           order by p.created_at, p.id limit 14) z;
  if coalesce(cardinality(ids), 0) < 14 then
    raise notice 'friends-attendance: fewer than fourteen plain accounts; behaviour probe skipped';
    return;
  end if;
  v := ids[1]; p1 := ids[2]; p2 := ids[3]; p3 := ids[4]; p4 := ids[5]; pi := ids[6]; po := ids[7];
  pn := ids[8]; pf := ids[9]; pb := ids[10]; pv := ids[11]; pr := ids[12]; pm := ids[13]; uo := ids[14];
  mutual := array[p1, p2, p3, p4, pi, po, pn, pb, pv, pr, pm];
  select string_agg(format('when %L::uuid then %L', ids[i], nm[i]), ' ') into lab from generate_series(1, 14) i;

  steps := array[
    array['setup: confirmed accounts', '', format('update public.users set school_verified = true where id = any (%L)', ids), 'ok'],
    array['setup: two clubs', '', format('insert into public.orgs (id, handle, name, owner_id, verified) values (%L, %L, ''Friends probe'', %L, true), (%L, %L, ''Friends probe two'', %L, true)', oa, 'probe' || left(replace(oa::text, '-', ''), 12), uo, ob, 'probe' || left(replace(ob::text, '-', ''), 12), pf), 'ok'],
    array['setup: an owner, an officer, two members; the second club''s owner', '', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner''), (%L, %L, ''admin''), (%L, %L, ''member''), (%L, %L, ''member''), (%L, %L, ''owner'')', oa, uo, oa, pi, oa, po, oa, pr, ob, pf), 'ok'],
    array['setup: upcoming', '', format(ins, ev[1], oa, uo, now() + interval '2 days', now() + interval '2 days 3 hours', 'everyone', null), 'ok'],
    array['setup: upcoming, Members only', '', format(ins, ev[2], oa, uo, now() + interval '2 days', now() + interval '2 days 3 hours', 'members', null), 'ok'],
    array['setup: upcoming, hidden', '', format(ins, ev[3], oa, uo, now() + interval '2 days', now() + interval '2 days 3 hours', 'everyone', now()), 'ok'],
    array['setup: upcoming, the viewer alone', '', format(ins, ev[4], oa, uo, now() + interval '3 days', now() + interval '3 days 3 hours', 'everyone', null), 'ok'],
    array['setup: ten days ago', '', format(ins, ev[5], oa, uo, now() - interval '10 days', now() - interval '10 days' + interval '2 hours', 'everyone', null), 'ok'],
    array['setup: five days ago, hidden', '', format(ins, ev[6], oa, uo, now() - interval '5 days', now() - interval '5 days' + interval '2 hours', 'everyone', now()), 'ok'],
    array['setup: sixty days ago', '', format(ins, ev[7], oa, uo, now() - interval '60 days', now() - interval '60 days' + interval '2 hours', 'everyone', null), 'ok'],
    array['setup: four hundred days ago', '', format(ins, ev[8], oa, uo, now() - interval '400 days', now() - interval '400 days' + interval '2 hours', 'everyone', null), 'ok'],
    array['setup: the second club''s event, the first invited', '', format(ins, ev[9], ob, pf, now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'invited', null), 'ok'],
    array['setup: the invite', '', format('insert into public.event_invited_clubs (event_id, org_id) values (%L, %L)', ev[9], oa), 'ok'],

    array['setup: the viewer and eleven people follow each other', '', format('insert into public.connections (follower_id, following_id) select z.a, z.b from (select %L::uuid as a, x as b from unnest(%L::uuid[]) x union all select x, %L::uuid from unnest(%L::uuid[]) x) z on conflict (follower_id, following_id) do nothing', v, mutual, v, mutual), 'ok'],
    array['setup: one more the viewer follows, who doesn''t follow back', '', format('delete from public.connections where follower_id = %L and following_id = %L', pf, v), 'ok'],
    array['setup: the one-way follow', '', format('insert into public.connections (follower_id, following_id) values (%L, %L) on conflict (follower_id, following_id) do nothing', v, pf), 'ok'],
    array['setup: switches on (one person turned theirs off, one never touched it)', '', format('insert into public.friends_going_prefs (user_id, show_going) select x, x <> %L from unnest(%L::uuid[]) x', po, array[v, p1, p2, p3, p4, pi, po, pf, pb, pv, pr, pm]), 'ok'],
    array['setup: Going, in this order, plus one Interested', '', rsvps || concat_ws(', ',
      format(rsvp, ev[1], p1, 'going', now() - interval '4 hours'), format(rsvp, ev[1], p2, 'going', now() - interval '3 hours'),
      format(rsvp, ev[1], p3, 'going', now() - interval '2 hours'), format(rsvp, ev[1], p4, 'going', now() - interval '1 hour'),
      format(rsvp, ev[1], pi, 'maybe', now() - interval '5 hours'), format(rsvp, ev[1], v, 'going', now() - interval '6 hours')), 'ok'],
    array['setup: Going, each left out by one rule', '', rsvps || concat_ws(', ',
      format(rsvp, ev[1], po, 'going', now() - interval '5 hours'), format(rsvp, ev[1], pn, 'going', now() - interval '5 hours'),
      format(rsvp, ev[1], pf, 'going', now() - interval '5 hours'), format(rsvp, ev[1], pb, 'going', now() - interval '5 hours'),
      format(rsvp, ev[1], pv, 'going', now() - interval '5 hours'), format(rsvp, ev[1], pr, 'going', now() - interval '5 hours'),
      format(rsvp, ev[1], pm, 'going', now() - interval '5 hours')), 'ok'],
    array['setup: Going to the Members only and hidden events; the viewer alone at the last', '', rsvps || concat_ws(', ',
      format(rsvp, ev[2], p1, 'going', now()), format(rsvp, ev[3], p1, 'going', now()), format(rsvp, ev[4], v, 'going', now())), 'ok'],
    array['setup: a block each way', '', format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L), (%L, %L)', pb, v, v, pv), 'ok'],
    array['setup: a mute, and one that ran out', '', format('insert into public.mutes (muter_id, muted_id, until) values (%L, %L, null), (%L, %L, %L)', v, pm, v, p2, now() - interval '1 day'), 'ok'],
    array['setup: a suspension now, one that ended, a ban lifted', '', bans || concat_ws(', ',
      format(ban, 'probe:' || gen_random_uuid(), pr, 'suspension', now() - interval '1 day', now() + interval '10 days', null),
      format(ban, 'probe:' || gen_random_uuid(), p3, 'suspension', now() - interval '10 days', now() - interval '1 day', null),
      format(ban, 'probe:' || gen_random_uuid(), p4, 'ban', now() - interval '10 days', null, now() - interval '1 day')), 'ok'],
    array['setup: check-ins (one at a hidden event, one too old, one at an invited-club event, one by a former member)', '', format('insert into public.event_checkins (event_id, user_id) values (%L, %L), (%L, %L), (%L, %L), (%L, %L), (%L, %L), (%L, %L), (%L, %L), (%L, %L)', ev[5], po, ev[6], po, ev[7], po, ev[8], po, ev[9], po, ev[5], pr, ev[5], pi, ev[5], pm), 'ok'],

    array['signed in as the viewer', '', format(who, json_build_object('sub', v, 'role', 'authenticated')::text), 'true'],
    array['three faces in the order they said Going, four in all', 'authenticated', format(fg, lab, array[ev[1]]), 'p1@4,p2@4,p3@4'],
    array['handle, name and picture are the person''s own', '', format('select count(*) from public.event_friends_going(%L::uuid[]) f join public.users u on u.id = f.user_id where f.handle is not distinct from u.handle and f.display_name is not distinct from u.name and f.avatar_url is not distinct from u.avatar_url', array[ev[1]]), '3'],
    array['the same id twice counts once', 'authenticated', format(fg, lab, array[ev[1], ev[1]]), 'p1@4,p2@4,p3@4'],
    array['the 61st id is never read', 'authenticated', format(fg, lab, array(select gen_random_uuid() from generate_series(1, 60)) || ev[1]), 'none'],
    array['the first of 71 ids is', 'authenticated', format(fg, lab, ev[1] || array(select gen_random_uuid() from generate_series(1, 70))), 'p1@4,p2@4,p3@4'],
    array['no ids', 'authenticated', format(fg, lab, '{}'::uuid[]), 'none'],
    array['a null list', 'authenticated', format(fg, lab, null::uuid[]), 'none'],
    array['a Members only event the viewer can''t see', 'authenticated', format(fg, lab, array[ev[2]]), 'none'],
    array['a hidden event', 'authenticated', format(fg, lab, array[ev[3]]), 'none'],
    array['only the viewer is Going', 'authenticated', format(fg, lab, array[ev[4]]), 'none'],
    array['a browser can''t read the switches', 'authenticated', 'select count(*) from public.friends_going_prefs', '42501'],
    array['the first friend turns theirs off', '', format('update public.friends_going_prefs set show_going = false where user_id = %L', p1), 'ok'],
    array['the next three show, three in all', 'authenticated', format(fg, lab, array[ev[1]]), 'p2@3,p3@3,p4@3'],
    array['the muted one is unmuted', '', format('delete from public.mutes where muter_id = %L and muted_id = %L', v, pm), 'ok'],
    array['they show first now (they said Going earliest)', 'authenticated', format(fg, lab, array[ev[1]]), 'pm@4,p2@4,p3@4'],
    array['anon with the viewer''s id', 'anon', format(fg, lab, array[ev[1]]), 'none'],
    array['signed out', '', format(who, ''), 'true'],
    array['nobody signed in', 'authenticated', format(fg, lab, array[ev[1]]), 'none'],
    array['anon', 'anon', format(fg, lab, array[ev[1]]), 'none'],
    array['anon can''t read the switches', 'anon', 'select count(*) from public.friends_going_prefs', '42501'],
    array['the server with nobody signed in', 'service_role', format(fg, lab, array[ev[1]]), 'none'],

    array['signed in as the owner', '', format(who, json_build_object('sub', uo, 'role', 'authenticated')::text), 'true'],
    array['the owner: every current member not restricted, this term', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'pi=1,po=2,uo=0'],
    array['asked from two years ago: clamped to one', 'authenticated', format(att, lab, oa, now() - interval '2 years'), 'pi=1,po=3,uo=0'],
    array['no start: one year', 'authenticated', format(att, lab, oa, null::timestamptz), 'pi=1,po=3,uo=0'],
    array['from tomorrow', 'authenticated', format(att, lab, oa, now() + interval '1 day'), 'pi=0,po=0,uo=0'],
    array['the owner on a club they''re not in', 'authenticated', format(att, lab, ob, now() - interval '30 days'), 'none'],
    array['no club', 'authenticated', format(att, lab, null::uuid, now() - interval '30 days'), 'none'],
    array['signed in as the officer', '', format(who, json_build_object('sub', pi, 'role', 'authenticated')::text), 'true'],
    array['the officer: the same list', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'pi=1,po=2,uo=0'],
    array['signed in as a member', '', format(who, json_build_object('sub', po, 'role', 'authenticated')::text), 'true'],
    array['a member: their own row', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'po=2'],
    array['signed in as the restricted member', '', format(who, json_build_object('sub', pr, 'role', 'authenticated')::text), 'true'],
    array['the restricted member: their own row', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'pr=1'],
    array['signed in as a former member who came', '', format(who, json_build_object('sub', pm, 'role', 'authenticated')::text), 'true'],
    array['a former member: nothing', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'none'],
    array['signed in as someone outside', '', format(who, json_build_object('sub', pn, 'role', 'authenticated')::text), 'true'],
    array['outside: nothing', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'none'],
    array['signed in as the second club''s owner', '', format(who, json_build_object('sub', pf, 'role', 'authenticated')::text), 'true'],
    array['their club: only members count, a guest''s check-in is not a row', 'authenticated', format(att, lab, ob, now() - interval '30 days'), 'pf=0'],
    array['signed out again', '', format(who, ''), 'true'],
    array['nobody signed in', 'authenticated', format(att, lab, oa, now() - interval '30 days'), 'none'],
    array['anon', 'anon', format(att, lab, oa, now() - interval '30 days'), 'none'],
    array['the server with nobody signed in', 'service_role', format(att, lab, oa, now() - interval '30 days'), 'none'],
    array['the clubs are deleted', 'service_role', format('delete from public.orgs where id in (%L, %L)', oa, ob), 'ok']
  ];

  begin
    foreach step slice 1 in array steps loop
      ran := ran + 1;
      begin
        if step[2] <> '' then
          execute format('set local role %I', step[2]);
        end if;
        if step[3] like 'select %' or step[3] like '% returning %' then
          execute step[3] into got;
        else
          execute step[3];
          got := 'ok';
        end if;
      exception when others then
        got := sqlstate;
      end;
      reset role;
      if got is distinct from step[4] then
        bad := bad || format(' %s: %s (wanted %s);', step[1], coalesce(got, 'null'), step[4]);
      end if;
    end loop;
    raise exception using errcode = 'P0C42', message = coalesce(nullif(bad, ''), 'ok');
  exception when sqlstate 'P0C42' then
    bad := sqlerrm;
  end;

  if bad is distinct from 'ok' or ran <> array_length(steps, 1) then
    raise exception 'friends-attendance: the behaviour probe (% of % steps):%', ran, array_length(steps, 1), bad;
  end if;
  if exists (select 1 from public.orgs where id in (oa, ob)) or exists (select 1 from public.events where id = any (ev))
     or exists (select 1 from public.friends_going_prefs)
     or exists (select 1 from public.account_restrictions where user_id = any (ids))
     or current_setting('role', true) is distinct from r0
     or coalesce(current_setting('request.jwt.claims', true), '') is distinct from coalesce(c0, '') then
    raise exception 'friends-attendance: the probe left something behind';
  end if;
  raise notice 'friends-attendance: post-check ok (% behaviour steps)', ran;
end $$;

-- 6. tell PostgREST (delivered at commit) -----------------------------------------------
notify pgrst, 'reload schema';

commit;

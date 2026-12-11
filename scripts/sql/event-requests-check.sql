-- event-requests-check.sql: the behaviour tests of "By request" events,
-- invited clubs and calls 13 and 14 (Franky's calls of Dec 11, 2026):
--   supabase/migrations/20261211180000_event_requests.sql
-- One rule, event_part_state, decides who takes part (RSVP, Ask to go, self
-- check-in, reminders); event_visible decides who sees; officers answer
-- requests through event_request_resolve; triggers keep leave, removal,
-- officer blocks and open -> By request flips tidy; a hidden (deleted) event
-- keeps who came.
--
-- LOCAL ONLY. Run it AFTER the file is applied to the local stack:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/sql/event-requests-check.sql
-- Never on production: it writes (and rolls back) accounts, five clubs,
-- events, RSVPs, requests, check-ins, a block and removals, and deletes
-- accounts and clubs to prove the triggers. It refuses any connection that
-- is not the local unix socket (docker exec), and its first line is a psql
-- command, so the Management API and the MCP refuse the file before anything
-- runs. One builder on the local database at a time.
-- Expected last line: event-requests-check: all N cases passed.
-- Nothing is kept: ROLLBACK follows.
--
-- Cases (design section 6):
--   C1  a non-member's direct Going / Interested on a By request event is
--       refused by RLS; a host member's is fine.
--   C2  event_request_ask: asked, already, not_needed, not_found, ended; a
--       browser role 42501.
--   C3  event_request_resolve: approve writes Going, the asker may switch to
--       Interested; forbidden, not_pending, decline, re-ask after decline,
--       approve a declined one; 22023; 42501.
--   C4  grants: own rows only, four columns, no writes, no invited list.
--   C5  invited: who sees it, who takes part, who asks.
--   C6  call 13: removal, an officer's block, a student's block, officers
--       never kept out.
--   C7  call 14: a hidden event: officers only, check-ins stay, the door
--       answers not_found, Settings still lists it.
--   C8  the door: ask_first while waiting, checked_in after approval.
--   C9  an invited event on the Board: P0C27.
--   C10 the two notice kinds' shape.
--   C11 an officer's direct DELETE: ended, checked-in, hidden -> 0 rows;
--       upcoming unchecked -> 1; event_has_checkins for a non-manager.
--   C12 leaving: the host of an invited event, one of two invited clubs, an
--       invited club deleted, a Going member of a By request event, the
--       host club deleted, an account deleted; a removal UPSERT.
--   C13 open -> By request keeps everyone going (same transaction).
--   C14 event_part_state about a missing event / someone else; prune.
--   C15 a hidden event under way can't become a card: P0C23.
-- NOT here: the routes (scripts/event-requests-e2e.mjs, the route tests),
-- the file's own in-file post-check.
--
-- HOW IT ACTS AS SOMEONE. Students: role authenticated + their id in
-- request.jwt.claims, the way PostgREST runs a signed-in request. The
-- routes: role service_role, no claims. Answers: 'ok N' = the statement ran
-- and touched N rows; otherwise the value, or the SQLSTATE that refused it.

-- A psql command: anything that is not psql refuses the file here.
\set ON_ERROR_STOP on

begin;

do $$
begin
  if inet_server_addr() is not null then
    raise exception 'event-requests-check: local only. Run it through docker exec (the unix socket), never against a remote database';
  end if;
  if to_regclass('public.event_requests') is null or to_regprocedure('public.event_part_state(uuid,uuid)') is null then
    raise exception 'event-requests-check: apply 20261211180000_event_requests.sql to the local stack first';
  end if;
end $$;

-- Helpers, in pg_temp: they vanish with the session and the rollback. ---------
create function pg_temp.ok(p_case text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception 'event-requests-check FAILED: % (got "%", expected "%")', p_case, coalesce(p_got, '(null)'), coalesce(p_want, '(null)');
  end if;
  perform set_config('erc.passed', (coalesce(nullif(current_setting('erc.passed', true), ''), '0')::int + 1)::text, true);
  raise notice 'event-requests-check ok: %', p_case;
end $$;
create function pg_temp.run(p_role text, p_who uuid, p_sql text) returns text language plpgsql as $$
declare me text := current_user; n bigint; got text;
begin
  perform set_config('request.jwt.claims', case when p_who is null then '' else json_build_object('sub', p_who, 'role', p_role)::text end, true);
  execute format('set local role %I', p_role);
  begin execute p_sql; get diagnostics n = row_count; got := 'ok ' || n;
  exception when others then got := sqlstate; end;
  execute format('set local role %I', me);
  perform set_config('request.jwt.claims', '', true);
  return got;
end $$;
create function pg_temp.val(p_role text, p_who uuid, p_sql text) returns text language plpgsql as $$
declare me text := current_user; got text;
begin
  perform set_config('request.jwt.claims', case when p_who is null then '' else json_build_object('sub', p_who, 'role', p_role)::text end, true);
  execute format('set local role %I', p_role);
  begin execute p_sql into got; exception when others then got := sqlstate; end;
  execute format('set local role %I', me);
  perform set_config('request.jwt.claims', '', true);
  return got;
end $$;
create function pg_temp.keep(k text, v uuid) returns void language sql as $$ select set_config('erc.' || k, v::text, true) $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select nullif(current_setting('erc.' || k, true), '')::uuid $$;
create function pg_temp.as_(who text, p_sql text) returns text language sql as $$
  select pg_temp.val('authenticated', pg_temp.id(who), p_sql) $$;
create function pg_temp.do_(who text, p_sql text) returns text language sql as $$
  select pg_temp.run('authenticated', pg_temp.id(who), p_sql) $$;
create function pg_temp.svc(p_sql text) returns text language sql as $$
  select pg_temp.val('service_role', null, p_sql) $$;
-- event_part_state as the routes ask it (service role).
create function pg_temp.part(ev text, who text) returns text language sql as $$
  select pg_temp.svc(format('select public.event_part_state(%L::uuid, %L::uuid)', pg_temp.id(ev), pg_temp.id(who))) $$;
create function pg_temp.ask(who text, ev text) returns text language sql as $$
  select pg_temp.svc(format('select public.event_request_ask(%L::uuid, %L::uuid)', pg_temp.id(who), pg_temp.id(ev))) $$;
create function pg_temp.answer(officer text, ev text, who text, act text) returns text language sql as $$
  select pg_temp.svc(format('select public.event_request_resolve(%L::uuid, %L::uuid, %L::uuid, %L)',
                            pg_temp.id(officer), pg_temp.id(ev), pg_temp.id(who), act)) $$;
-- How many rows of the event the person sees through RLS (event_visible).
create function pg_temp.sees(who text, ev text) returns text language sql as $$
  select pg_temp.as_(who, format('select count(*)::text from public.events where id = %L', pg_temp.id(ev))) $$;
-- An RSVP written straight over PostgREST, as the person.
create function pg_temp.rsvp(who text, ev text, st text) returns text language sql as $$
  select pg_temp.do_(who, format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, %L)',
                                 pg_temp.id(ev), pg_temp.id(who), st)) $$;
-- The truth, read as postgres.
create function pg_temp.rsvp_of(who text, ev text) returns text language sql as $$
  select coalesce((select status from public.rsvps where user_id = pg_temp.id(who) and event_id = pg_temp.id(ev)), 'none') $$;
create function pg_temp.req_of(who text, ev text) returns text language sql as $$
  select coalesce((select status from public.event_requests where user_id = pg_temp.id(who) and event_id = pg_temp.id(ev)), 'none') $$;
-- The live check-in code of an event's open session.
create function pg_temp.code_now(ev text) returns text language sql as $$
  select d.code from public.event_checkin_sessions s,
         public.event_checkin_derive(s.secret, s.event_id, floor(extract(epoch from now()) / 30)::bigint) d
   where s.event_id = pg_temp.id(ev) $$;
create function pg_temp.door(who text, ev text) returns text language sql as $$
  select pg_temp.svc(format('select public.event_checkin_self_as(%L::uuid, %L::uuid, %L::text, null::text)',
                            pg_temp.id(who), pg_temp.id(ev), coalesce(pg_temp.code_now(ev), '0000'))) $$;

-- Fixtures: accounts (all accepted the Terms). --------------------------------
do $$
declare k text; u uuid;
begin
  foreach k in array array['owner','admin','member','m2','m3','m4','aowner','ivm','inv2','invc','md','follower',
                           's1','s2','s3','s4','s5','s6','s7','padmin','gone'] loop
    u := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'erc-' || k || '-' || left(u::text, 8) || '@example.test',
            jsonb_build_object('full_name', 'ERC ' || k, 'terms_version', '2026-01-01', 'age_attested', true),
            now(), now());
    perform pg_temp.keep(k, u);
  end loop;
  -- Owners and officers have confirmed a school email (20261210150000).
  update public.users set school_verified = true where id in (pg_temp.id('owner'), pg_temp.id('admin'), pg_temp.id('aowner'));
  update public.users set is_platform_admin = true where id = pg_temp.id('padmin');
  perform pg_temp.ok('fixture: 21 accounts with the Terms',
    (select count(*)::text from public.users where terms_accepted_at is not null and age_attested_at is not null
        and id in (select nullif(current_setting('erc.' || x, true), '')::uuid
                     from unnest(array['owner','admin','member','m2','m3','m4','aowner','ivm','inv2','invc','md','follower',
                                       's1','s2','s3','s4','s5','s6','s7','padmin','gone']) x)), '21');
end $$;

-- Fixtures: the host club, four other clubs, members, a follower. -------------
do $$
declare k text; v uuid;
begin
  foreach k in array array['host','cA','cB','cC','cD'] loop
    v := gen_random_uuid();
    perform pg_temp.keep(k, v);
    insert into public.orgs (id, handle, name, owner_id, join_policy, is_public, campus_id, school, verified)
    values (v, 'erc_' || lower(k) || '_' || left(v::text, 8), 'ERC ' || k,
            case k when 'host' then pg_temp.id('owner') else pg_temp.id('aowner') end,
            'invite', true, 'indianapolis', 'IU Indianapolis', true);
  end loop;
  insert into public.org_members (org_id, user_id, role) values
    (pg_temp.id('host'), pg_temp.id('owner'), 'owner'), (pg_temp.id('host'), pg_temp.id('admin'), 'admin'),
    (pg_temp.id('host'), pg_temp.id('member'), 'member'), (pg_temp.id('host'), pg_temp.id('m2'), 'member'),
    (pg_temp.id('host'), pg_temp.id('m3'), 'member'), (pg_temp.id('host'), pg_temp.id('m4'), 'member'),
    (pg_temp.id('cA'), pg_temp.id('aowner'), 'owner'), (pg_temp.id('cA'), pg_temp.id('ivm'), 'member'),
    (pg_temp.id('cA'), pg_temp.id('inv2'), 'member'),
    (pg_temp.id('cB'), pg_temp.id('aowner'), 'owner'), (pg_temp.id('cB'), pg_temp.id('inv2'), 'member'),
    (pg_temp.id('cC'), pg_temp.id('aowner'), 'owner'), (pg_temp.id('cC'), pg_temp.id('invc'), 'member'),
    (pg_temp.id('cD'), pg_temp.id('aowner'), 'owner'), (pg_temp.id('cD'), pg_temp.id('md'), 'member');
  insert into public.org_followers (org_id, user_id) values (pg_temp.id('host'), pg_temp.id('follower'))
  on conflict do nothing;
  perform pg_temp.svc(format('select public.chat_repair_club(%L)', pg_temp.id('host')));
  perform pg_temp.keep('board', (select id from public.channels where org_id = pg_temp.id('host') and kind = 'board'));
  perform pg_temp.keep('lounge', (select id from public.channels where org_id = pg_temp.id('host') and kind = 'lounge'));
  perform pg_temp.ok('fixture: five clubs, 15 member rows, the host''s Board and Lounge',
    (select count(*)::text from public.org_members where org_id in (pg_temp.id('host'), pg_temp.id('cA'), pg_temp.id('cB'), pg_temp.id('cC'), pg_temp.id('cD')))
    || '/' || (pg_temp.id('board') is not null)::text || '/' || (pg_temp.id('lounge') is not null)::text, '15/true/true');
end $$;

-- Fixtures: events. -------------------------------------------------------------
-- name, visibility, admission, starts (from now), ends (from now), club.
do $$
declare
  r record; v uuid;
begin
  for r in select * from (values
      ('req',      'everyone', 'request', interval '1 day',      interval '1 day 2 hours', 'host'),
      ('open',     'everyone', 'open',    interval '1 day',      interval '1 day 2 hours', 'host'),
      ('open2',    'everyone', 'open',    interval '1 day',      interval '1 day 2 hours', 'host'),
      ('open3',    'everyone', 'open',    interval '1 day',      interval '1 day 2 hours', 'host'),
      ('inv',      'invited',  'open',    interval '1 day',      interval '1 day 2 hours', 'host'),
      ('invreq',   'invited',  'request', interval '1 day',      interval '1 day 2 hours', 'host'),
      ('mem',      'members',  'open',    interval '1 day',      interval '1 day 2 hours', 'host'),
      ('livereq',  'everyone', 'request', interval '-30 minutes', interval '2 hours',      'host'),
      ('liveopen', 'everyone', 'open',    interval '-30 minutes', interval '2 hours',      'host'),
      ('hide',     'everyone', 'open',    interval '-30 minutes', interval '2 hours',      'host'),
      ('ended',    'everyone', 'request', interval '-5 hours',    interval '-3 hours',     'host'),
      ('spare',    'everyone', 'open',    interval '2 days',      interval '2 days 2 hours', 'host'),
      ('dreq',     'everyone', 'request', interval '1 day',      interval '1 day 2 hours', 'cD')
    ) as t (k, vis, adm, s, e, club)
  loop
    v := gen_random_uuid();
    perform pg_temp.keep(r.k, v);
    insert into public.events (id, org_id, creator_id, title, starts_at, ends_at, location, visibility, admission)
    values (v, pg_temp.id(r.club), case r.club when 'host' then pg_temp.id('owner') else pg_temp.id('aowner') end,
            'ERC ' || r.k, now() + r.s, now() + r.e, 'x', r.vis, r.adm);
  end loop;
  insert into public.event_invited_clubs (event_id, org_id) values
    (pg_temp.id('inv'), pg_temp.id('cA')), (pg_temp.id('inv'), pg_temp.id('cB')), (pg_temp.id('inv'), pg_temp.id('cC')),
    (pg_temp.id('invreq'), pg_temp.id('cA'));
  -- Who came: the member checked in at the two live open events.
  insert into public.event_checkins (event_id, user_id) values
    (pg_temp.id('liveopen'), pg_temp.id('member')), (pg_temp.id('hide'), pg_temp.id('member'));
  perform pg_temp.ok('fixture: 13 events, 4 invites, 2 check-ins',
    (select count(*)::text from public.events where title like 'ERC %' and id in (select pg_temp.id(x) from
       unnest(array['req','open','open2','open3','inv','invreq','mem','livereq','liveopen','hide','ended','spare','dreq']) x))
    || '/' || (select count(*)::text from public.event_invited_clubs where event_id in (pg_temp.id('inv'), pg_temp.id('invreq')))
    || '/' || (select count(*)::text from public.event_checkins where event_id in (pg_temp.id('liveopen'), pg_temp.id('hide'))),
    '13/4/2');
  perform pg_temp.ok('fixture: a third visibility and a mode pair are refused by CHECK',
    pg_temp.svc(format('update public.events set visibility = %L where id = %L', 'friends', pg_temp.id('open')))
    || '/' || pg_temp.svc(format('update public.events set admission = %L where id = %L', 'request', pg_temp.id('mem')))
    || '/' || pg_temp.svc(format('update public.events set admission = %L where id = %L', 'maybe', pg_temp.id('open'))),
    '23514/23514/23514');
end $$;

-- C1. RSVPs on a By request event go through the database's rule ----------------
do $$
begin
  perform pg_temp.ok('C1 a non-member''s direct Going on a By request event: refused by RLS', pg_temp.rsvp('s1', 'req', 'going'), '42501');
  perform pg_temp.ok('C1 and Interested too', pg_temp.rsvp('s1', 'req', 'maybe'), '42501');
  perform pg_temp.ok('C1 a host member just goes', pg_temp.rsvp('member', 'req', 'going'), 'ok 1');
  perform pg_temp.ok('C1 an open Everyone event takes anyone (control)', pg_temp.rsvp('s1', 'open', 'going'), 'ok 1');
  perform pg_temp.ok('C1 part state: a stranger must ask, a member is in', pg_temp.part('req', 's1') || '/' || pg_temp.part('req', 'member'), 'ask/ok');
end $$;

-- C2. Ask to go ------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('C2 a student asks', pg_temp.ask('s2', 'req'), 'asked');
  perform pg_temp.ok('C2 asking twice is the same request', pg_temp.ask('s2', 'req'), 'already');
  perform pg_temp.ok('C2 one pending row, no answer time', pg_temp.req_of('s2', 'req')
    || '/' || (select (resolved_at is null)::text from public.event_requests where user_id = pg_temp.id('s2') and event_id = pg_temp.id('req')), 'pending/true');
  perform pg_temp.ok('C2 still has to wait (pending is not approved)', pg_temp.part('req', 's2'), 'ask');
  perform pg_temp.ok('C2 a host member doesn''t need to ask', pg_temp.ask('member', 'req'), 'not_needed');
  perform pg_temp.ok('C2 nor anyone on an open event', pg_temp.ask('s1', 'open'), 'not_needed');
  perform pg_temp.ok('C2 a Members only event, for a stranger', pg_temp.ask('s1', 'mem'), 'not_found');
  perform pg_temp.ok('C2 an event that has ended', pg_temp.ask('s2', 'ended'), 'ended');
  perform pg_temp.ok('C2 a missing event', pg_temp.svc(format('select public.event_request_ask(%L::uuid, %L::uuid)', pg_temp.id('s2'), gen_random_uuid())), 'not_found');
  perform pg_temp.ok('C2 a signed-in browser can''t call it (42501)',
    pg_temp.as_('s2', format('select public.event_request_ask(%L::uuid, %L::uuid)', pg_temp.id('s2'), pg_temp.id('req'))), '42501');
  perform pg_temp.ok('C2 nor a signed-out one',
    pg_temp.val('anon', null, format('select public.event_request_ask(%L::uuid, %L::uuid)', pg_temp.id('s2'), pg_temp.id('req'))), '42501');
end $$;

-- C3. Officers answer -------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('C3 a member who is not an officer can''t answer', pg_temp.answer('member', 'req', 's2', 'approve'), 'forbidden');
  perform pg_temp.ok('C3 the owner approves', pg_temp.answer('owner', 'req', 's2', 'approve'), 'approved');
  perform pg_temp.ok('C3 approved, Going, and now in',
    pg_temp.req_of('s2', 'req') || '/' || pg_temp.rsvp_of('s2', 'req') || '/' || pg_temp.part('req', 's2'), 'approved/going/ok');
  perform pg_temp.ok('C3 the asker switches to Interested on their own client',
    pg_temp.do_('s2', format('update public.rsvps set status = %L where event_id = %L and user_id = %L', 'maybe', pg_temp.id('req'), pg_temp.id('s2'))), 'ok 1');
  perform pg_temp.ok('C3 declining an approved request: already answered', pg_temp.answer('owner', 'req', 's2', 'decline'), 'not_pending');
  perform pg_temp.ok('C3 approving it again: already answered', pg_temp.answer('admin', 'req', 's2', 'approve'), 'not_pending');
  perform pg_temp.ok('C3 asking again after approval says so', pg_temp.ask('s2', 'req'), 'approved');
  perform pg_temp.ok('C3 another student asks, an officer declines', pg_temp.ask('s3', 'req') || '/' || pg_temp.answer('admin', 'req', 's3', 'decline'), 'asked/declined');
  perform pg_temp.ok('C3 no re-asking after a decline, no RSVP either', pg_temp.ask('s3', 'req') || '/' || pg_temp.rsvp('s3', 'req', 'going'), 'declined/42501');
  perform pg_temp.ok('C3 the owner changes their mind', pg_temp.answer('owner', 'req', 's3', 'approve') || '/' || pg_temp.rsvp_of('s3', 'req'), 'approved/going');
  perform pg_temp.ok('C3 no request, nothing to answer', pg_temp.answer('owner', 'req', 's7', 'approve'), 'not_found');
  insert into public.event_requests (event_id, user_id) values (pg_temp.id('ended'), pg_temp.id('s7'));
  perform pg_temp.ok('C3 a request on an event that has ended', pg_temp.answer('owner', 'ended', 's7', 'approve'), 'ended');
  perform pg_temp.ok('C3 a bad action (22023)', pg_temp.answer('owner', 'req', 's2', 'maybe'), '22023');
  perform pg_temp.ok('C3 a signed-in browser can''t call it (42501)',
    pg_temp.as_('owner', format('select public.event_request_resolve(%L::uuid, %L::uuid, %L::uuid, %L)',
                                pg_temp.id('owner'), pg_temp.id('req'), pg_temp.id('s3'), 'approve')), '42501');
end $$;

-- C4. Grants are the boundary ------------------------------------------------------
do $$
begin
  perform pg_temp.ok('C4 an asker sees their own row only', pg_temp.as_('s2', 'select count(*)::text from public.event_requests'), '1');
  perform pg_temp.ok('C4 an officer''s client sees nobody''s', pg_temp.as_('owner', 'select count(*)::text from public.event_requests'), '0');
  perform pg_temp.ok('C4 their status and when they asked',
    pg_temp.as_('s2', 'select status || ''/'' || (asked_at is not null)::text from public.event_requests'), 'approved/true');
  perform pg_temp.ok('C4 not when it was answered', pg_temp.as_('s2', 'select resolved_at::text from public.event_requests'), '42501');
  perform pg_temp.ok('C4 no insert',
    pg_temp.do_('s2', format('insert into public.event_requests (event_id, user_id) values (%L, %L)', pg_temp.id('open'), pg_temp.id('s2'))), '42501');
  perform pg_temp.ok('C4 no update', pg_temp.do_('s3', 'update public.event_requests set status = ''pending'''), '42501');
  perform pg_temp.ok('C4 no delete', pg_temp.do_('s2', 'delete from public.event_requests'), '42501');
  perform pg_temp.ok('C4 the invited list is server only', pg_temp.as_('ivm', 'select count(*)::text from public.event_invited_clubs'), '42501');
  perform pg_temp.ok('C4 signed out: nothing', pg_temp.val('anon', null, 'select count(*)::text from public.event_requests'), '42501');
end $$;

-- C5. Invited clubs ----------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('C5 who sees an invited event: invited member, follower, host member, stranger, platform admin, owner',
    pg_temp.sees('ivm', 'inv') || pg_temp.sees('follower', 'inv') || pg_temp.sees('member', 'inv')
    || pg_temp.sees('s1', 'inv') || pg_temp.sees('padmin', 'inv') || pg_temp.sees('owner', 'inv'), '101011');
  perform pg_temp.ok('C5 no counts for someone outside', pg_temp.as_('follower',
    format('select count(*)::text from public.event_rsvp_counts(array[%L]::uuid[])', pg_temp.id('inv'))), '0');
  perform pg_temp.ok('C5 who takes part: invited member ok, follower outside, admin outside',
    pg_temp.part('inv', 'ivm') || '/' || pg_temp.part('inv', 'follower') || '/' || pg_temp.part('inv', 'padmin'), 'ok/outside/outside');
  perform pg_temp.ok('C5 invited + By request: the invited member asks, a host member is in',
    pg_temp.part('invreq', 'ivm') || '/' || pg_temp.part('invreq', 'member'), 'ask/ok');
  perform pg_temp.ok('C5 RSVPs: invited member yes, follower no, invited member on the By request one no',
    pg_temp.rsvp('ivm', 'inv', 'going') || '/' || pg_temp.rsvp('follower', 'inv', 'going') || '/' || pg_temp.rsvp('ivm', 'invreq', 'going'),
    'ok 1/42501/42501');
  perform pg_temp.ok('C5 asks: the invited member yes, the follower can''t see it', pg_temp.ask('ivm', 'invreq') || '/' || pg_temp.ask('follower', 'invreq'), 'asked/not_found');
  perform pg_temp.ok('C5 more Going: a host member, a member of two invited clubs, a member of the third',
    pg_temp.rsvp('m2', 'inv', 'going') || '/' || pg_temp.rsvp('inv2', 'inv', 'going') || '/' || pg_temp.rsvp('invc', 'inv', 'going'), 'ok 1/ok 1/ok 1');
  update public.orgs set hidden_at = now() where id = pg_temp.id('host');
  perform pg_temp.ok('C5 the host club hidden: invited members stop seeing it, its members don''t',
    pg_temp.sees('ivm', 'inv') || pg_temp.sees('member', 'inv'), '01');
  update public.orgs set hidden_at = null where id = pg_temp.id('host');
end $$;

-- C6. Call 13: removed, or blocked by one of the club's officers ----------------------
do $$
begin
  -- A member with a Going RSVP is taken out (the route records the removal, then deletes the row).
  perform pg_temp.ok('C6 setup: a member says Going; the owner opens check-in at the live event',
    pg_temp.rsvp('m4', 'open', 'going') || '/' || pg_temp.as_('owner', format('select public.event_checkin_open(%L)::text', pg_temp.id('liveopen'))), 'ok 1/open');
  insert into public.org_removals (org_id, user_id, removed_by) values (pg_temp.id('host'), pg_temp.id('m4'), pg_temp.id('owner'));
  perform pg_temp.ok('C6 the removal goes through (service role)',
    pg_temp.run('service_role', null, format('delete from public.org_members where org_id = %L and user_id = %L', pg_temp.id('host'), pg_temp.id('m4'))), 'ok 1');
  perform pg_temp.ok('C6 removed: the upcoming RSVP is gone, and they are kept out',
    pg_temp.rsvp_of('m4', 'open') || '/' || pg_temp.part('open', 'm4'), 'none/kept_out');
  perform pg_temp.ok('C6 removed: RSVP, ask and the door all refuse',
    pg_temp.rsvp('m4', 'open', 'going') || '/' || pg_temp.ask('m4', 'req') || '/' || pg_temp.door('m4', 'liveopen'), '42501/unavailable/unavailable');
  perform pg_temp.ok('C6 removed: still sees the Everyone event (listings untouched)', pg_temp.sees('m4', 'open'), '1');
  -- A non-member with a waiting request is removed (a follower, say): the trigger drops it.
  perform pg_temp.ok('C6 setup: a student asks', pg_temp.ask('s5', 'req'), 'asked');
  insert into public.org_removals (org_id, user_id, removed_by) values (pg_temp.id('host'), pg_temp.id('s5'), pg_temp.id('owner'));
  perform pg_temp.ok('C6 a removal drops their request', pg_temp.req_of('s5', 'req'), 'none');
  -- An officer's block, written on the officer's own client.
  perform pg_temp.ok('C6 setup: another student Going and asking',
    pg_temp.rsvp('s6', 'open', 'going') || '/' || pg_temp.ask('s6', 'req'), 'ok 1/asked');
  perform pg_temp.ok('C6 an officer blocks them (cookie client)',
    pg_temp.do_('admin', format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L)', pg_temp.id('admin'), pg_temp.id('s6'))), 'ok 1');
  perform pg_temp.ok('C6 their upcoming RSVP and request are gone, and they are kept out',
    pg_temp.rsvp_of('s6', 'open') || '/' || pg_temp.req_of('s6', 'req') || '/' || pg_temp.part('open', 's6'), 'none/none/kept_out');
  perform pg_temp.ok('C14 only theirs: the member''s and another student''s RSVPs stay',
    pg_temp.rsvp_of('member', 'req') || '/' || pg_temp.rsvp_of('s1', 'open'), 'going/going');
  -- A student blocking an officer keeps nobody out (one-way).
  perform pg_temp.ok('C6 a student blocks the owner',
    pg_temp.do_('s1', format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L)', pg_temp.id('s1'), pg_temp.id('owner'))), 'ok 1');
  perform pg_temp.ok('C6 the student is still in, still Going', pg_temp.part('open', 's1') || '/' || pg_temp.rsvp_of('s1', 'open'), 'ok/going');
  -- An officer is never kept out of their own club's events.
  perform pg_temp.ok('C6 setup: the admin says Going', pg_temp.rsvp('admin', 'open', 'going'), 'ok 1');
  perform pg_temp.ok('C6 the owner blocks the admin',
    pg_temp.do_('owner', format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L)', pg_temp.id('owner'), pg_temp.id('admin'))), 'ok 1');
  perform pg_temp.ok('C6 the admin is still in, still Going', pg_temp.part('open', 'admin') || '/' || pg_temp.rsvp_of('admin', 'open'), 'ok/going');
end $$;

-- C7. Call 14: a hidden event keeps who came ------------------------------------------
do $$
begin
  perform pg_temp.ok('C7 the route hides it (service role)',
    pg_temp.run('service_role', null, format('update public.events set deleted_at = now(), cover_key = null where id = %L and deleted_at is null', pg_temp.id('hide'))), 'ok 1');
  perform pg_temp.ok('C7 who sees it: member, owner, admin, stranger, platform admin',
    pg_temp.sees('member', 'hide') || pg_temp.sees('owner', 'hide') || pg_temp.sees('admin', 'hide')
    || pg_temp.sees('s1', 'hide') || pg_temp.sees('padmin', 'hide'), '01100');
  perform pg_temp.ok('C7 the check-in is still there', (select count(*)::text from public.event_checkins where event_id = pg_temp.id('hide')), '1');
  perform pg_temp.ok('C7 Settings still lists it for the person',
    pg_temp.as_('member', format('select count(*)::text from public.event_checkin_mine() where event_id = %L', pg_temp.id('hide'))), '1');
  perform pg_temp.ok('C7 the door, an RSVP and an ask: nobody takes part',
    pg_temp.door('member', 'hide') || '/' || pg_temp.rsvp('member', 'hide', 'going') || '/' || pg_temp.ask('s1', 'hide') || '/' || pg_temp.part('hide', 'owner'),
    'not_found/42501/not_found/outside');
end $$;

-- C8. The door of a By request event ---------------------------------------------------
do $$
begin
  perform pg_temp.ok('C8 the owner opens check-in', pg_temp.as_('owner', format('select public.event_checkin_open(%L)::text', pg_temp.id('livereq'))), 'open');
  perform pg_temp.ok('C8 never asked, then waiting: ask first',
    pg_temp.door('s7', 'livereq') || '/' || pg_temp.ask('s7', 'livereq') || '/' || pg_temp.door('s7', 'livereq'), 'ask_first/asked/ask_first');
  perform pg_temp.ok('C8 approved at the door, then checked in',
    pg_temp.answer('owner', 'livereq', 's7', 'approve') || '/' || pg_temp.door('s7', 'livereq'), 'approved/checked_in');
  perform pg_temp.ok('C8 a host member checks in without asking', pg_temp.door('m3', 'livereq'), 'checked_in');
end $$;

-- C9. Only Everyone events on the Board -------------------------------------------------
do $$
declare card constant text := 'select (public.chat_create_event_card(%L::uuid, %L::uuid, %L::uuid, null, %L) is not null)::text';
begin
  perform pg_temp.ok('C9 an invited event on the Board: P0C27',
    pg_temp.svc(format(card, pg_temp.id('board'), pg_temp.id('owner'), pg_temp.id('inv'), 'Event: ERC inv')), 'P0C27');
  perform pg_temp.ok('C9 in the Lounge: a card',
    pg_temp.svc(format(card, pg_temp.id('lounge'), pg_temp.id('owner'), pg_temp.id('inv'), 'Event: ERC inv')), 'true');
  perform pg_temp.ok('C9 a By request Everyone event may go on the Board',
    pg_temp.svc(format(card, pg_temp.id('board'), pg_temp.id('owner'), pg_temp.id('req'), 'Event: ERC req')), 'true');
  perform pg_temp.ok('C15 a hidden event under way: P0C23',
    pg_temp.svc(format(card, pg_temp.id('lounge'), pg_temp.id('owner'), pg_temp.id('hide'), 'Event: ERC hide')), 'P0C23');
end $$;

-- C10. The two notice kinds ---------------------------------------------------------------
do $$
declare ins constant text := 'insert into public.notifications (user_id, actor_id, type, event_id, org_id) values (%L, %L, %L, %L, %L)';
begin
  perform pg_temp.ok('C10 event_request with its event and club',
    pg_temp.run('service_role', null, format(ins, pg_temp.id('owner'), pg_temp.id('s2'), 'event_request', pg_temp.id('req'), pg_temp.id('host'))), 'ok 1');
  perform pg_temp.ok('C10 event_request_approved with its event and club',
    pg_temp.run('service_role', null, format(ins, pg_temp.id('s2'), pg_temp.id('owner'), 'event_request_approved', pg_temp.id('req'), pg_temp.id('host'))), 'ok 1');
  perform pg_temp.ok('C10 event_request without its event: refused',
    pg_temp.run('service_role', null, format(ins, pg_temp.id('owner'), pg_temp.id('s2'), 'event_request', null, pg_temp.id('host'))), '23514');
  perform pg_temp.ok('C10 event_request_approved without its club: refused',
    pg_temp.run('service_role', null, format(ins, pg_temp.id('s2'), pg_temp.id('owner'), 'event_request_approved', pg_temp.id('req'), null)), '23514');
end $$;

-- C11. An officer's direct DELETE can't erase who came ----------------------------------
do $$
declare del constant text := 'delete from public.events where id = %L';
begin
  perform pg_temp.ok('C11 the owner''s direct DELETE: ended, checked in, hidden -> 0 rows each',
    pg_temp.do_('owner', format(del, pg_temp.id('ended'))) || '/' || pg_temp.do_('owner', format(del, pg_temp.id('liveopen')))
    || '/' || pg_temp.do_('owner', format(del, pg_temp.id('hide'))), 'ok 0/ok 0/ok 0');
  perform pg_temp.ok('C11 an upcoming event nobody checked in at: 1 row', pg_temp.do_('owner', format(del, pg_temp.id('spare'))), 'ok 1');
  perform pg_temp.ok('C11 the three are still there, with their check-ins',
    (select count(*)::text from public.events where id in (pg_temp.id('ended'), pg_temp.id('liveopen'), pg_temp.id('hide')))
    || '/' || (select count(*)::text from public.event_checkins where event_id in (pg_temp.id('liveopen'), pg_temp.id('hide'))), '3/2');
  perform pg_temp.ok('C11 event_has_checkins: a member, the owner, signed out, the service role',
    pg_temp.as_('member', format('select public.event_has_checkins(%L)::text', pg_temp.id('liveopen')))
    || '/' || pg_temp.as_('owner', format('select public.event_has_checkins(%L)::text', pg_temp.id('liveopen')))
    || '/' || pg_temp.val('anon', null, format('select public.event_has_checkins(%L)::text', pg_temp.id('liveopen')))
    || '/' || pg_temp.svc(format('select public.event_has_checkins(%L)::text', pg_temp.id('liveopen'))), 'false/true/false/true');
end $$;

-- C12. Leaving, being taken out, a club or an account deleted ---------------------------
do $$
declare leave constant text := 'delete from public.org_members where org_id = %L and user_id = %L';
begin
  perform pg_temp.ok('C12 a host member leaves: their RSVP to the invited event goes',
    pg_temp.do_('m2', format(leave, pg_temp.id('host'), pg_temp.id('m2'))) || '/' || pg_temp.rsvp_of('m2', 'inv'), 'ok 1/none');
  perform pg_temp.ok('C12 a member of two invited clubs leaves one: still Going',
    pg_temp.do_('inv2', format(leave, pg_temp.id('cA'), pg_temp.id('inv2'))) || '/' || pg_temp.rsvp_of('inv2', 'inv'), 'ok 1/going');
  perform pg_temp.ok('C12 a member of one invited club leaves it: RSVP and request go',
    pg_temp.do_('ivm', format(leave, pg_temp.id('cA'), pg_temp.id('ivm'))) || '/' || pg_temp.rsvp_of('ivm', 'inv') || '/' || pg_temp.req_of('ivm', 'invreq'),
    'ok 1/none/none');
  perform pg_temp.ok('C12 an invited club is deleted: its members'' RSVPs go, its invite too',
    pg_temp.run('service_role', null, format('delete from public.orgs where id = %L', pg_temp.id('cC'))) || '/' || pg_temp.rsvp_of('invc', 'inv'), 'ok 1/none');
  perform pg_temp.ok('C12 and the invite to it went with it',
    (select count(*)::text from public.event_invited_clubs where event_id = pg_temp.id('inv')), '2');
  perform pg_temp.ok('C12 a Going member of a By request event leaves: approved, still Going, still in',
    pg_temp.rsvp('m3', 'req', 'going') || '/' || pg_temp.do_('m3', format(leave, pg_temp.id('host'), pg_temp.id('m3')))
    || '/' || pg_temp.req_of('m3', 'req') || '/' || pg_temp.rsvp_of('m3', 'req') || '/' || pg_temp.part('req', 'm3'),
    'ok 1/ok 1/approved/going/ok');
  perform pg_temp.ok('C12 a host club with a By request event and a Going member is deleted: no error',
    pg_temp.rsvp('md', 'dreq', 'going') || '/' || pg_temp.run('service_role', null, format('delete from public.orgs where id = %L', pg_temp.id('cD'))), 'ok 1/ok 1');
  perform pg_temp.ok('C12 its event went with it', (select count(*)::text from public.events where id = pg_temp.id('dreq')), '0');
  insert into public.org_members (org_id, user_id, role) values (pg_temp.id('host'), pg_temp.id('gone'), 'member');
  insert into public.rsvps (event_id, user_id, status) values (pg_temp.id('req'), pg_temp.id('gone'), 'going');
  delete from auth.users where id = pg_temp.id('gone');
  perform pg_temp.ok('C12 a Going member''s account is deleted (as Auth does): no error, nothing left',
    pg_temp.rsvp_of('gone', 'req') || '/' || pg_temp.req_of('gone', 'req'), 'none/none');
  insert into public.event_requests (event_id, user_id) values (pg_temp.id('req'), pg_temp.id('s5'));
  insert into public.org_removals (org_id, user_id, removed_by) values (pg_temp.id('host'), pg_temp.id('s5'), pg_temp.id('admin'))
  on conflict (org_id, user_id) do update set removed_by = excluded.removed_by, removed_at = now();
  perform pg_temp.ok('C12 a removal UPSERT on an existing row drops requests too', pg_temp.req_of('s5', 'req'), 'none');
end $$;

-- C13. open -> By request keeps everyone going ---------------------------------------------
do $$
begin
  perform pg_temp.ok('C13 setup: a stranger Going, another Interested, a third Can''t go, a member Going',
    pg_temp.rsvp('s1', 'open2', 'going') || '/' || pg_temp.rsvp('s7', 'open2', 'maybe') || '/' || pg_temp.rsvp('s3', 'open2', 'no')
    || '/' || pg_temp.rsvp('member', 'open2', 'going'), 'ok 1/ok 1/ok 1/ok 1');
  perform pg_temp.ok('C13 the route makes it By request',
    pg_temp.run('service_role', null, format('update public.events set admission = %L where id = %L', 'request', pg_temp.id('open2'))), 'ok 1');
  perform pg_temp.ok('C13 stored approvals: Going and Interested yes, Can''t go and the member no',
    pg_temp.req_of('s1', 'open2') || '/' || pg_temp.req_of('s7', 'open2') || '/' || pg_temp.req_of('s3', 'open2') || '/' || pg_temp.req_of('member', 'open2'),
    'approved/approved/none/none');
  perform pg_temp.ok('C13 who is in: the stranger yes, a new student asks',
    pg_temp.part('open2', 's1') || '/' || pg_temp.part('open2', 's2'), 'ok/ask');
end $$;

-- C14. Nothing learned about anyone else; the prune --------------------------------------
do $$
begin
  perform pg_temp.ok('C14 a missing event, as a signed-in browser: outside',
    pg_temp.as_('s1', format('select public.event_part_state(%L::uuid, %L::uuid)', gen_random_uuid(), pg_temp.id('s1'))), 'outside');
  perform pg_temp.ok('C14 about someone else: outside; about itself: the truth; signed out: outside',
    pg_temp.as_('s1', format('select public.event_part_state(%L::uuid, %L::uuid)', pg_temp.id('req'), pg_temp.id('s2')))
    || '/' || pg_temp.as_('s2', format('select public.event_part_state(%L::uuid, %L::uuid)', pg_temp.id('req'), pg_temp.id('s2')))
    || '/' || pg_temp.val('anon', null, format('select public.event_part_state(%L::uuid, %L::uuid)', pg_temp.id('req'), pg_temp.id('s2'))),
    'outside/ok/outside');
  perform pg_temp.ok('C14 setup: a stranger and a member Going',
    pg_temp.rsvp('s2', 'open3', 'going') || '/' || pg_temp.rsvp('member', 'open3', 'going'), 'ok 1/ok 1');
  perform pg_temp.ok('C14 the route narrows it to Members only, then prunes: one row',
    pg_temp.run('service_role', null, format('update public.events set visibility = %L where id = %L', 'members', pg_temp.id('open3')))
    || '/' || pg_temp.svc(format('select public.event_prune_audience(%L::uuid)::text', pg_temp.id('open3'))), 'ok 1/1');
  perform pg_temp.ok('C14 the stranger''s RSVP went, the member''s stayed',
    pg_temp.rsvp_of('s2', 'open3') || '/' || pg_temp.rsvp_of('member', 'open3'), 'none/going');
  perform pg_temp.ok('C14 a hidden event is never pruned; a browser can''t prune (42501)',
    pg_temp.svc(format('select public.event_prune_audience(%L::uuid)::text', pg_temp.id('hide')))
    || '/' || pg_temp.as_('owner', format('select public.event_prune_audience(%L::uuid)::text', pg_temp.id('open3'))), '0/42501');
end $$;

do $$ begin
  raise notice 'event-requests-check: all % cases passed', current_setting('erc.passed', true);
end $$;

rollback;

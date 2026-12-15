-- event-updates-handover-check.sql: the behaviour tests of "Send an update"
-- and "Hand the club to someone else" (the contract:
-- handoffs/2026-12-14-event-updates-and-handover/SPEC.md):
--   supabase/migrations/20261215100000_event_updates_and_handover.sql
-- An update reaches everyone Going and nobody else, 3 per event ever, decided
-- in one transaction. A hand-over moves orgs.owner_id and both member rows
-- together; after every step here the club has exactly one owner row and it
-- is owner_id.
--
-- LOCAL ONLY. Run it AFTER the file is applied to the local stack:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/sql/event-updates-handover-check.sql
-- Never on production: it writes (and rolls back) accounts, clubs, events,
-- RSVPs, updates and offers, and deletes accounts and clubs to prove the
-- cascades. It refuses any connection that is not the local unix socket
-- (docker exec), and its first line is a psql command, so the Management API
-- and the MCP refuse the file before anything runs.
-- Expected last line: event-updates-handover-check: all N cases passed.
-- Nothing is kept: ROLLBACK follows.
--
-- Cases:
--   U1  who it reaches: a Going person outside the club yes; the sender,
--       Interested, Can't go, suspended, removed, blocked by an officer no;
--       Members only, invited and By request events.
--   U2  one send: the notices, the actor, the queued push, what is kept, and
--       its Club log line (the sender, the event's title made plain).
--   U3  the same id again, on another event, by another officer: no new line.
--   U4  3 per event, shared by two officers; a removed one still counts.
--   U5  refusals: outsider, member, unconfirmed or suspended officer, club not
--       checked, hidden, event ended, hidden, personal, missing; bad words.
--   U6  taking one down: who may, its notices and queued pushes, the rest stay;
--       an officer's takedown in the Club log, a platform admin's not.
--   U7  grants: a browser reads and writes nothing; the service role exactly.
--   U8  what goes with what: event hidden by hand, event, sender, club deleted.
--   H1  an offer: one per club, officer rows only, grants.
--   H2  it ends by itself: demoted, demoted then re-promoted, leaving through
--       the data API, removed, account deleted, club deleted.
--   H3  accept refused: wrong id, wrong person, expired, hidden, restricted
--       owner, restricted officer, unconfirmed email, missing club.
--   H4  a normal hand-over, accepted twice, called off first, handed back,
--       the old owner leaves; the school email trigger as the backstop.
--   H5  a second owner row refused, however it is written; the Club log.
--   H6  the offer's Otto row and queued push go with the offer: called off or
--       turned down, a role change, run out then replaced, accepted, leaving,
--       the club deleted; another club's offer row and the other kinds stay.
-- True races need two sessions: scripts/sql/event-updates-handover-race.sh.
-- NOT here: the routes and the push (their own tests).
--
-- HOW IT ACTS AS SOMEONE. A signed-in browser: role authenticated + the id in
-- request.jwt.claims, the way PostgREST runs it. The routes: role
-- service_role, no claims. Answers: 'ok N' = the statement ran and touched N
-- rows; otherwise the value, or the SQLSTATE that refused it.

-- A psql command: anything that is not psql refuses the file here.
\set ON_ERROR_STOP on

begin;

do $$
begin
  if inet_server_addr() is not null then
    raise exception 'event-updates-handover-check: local only. Run it through docker exec (the unix socket), never against a remote database';
  end if;
  if to_regclass('public.event_updates') is null or to_regprocedure('public.org_handover_accept(uuid,uuid,uuid)') is null then
    raise exception 'event-updates-handover-check: apply 20261215100000_event_updates_and_handover.sql to the local stack first';
  end if;
end $$;

-- Helpers, in pg_temp: they vanish with the session and the rollback. ---------
create function pg_temp.ok(p_case text, p_got text, p_want text) returns void language plpgsql as $$
begin
  if p_got is distinct from p_want then
    raise exception 'event-updates-handover-check FAILED: % (got "%", expected "%")', p_case, coalesce(p_got, '(null)'), coalesce(p_want, '(null)');
  end if;
  perform set_config('euh.passed', (coalesce(nullif(current_setting('euh.passed', true), ''), '0')::int + 1)::text, true);
  raise notice 'event-updates-handover-check ok: %', p_case;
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
create function pg_temp.keep(k text, v uuid) returns void language sql as $$ select set_config('euh.' || k, v::text, true) $$;
create function pg_temp.id(k text) returns uuid language sql as $$ select nullif(current_setting('euh.' || k, true), '')::uuid $$;
create function pg_temp.svc(p_sql text) returns text language sql as $$ select pg_temp.val('service_role', null, p_sql) $$;
create function pg_temp.srun(p_sql text) returns text language sql as $$ select pg_temp.run('service_role', null, p_sql) $$;

-- A send as the route makes it: word/reached/left. The id is remembered as p_id.
create function pg_temp.send(who text, ev text, p_id text, p_body text default 'The door is on the 11th Street side.') returns text language plpgsql as $$
begin
  if pg_temp.id(p_id) is null then perform pg_temp.keep(p_id, gen_random_uuid()); end if;
  return pg_temp.svc(format('select concat_ws(''/'', j ->> ''word'', coalesce(j ->> ''reached'', ''-''), coalesce(j ->> ''left'', ''-'')) from public.event_update_send(%L, %L, %L, %L) j',
                            pg_temp.id(who), pg_temp.id(ev), pg_temp.id(p_id), p_body));
end $$;
create function pg_temp.takedown(who text, p_id text) returns text language sql as $$
  select pg_temp.svc(format('select public.event_update_remove(%L, %L)', pg_temp.id(who), pg_temp.id(p_id))) $$;
-- Who it would reach, by fixture name, in order.
create function pg_temp.reach(ev text, officer text) returns text language sql as $$
  select pg_temp.svc(format('select coalesce(string_agg(split_part(u.name, '' '', 2), '','' order by u.name), ''nobody'') from public.event_update_audience(%L, %L) a (id) join public.users u on u.id = a.id',
                            pg_temp.id(ev), pg_temp.id(officer))) $$;
create function pg_temp.notices(p_id text) returns text language sql as $$
  select count(*)::text from public.notifications where event_update_id = pg_temp.id(p_id) $$;
-- A number read AFTER the act in the same line (an inline subquery would still
-- see the rows as they were when the line began).
create function pg_temp.n(p_sql text) returns text language plpgsql volatile as $$
declare got text;
begin execute p_sql into got; return got; end $$;
create function pg_temp.offer(org text, p_from text, p_to text, p_id text) returns text language plpgsql as $$
begin
  perform pg_temp.keep(p_id, gen_random_uuid());
  return pg_temp.srun(format('insert into public.org_handovers (org_id, id, from_user, to_user) values (%L, %L, %L, %L)',
                             pg_temp.id(org), pg_temp.id(p_id), pg_temp.id(p_from), pg_temp.id(p_to)));
end $$;
create function pg_temp.accept(who text, org text, p_id text) returns text language sql as $$
  select pg_temp.svc(format('select public.org_handover_accept(%L, %L, %L)', pg_temp.id(who), pg_temp.id(org), pg_temp.id(p_id))) $$;
create function pg_temp.offers(org text) returns text language sql as $$
  select count(*)::text from public.org_handovers where org_id = pg_temp.id(org) $$;
create function pg_temp.role_(org text, who text, p_role text) returns text language sql as $$
  select pg_temp.srun(format('update public.org_members set role = %L where org_id = %L and user_id = %L', p_role, pg_temp.id(org), pg_temp.id(who))) $$;
-- The one fact that must hold after every step: exactly one owner row, the
-- same person as owner_id. Answers that person's fixture name.
create function pg_temp.owner(org text) returns text language sql as $$
  select case when count(*) = 1 and bool_and(m.user_id = o.owner_id) then min(split_part(u.name, ' ', 2)) else count(*) || ' owner rows, or not owner_id' end
    from public.orgs o join public.org_members m on m.org_id = o.id and m.role = 'owner' join public.users u on u.id = m.user_id
   where o.id = pg_temp.id(org) $$;
-- The Club log's update lines for a club: sent/removed.
create function pg_temp.logs(org text) returns text language sql as $$
  select count(*) filter (where kind = 'event_update_sent') || '/' || count(*) filter (where kind = 'event_update_removed')
    from public.club_log where org_id = pg_temp.id(org) $$;
-- An offer's Otto row, as sendHandoverNotice writes it; and how many there are
-- for that club and person, with their queued pushes: notices/pushes.
create function pg_temp.note(org text, who text) returns text language sql as $$
  select pg_temp.srun(format('insert into public.notifications (user_id, actor_id, type, org_id) values (%L, %L, ''club_handover_offer'', %L)',
                             pg_temp.id(who), pg_temp.id('h1'), pg_temp.id(org))) $$;
create function pg_temp.notes(org text, who text) returns text language plpgsql volatile as $$
declare got text;
begin
  select count(*) || '/' || count(q.notification_id) into got
    from public.notifications n left join public.push_outbox q on q.notification_id = n.id
   where n.type = 'club_handover_offer' and n.org_id = pg_temp.id(org) and n.user_id = pg_temp.id(who);
  return got;
end $$;
create function pg_temp.suspend(who text) returns void language sql as $$
  insert into public.account_restrictions (identity_key, key_kind, user_id, kind, ends_at, reason_code)
  values ('euh:' || pg_temp.id(who), 'personal', pg_temp.id(who), 'suspension', now() + interval '1 day', 'other') $$;
create function pg_temp.lift(who text) returns void language sql as $$
  update public.account_restrictions set lifted_at = now() where identity_key = 'euh:' || pg_temp.id(who) $$;

-- Fixtures: accounts. ------------------------------------------------------------
do $$
declare k text; u uuid;
begin
  foreach k in array array['owner','off1','off2','member','aowner','ivm','out1','out2','maybe','cant','susp','removed','blocked',
                           'asker','padmin','h1','h2','h3','h4','gone'] loop
    u := gen_random_uuid();
    insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
    values (u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            'euh-' || k || '-' || left(u::text, 8) || '@example.test',
            jsonb_build_object('full_name', 'EUH ' || k, 'terms_version', '2026-01-01', 'age_attested', true), now(), now());
    update public.users set school_verified = true, name = 'EUH ' || k where id = u;
    perform pg_temp.keep(k, u);
  end loop;
  update public.users set is_platform_admin = true where id = pg_temp.id('padmin');
  perform pg_temp.ok('fixture: 20 accounts', (select count(*)::text from public.users where name like 'EUH %'), '20');
end $$;

-- Fixtures: the host club, an invited club, four clubs to hand over; events. -------
do $$
declare k text; v uuid; r record;
begin
  foreach k in array array['host','inv','hc1','hc2','hc3','hc4'] loop
    v := gen_random_uuid();
    perform pg_temp.keep(k, v);
    insert into public.orgs (id, handle, name, owner_id, verified)
    values (v, 'euh_' || k || '_' || left(v::text, 8), 'EUH ' || k,
            case k when 'host' then pg_temp.id('owner') when 'inv' then pg_temp.id('aowner') else pg_temp.id('h1') end, true);
  end loop;
  insert into public.org_members (org_id, user_id, role) values
    (pg_temp.id('host'), pg_temp.id('owner'), 'owner'), (pg_temp.id('host'), pg_temp.id('off1'), 'admin'),
    (pg_temp.id('host'), pg_temp.id('off2'), 'admin'), (pg_temp.id('host'), pg_temp.id('member'), 'member'),
    (pg_temp.id('inv'), pg_temp.id('aowner'), 'owner'), (pg_temp.id('inv'), pg_temp.id('ivm'), 'member');
  insert into public.org_members (org_id, user_id, role)
  select pg_temp.id(c), pg_temp.id(p), q from unnest(array['hc1','hc2','hc3','hc4']) c,
         (values ('h1','owner'), ('h2','admin'), ('h3','admin'), ('h4','member')) as t (p, q);
  for r in select * from (values
      ('main',   'everyone', 'open',    interval '1 day'),
      ('cap',    'everyone', 'open',    interval '1 day'),
      ('live',   'everyone', 'open',    interval '-1 hour'),
      ('mem',    'members',  'open',    interval '1 day'),
      ('invite', 'invited',  'open',    interval '1 day'),
      ('req',    'everyone', 'request', interval '1 day'),
      ('ended',  'everyone', 'open',    interval '-5 hours'),
      ('hidden', 'everyone', 'open',    interval '-1 hour'),
      ('empty',  'everyone', 'open',    interval '1 day'),
      ('go',     'everyone', 'open',    interval '1 day')
    ) as t (k, vis, adm, s)
  loop
    v := gen_random_uuid();
    perform pg_temp.keep(r.k, v);
    insert into public.events (id, org_id, creator_id, title, starts_at, ends_at, visibility, admission)
    values (v, pg_temp.id('host'), pg_temp.id('owner'), 'EUH ' || r.k, now() + r.s, now() + r.s + interval '3 hours', r.vis, r.adm);
  end loop;
  perform pg_temp.keep('own', gen_random_uuid());
  insert into public.events (id, creator_id, title, starts_at, ends_at)
  values (pg_temp.id('own'), pg_temp.id('owner'), 'EUH own', now() + interval '1 day', now() + interval '1 day 1 hour');
  insert into public.event_invited_clubs (event_id, org_id) values (pg_temp.id('invite'), pg_temp.id('inv'));
  insert into public.rsvps (event_id, user_id, status)
  select pg_temp.id(e), pg_temp.id(p), s from (values
    ('main','off1','going'), ('main','member','going'), ('main','out1','going'), ('main','out2','going'), ('main','maybe','maybe'),
    ('main','cant','no'), ('main','susp','going'), ('main','removed','going'), ('main','blocked','going'), ('main','owner','going'),
    ('cap','out1','going'), ('live','out1','going'), ('ended','out1','going'), ('hidden','out1','going'), ('own','out1','going'),
    ('mem','member','going'), ('mem','out1','going'), ('invite','member','going'), ('invite','ivm','going'), ('invite','out1','going'),
    ('req','member','going'), ('req','asker','going'), ('req','out1','going'), ('empty','off1','going'), ('empty','maybe','maybe'),
    ('go','out1','going'), ('go','gone','going')) as t (e, p, s);
  -- An answered request to go, and the two people the club keeps out. Both
  -- triggers delete their RSVPs, so the RSVPs are put back: the audience rule
  -- itself must leave them out.
  insert into public.event_requests (event_id, user_id, status, resolved_at) values (pg_temp.id('req'), pg_temp.id('asker'), 'approved', now());
  insert into public.org_removals (org_id, user_id, removed_by) values (pg_temp.id('host'), pg_temp.id('removed'), pg_temp.id('owner'));
  insert into public.blocks (blocker_id, blocked_id) values (pg_temp.id('off2'), pg_temp.id('blocked'));
  insert into public.rsvps (event_id, user_id, status) values
    (pg_temp.id('main'), pg_temp.id('removed'), 'going'), (pg_temp.id('main'), pg_temp.id('blocked'), 'going') on conflict do nothing;
  perform pg_temp.suspend('susp');
  update public.events set deleted_at = now() where id = pg_temp.id('hidden');
  -- One person Going has a phone that takes pushes.
  insert into public.push_devices (user_id, transport, address, p256dh, auth, platform, origin)
  values (pg_temp.id('out1'), 'webpush', 'https://push.example.test/euh', 'x', 'x', 'ios-web', 'https://example.test');
  perform pg_temp.ok('fixture: 6 clubs, 11 events', (select count(*)::text from public.orgs where name like 'EUH %')
    || '/' || (select count(*)::text from public.events where title like 'EUH %'), '6/11');
end $$;

-- U1. Who it reaches ---------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U1 from the owner: Going only, outsiders too; not the sender, Interested, Can''t go, suspended, removed or blocked',
    pg_temp.reach('main', 'owner'), 'member,off1,out1,out2');
  perform pg_temp.ok('U1 from an officer: the owner gets it, the sender doesn''t', pg_temp.reach('main', 'off1'), 'member,out1,out2,owner');
  perform pg_temp.ok('U1 Members only: an outsider''s old RSVP doesn''t count', pg_temp.reach('mem', 'owner'), 'member');
  perform pg_temp.ok('U1 invited clubs: their members yes, a stranger no', pg_temp.reach('invite', 'owner'), 'ivm,member');
  perform pg_temp.ok('U1 By request: members and the approved, not someone who never asked', pg_temp.reach('req', 'owner'), 'asker,member');
  perform pg_temp.ok('U1 a hidden event reaches nobody', pg_temp.reach('hidden', 'owner'), 'nobody');
end $$;

-- U2. One send -----------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U2 sent, with the number reached and what is left',
    pg_temp.send('off1', 'main', 'm1', E'\n  Bring a coat.\nThe door is on the 11th Street side. \n'), 'sent/4/2');
  perform pg_temp.ok('U2 the row: trimmed, the line break kept, who sent it, the number, not removed',
    (select concat_ws('/', body = E'Bring a coat.\nThe door is on the 11th Street side.', sent_by = pg_temp.id('off1'), org_id = pg_temp.id('host'),
                      event_id = pg_temp.id('main'), reached, removed_at is null) from public.event_updates where id = pg_temp.id('m1')), 't/t/t/t/4/t');
  perform pg_temp.ok('U2 one notice each, to exactly those people',
    (select string_agg(split_part(u.name, ' ', 2), ',' order by u.name) from public.notifications n join public.users u on u.id = n.user_id
      where n.event_update_id = pg_temp.id('m1')), 'member,out1,out2,owner');
  perform pg_temp.ok('U2 each names the event and the club, its actor is the event''s creator, never the sender',
    (select bool_and(n.type = 'event_update' and n.actor_id = pg_temp.id('owner') and n.org_id = pg_temp.id('host') and n.event_id = pg_temp.id('main')
                     and n.event_title = 'EUH main' and n.event_starts_at = e.starts_at and n.read_at is null)::text
       from public.notifications n join public.events e on e.id = n.event_id where n.event_update_id = pg_temp.id('m1')), 'true');
  perform pg_temp.ok('U2 one push waits, for the one person with a phone',
    (select count(*) || '/' || bool_and(q.recipient_id = pg_temp.id('out1')) from public.push_outbox q
       join public.notifications n on n.id = q.notification_id where n.event_update_id = pg_temp.id('m1')), '1/true');
  perform pg_temp.ok('U2 one Club log line: the sender, the event, its title; never the words',
    (select string_agg(concat_ws('/', actor_id = pg_temp.id('off1'), subject_id = pg_temp.id('main'), target_user_id is null, count is null, detail::text), ',')
       from public.club_log where org_id = pg_temp.id('host') and kind = 'event_update_sent'), 't/t/t/t/{"title": "EUH main"}');
  update public.events set title = E' EUH\t live\n\n  now ' where id = pg_temp.id('live');
  perform pg_temp.ok('U2 an event that has started and not ended', pg_temp.send('owner', 'live', 'l1'), 'sent/1/2');
  perform pg_temp.ok('U2 the line''s title is made plain, as the app makes it',
    (select string_agg(detail ->> 'title', ',') from public.club_log where subject_id = pg_temp.id('live') and kind = 'event_update_sent'), 'EUH live now');
  perform pg_temp.ok('U2 280 characters, counted as people count them', pg_temp.send('owner', 'live', 'l2', repeat('é', 280)), 'sent/1/1');
end $$;

-- U3. The same id twice ---------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U3 a retry: already, the same numbers', pg_temp.send('off1', 'main', 'm1'), 'already/4/2');
  perform pg_temp.ok('U3 and nothing was sent again', pg_temp.notices('m1'), '4');
  perform pg_temp.ok('U3 the id on another event, or from another officer: not_found, nothing sent',
    pg_temp.send('off1', 'cap', 'm1') || ' ' || pg_temp.send('owner', 'main', 'm1') || ' ' || pg_temp.notices('m1'), 'not_found/-/- not_found/-/- 4');
  perform pg_temp.ok('U3 none of those wrote a second line: three sends, three lines', pg_temp.logs('host'), '3/0');
end $$;

-- U4. Three, ever, between all its officers ---------------------------------------------
do $$
begin
  perform pg_temp.ok('U4 two officers share the three: the 4th is refused',
    concat_ws(' ', pg_temp.send('off1', 'cap', 'c1'), pg_temp.send('off2', 'cap', 'c2'), pg_temp.send('off1', 'cap', 'c3'), pg_temp.send('off2', 'cap', 'c4')),
    'sent/1/2 sent/1/1 sent/1/0 limit/-/0');
  perform pg_temp.ok('U4 a removed one still counts', pg_temp.takedown('off2', 'c1') || ' ' || pg_temp.send('off2', 'cap', 'c4'), 'removed limit/-/0');
  perform pg_temp.ok('U4 a retry at the limit still reads as sent', pg_temp.send('off1', 'cap', 'c3'), 'already/1/0');
  perform pg_temp.ok('U4 another event is untouched', pg_temp.send('off2', 'main', 'm2'), 'sent/5/1');
end $$;

-- U5. Refusals -----------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U5 an outsider, a plain member, a platform admin, the owner of an event with no club',
    concat_ws(' ', pg_temp.send('out1', 'main', 'x1'), pg_temp.send('member', 'main', 'x1'), pg_temp.send('padmin', 'main', 'x1'), pg_temp.send('owner', 'own', 'x1')),
    'forbidden/-/- forbidden/-/- forbidden/-/- forbidden/-/-');
  perform pg_temp.ok('U5 a missing event, a hidden one',
    pg_temp.send('owner', 'nope', 'x1') || ' ' || pg_temp.send('owner', 'hidden', 'x1'), 'not_found/-/- not_found/-/-');
  perform pg_temp.ok('U5 an event that has ended', pg_temp.send('owner', 'ended', 'x1'), 'ended/-/3');
  perform pg_temp.ok('U5 nobody Going but the sender (one person Interested)', pg_temp.send('off1', 'empty', 'x1'), 'nobody/0/3');
  perform pg_temp.ok('U5 no words, and 281 characters',
    pg_temp.send('owner', 'main', 'x1', E' \n\t ') || ' ' || pg_temp.send('owner', 'main', 'x1', repeat('a', 281)), '22023 22023');
  update public.users set school_verified = false where id = pg_temp.id('off1');
  perform pg_temp.ok('U5 an officer whose school email is no longer confirmed', pg_temp.send('off1', 'go', 'x1'), 'forbidden/-/-');
  update public.users set school_verified = true where id = pg_temp.id('off1');
  perform pg_temp.suspend('off1');
  perform pg_temp.ok('U5 a suspended officer', pg_temp.send('off1', 'go', 'x1'), 'restricted/-/-');
  perform pg_temp.lift('off1');
  update public.orgs set verified = false where id = pg_temp.id('host');
  perform pg_temp.ok('U5 a club that isn''t checked', pg_temp.send('off1', 'go', 'x1'), 'unverified/-/-');
  update public.orgs set verified = true, hidden_at = now() where id = pg_temp.id('host');
  perform pg_temp.ok('U5 a hidden club', pg_temp.send('off1', 'go', 'x1'), 'unverified/-/-');
  update public.orgs set hidden_at = null where id = pg_temp.id('host');
  perform pg_temp.ok('U5 none of that left a row or a notice',
    (select count(*)::text from public.event_updates where id = pg_temp.id('x1')) || '/' || pg_temp.notices('x1'), '0/0');
  perform pg_temp.ok('U5 or a Club log line: seven sent, one taken down, as before', pg_temp.logs('host'), '7/1');
end $$;

-- U6. Taking one down -------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U6 an outsider, a member, another club''s owner: no', concat_ws(' ', pg_temp.takedown('out1', 'm1'), pg_temp.takedown('member', 'm1'),
    pg_temp.takedown('aowner', 'm1')), 'forbidden forbidden forbidden');
  perform pg_temp.ok('U6 an officer who didn''t send it: yes, then already', pg_temp.takedown('off2', 'm1') || ' ' || pg_temp.takedown('off1', 'm1'), 'removed already');
  perform pg_temp.ok('U6 its notices and its waiting push went; the other update''s stayed',
    pg_temp.notices('m1') || '/' || pg_temp.notices('m2') || '/' || (select count(*) from public.push_outbox q join public.notifications n on n.id = q.notification_id
       where n.event_id = pg_temp.id('main')), '0/5/1');
  perform pg_temp.ok('U6 the words are kept, with who took it down and when',
    (select concat_ws('/', body <> '', removed_by = pg_temp.id('off2'), removed_at is not null) from public.event_updates where id = pg_temp.id('m1')), 't/t/t');
  perform pg_temp.ok('U6 a platform admin: yes; a missing one: not_found', pg_temp.takedown('padmin', 'l1') || ' ' || pg_temp.takedown('padmin', 'nope'), 'removed not_found');
  perform pg_temp.ok('U6 the Club log: the officer''s takedowns, once each, with the title; nothing of the platform admin''s',
    pg_temp.logs('host') || '/' || (select string_agg(concat_ws(':', actor_id = pg_temp.id('off2'), detail ->> 'title'), ',' order by detail ->> 'title')
      from public.club_log where org_id = pg_temp.id('host') and kind = 'event_update_removed')
    || '/' || (select count(*) from public.club_log where actor_id = pg_temp.id('padmin')), '7/2/t:EUH cap,t:EUH main/0');
  perform pg_temp.suspend('off2');
  perform pg_temp.ok('U6 a suspended officer: no', pg_temp.takedown('off2', 'm2'), 'forbidden');
  perform pg_temp.lift('off2');
end $$;

-- U7. Grants ---------------------------------------------------------------------------------
do $$
declare r text; got text := '';
begin
  foreach r in array array['anon','authenticated'] loop
    got := got || concat_ws(',',
      pg_temp.val(r, pg_temp.id('off1'), 'select count(*)::text from public.event_updates'),
      pg_temp.val(r, pg_temp.id('off1'), 'select count(*)::text from public.org_handovers'),
      pg_temp.val(r, pg_temp.id('off1'), format('select public.event_update_send(%L, %L, gen_random_uuid(), ''Hi'')::text', pg_temp.id('off1'), pg_temp.id('main'))),
      pg_temp.val(r, pg_temp.id('off1'), format('select count(*)::text from public.event_update_audience(%L, %L)', pg_temp.id('main'), pg_temp.id('off1'))),
      pg_temp.val(r, pg_temp.id('off1'), format('select public.event_update_remove(%L, %L)', pg_temp.id('off1'), pg_temp.id('m2'))),
      pg_temp.val(r, pg_temp.id('h2'), format('select public.org_handover_accept(%L, %L, gen_random_uuid())', pg_temp.id('h2'), pg_temp.id('hc1')))) || ' ';
  end loop;
  perform pg_temp.ok('U7 signed out and signed in, even the club''s own officer: 42501 on both tables and all four functions',
    got, repeat('42501,42501,42501,42501,42501,42501 ', 2));
  perform pg_temp.ok('U7 the service role can''t write an update around the function, or change its words',
    pg_temp.srun(format('insert into public.event_updates (id, event_id, org_id, body, reached) values (gen_random_uuid(), %L, %L, ''x'', 0)', pg_temp.id('main'), pg_temp.id('host')))
    || ' ' || pg_temp.srun(format('update public.event_updates set body = ''x'' where id = %L', pg_temp.id('m2'))), '42501 42501');
  perform pg_temp.ok('U7 a person reads their own notice, and not its words', pg_temp.val('authenticated', pg_temp.id('out1'),
    format('select count(*)::text from public.notifications where event_update_id = %L', pg_temp.id('m2'))), '1');
  perform pg_temp.ok('U7 and can''t point a notice at another update', pg_temp.run('authenticated', pg_temp.id('out1'),
    format('update public.notifications set event_update_id = null where event_update_id = %L', pg_temp.id('m2'))), '42501');
  perform pg_temp.ok('U7 one notice per update per person', pg_temp.srun(format(
    'insert into public.notifications (user_id, actor_id, type, org_id, event_id, event_update_id) values (%L, %L, ''event_update'', %L, %L, %L)',
    pg_temp.id('out1'), pg_temp.id('owner'), pg_temp.id('host'), pg_temp.id('main'), pg_temp.id('m2'))), '23505');
end $$;

-- U8. What goes with what -----------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('U8 hiding an event: the route deletes its updates, their notices go too',
    pg_temp.srun(format('delete from public.event_updates where event_id = %L', pg_temp.id('cap'))) || '/' || pg_temp.notices('c2') || '/' || pg_temp.notices('c3'), 'ok 3/0/0');
  perform pg_temp.ok('U8 setup: sent by an officer who then deletes their account', pg_temp.send('off2', 'go', 'g1') , 'sent/2/2');
  delete from auth.users where id = pg_temp.id('off2');
  perform pg_temp.ok('U8 the words stay, the name goes, the readers keep their notice',
    (select concat_ws('/', sent_by is null, reached) from public.event_updates where id = pg_temp.id('g1')) || '/' || pg_temp.notices('g1'), 't/2/2');
  delete from auth.users where id = pg_temp.id('gone');
  perform pg_temp.ok('U8 a reader deletes their account: their notice goes, the number stays',
    (select reached::text from public.event_updates where id = pg_temp.id('g1')) || '/' || pg_temp.notices('g1'), '2/1');
  perform pg_temp.ok('U8 deleting the event takes its updates and notices',
    pg_temp.srun(format('delete from public.events where id = %L', pg_temp.id('go'))) || '/' || pg_temp.n(format('select count(*) from public.event_updates where id = %L', pg_temp.id('g1'))) || '/' || pg_temp.notices('g1'), 'ok 1/0/0');
  perform pg_temp.ok('U8 deleting the club takes the rest',
    pg_temp.srun(format('delete from public.orgs where id = %L', pg_temp.id('host'))) || '/' || pg_temp.n(format('select count(*) from public.event_updates where org_id = %L', pg_temp.id('host')))
    || '/' || pg_temp.notices('m2'), 'ok 1/0/0');
end $$;

-- H1. An offer -------------------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('H1 the owner asks an officer; it ends in 7 days', pg_temp.offer('hc1', 'h1', 'h2', 'o1') || '/' ||
    pg_temp.n(format('select expires_at - created_at from public.org_handovers where org_id = %L', pg_temp.id('hc1'))), 'ok 1/7 days');
  perform pg_temp.ok('H1 a second one at the same time is refused', pg_temp.offer('hc1', 'h1', 'h3', 'o2'), '23505');
  perform pg_temp.ok('H1 to oneself, to someone outside the club, from someone outside it',
    concat_ws(' ', pg_temp.offer('hc2', 'h1', 'h1', 'x'), pg_temp.offer('hc2', 'h1', 'out1', 'x'), pg_temp.offer('hc2', 'out1', 'h2', 'x')), '23514 23503 23503');
  perform pg_temp.ok('H1 by an officer, to a plain member, for a hidden club: refused, nothing kept', concat_ws(' ',
    pg_temp.offer('hc2', 'h2', 'h3', 'x'),
    pg_temp.role_('hc2', 'h2', 'member'), pg_temp.offer('hc2', 'h1', 'h2', 'x'), pg_temp.role_('hc2', 'h2', 'admin'),
    pg_temp.srun(format('update public.orgs set hidden_at = now() where id = %L', pg_temp.id('hc2'))), pg_temp.offer('hc2', 'h1', 'h2', 'x'),
    pg_temp.srun(format('update public.orgs set hidden_at = null where id = %L', pg_temp.id('hc2'))), pg_temp.offers('hc2')),
    '23514 ok 1 23514 ok 1 ok 1 23514 ok 1 0');
  perform pg_temp.ok('H1 the service role can''t push its end date back', pg_temp.srun(format(
    'update public.org_handovers set expires_at = now() + interval ''1 year'' where org_id = %L', pg_temp.id('hc1'))), '42501');
  perform pg_temp.ok('H1 asking changes nothing', pg_temp.owner('hc1'), 'h1');
end $$;

-- H2. It ends by itself -------------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('H2 the officer is made a member: gone; an officer again: still gone',
    concat_ws('/', pg_temp.role_('hc1', 'h2', 'member'), pg_temp.offers('hc1'), pg_temp.role_('hc1', 'h2', 'admin'), pg_temp.offers('hc1'), pg_temp.accept('h2', 'hc1', 'o1')),
    'ok 1/0/ok 1/0/gone');
  perform pg_temp.ok('H2 writing the same role, or a title, or another officer''s role doesn''t end it',
    concat_ws('/', pg_temp.offer('hc1', 'h1', 'h2', 'o3'), pg_temp.role_('hc1', 'h2', 'admin'), pg_temp.role_('hc1', 'h3', 'member'), pg_temp.role_('hc1', 'h3', 'admin'),
              pg_temp.srun(format('update public.org_members set title = ''Treasurer'', title_set_at = now() where org_id = %L and user_id = %L', pg_temp.id('hc1'), pg_temp.id('h2'))),
              pg_temp.offers('hc1')), 'ok 1/ok 1/ok 1/ok 1/ok 1/1');
  perform pg_temp.ok('H2 the officer leaves straight through the data API',
    concat_ws('/', pg_temp.offer('hc2', 'h1', 'h3', 'o4'), pg_temp.run('authenticated', pg_temp.id('h3'),
      format('delete from public.org_members where org_id = %L and user_id = %L', pg_temp.id('hc2'), pg_temp.id('h3'))), pg_temp.offers('hc2'), pg_temp.accept('h3', 'hc2', 'o4'), pg_temp.owner('hc2')),
    'ok 1/ok 1/0/gone/h1');
  perform pg_temp.ok('H2 the officer''s account is deleted', pg_temp.offer('hc3', 'h1', 'h3', 'o5'), 'ok 1');
  delete from auth.users where id = pg_temp.id('h3');
  perform pg_temp.ok('H2 no offer, the same owner', pg_temp.offers('hc3') || '/' || pg_temp.owner('hc3'), '0/h1');
  perform pg_temp.ok('H2 the club is deleted: the offer too, and an accept finds no club',
    concat_ws('/', pg_temp.offer('hc4', 'h1', 'h2', 'o6'), pg_temp.srun(format('delete from public.orgs where id = %L', pg_temp.id('hc4'))), pg_temp.offers('hc4'), pg_temp.accept('h2', 'hc4', 'o6')),
    'ok 1/ok 1/0/not_found');
end $$;

-- H3. Accept refused: nothing moves -----------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('H3 an id that isn''t this offer', pg_temp.accept('h2', 'hc1', 'o1') || '/' || pg_temp.owner('hc1'), 'gone/h1');
  perform pg_temp.ok('H3 someone else with the right id: a member, an outsider', pg_temp.accept('h4', 'hc1', 'o3') || '/' || pg_temp.accept('out1', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'gone/gone/h1');
  update public.org_handovers set expires_at = now() where org_id = pg_temp.id('hc1');
  perform pg_temp.ok('H3 after its 7 days', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'expired/h1');
  update public.org_handovers set expires_at = now() + interval '1 day' where org_id = pg_temp.id('hc1');
  update public.orgs set hidden_at = now() where id = pg_temp.id('hc1');
  perform pg_temp.ok('H3 a hidden club', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'hidden/h1');
  update public.orgs set hidden_at = null where id = pg_temp.id('hc1');
  perform pg_temp.suspend('h1');
  perform pg_temp.ok('H3 the owner is suspended', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'restricted/h1');
  perform pg_temp.lift('h1');
  perform pg_temp.suspend('h2');
  perform pg_temp.ok('H3 the officer is suspended', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'restricted/h1');
  perform pg_temp.lift('h2');
  update public.users set school_verified = false where id = pg_temp.id('h2');
  perform pg_temp.ok('H3 the officer''s school email isn''t confirmed', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'needs_school_email/h1');
  perform pg_temp.ok('H3 the offer is still there for when it is', pg_temp.offers('hc1'), '1');
  update public.users set school_verified = true where id = pg_temp.id('h2');
end $$;

-- H4. The hand-over -----------------------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('H4 accepted', pg_temp.accept('h2', 'hc1', 'o3') || '/' || pg_temp.owner('hc1'), 'accepted/h2');
  perform pg_temp.ok('H4 the old owner is an officer, the offer is gone, the date is kept',
    (select concat_ws('/', m.role, o.owner_changed_at is not null) from public.org_members m join public.orgs o on o.id = m.org_id
      where m.org_id = pg_temp.id('hc1') and m.user_id = pg_temp.id('h1')) || '/' || pg_temp.offers('hc1'), 'admin/t/0');
  perform pg_temp.ok('H4 one line in the Club log: the old owner made the new one the owner, no words',
    (select string_agg(concat_ws('/', actor_id = pg_temp.id('h1'), target_user_id = pg_temp.id('h2'), subject_id is null, detail::text), ',')
       from public.club_log where org_id = pg_temp.id('hc1') and kind = 'owner_changed'), 't/t/t/{}');
  perform pg_temp.ok('H4 the second accept: already, and no second line', pg_temp.accept('h2', 'hc1', 'o3') || '/' ||
    pg_temp.n(format('select count(*) from public.club_log where org_id = %L and kind = ''owner_changed''', pg_temp.id('hc1'))) || '/' || pg_temp.owner('hc1'), 'already/1/h2');
  perform pg_temp.ok('H4 called off first: the accept finds nothing',
    concat_ws('/', pg_temp.offer('hc2', 'h1', 'h2', 'o7'), pg_temp.srun(format('delete from public.org_handovers where org_id = %L and id = %L', pg_temp.id('hc2'), pg_temp.id('o7'))),
              pg_temp.accept('h2', 'hc2', 'o7'), pg_temp.owner('hc2')), 'ok 1/ok 1/gone/h1');
  perform pg_temp.ok('H4 asked again: the old screen''s id doesn''t work, the new one does',
    concat_ws('/', pg_temp.offer('hc2', 'h1', 'h2', 'o8'), pg_temp.accept('h2', 'hc2', 'o7'), pg_temp.accept('h2', 'hc2', 'o8'), pg_temp.owner('hc2')), 'ok 1/gone/accepted/h2');
  perform pg_temp.ok('H4 the old owner asking once more is refused: the new owner''s place stays free',
    concat_ws('/', pg_temp.offer('hc2', 'h1', 'h2', 'x'), pg_temp.offers('hc2')), '23514/0');
  perform pg_temp.ok('H4 handed back', concat_ws('/', pg_temp.offer('hc2', 'h2', 'h1', 'o9'), pg_temp.accept('h1', 'hc2', 'o9'), pg_temp.owner('hc2')), 'ok 1/accepted/h1');
  perform pg_temp.ok('H4 the old owner can leave the normal way now, the new one can''t',
    concat_ws('/', pg_temp.run('authenticated', pg_temp.id('h2'), format('delete from public.org_members where org_id = %L and user_id = %L', pg_temp.id('hc1'), pg_temp.id('h2'))),
              pg_temp.run('authenticated', pg_temp.id('h1'), format('delete from public.org_members where org_id = %L and user_id = %L', pg_temp.id('hc1'), pg_temp.id('h1'))),
              pg_temp.owner('hc1')), 'ok 0/ok 1/h2');
end $$;

-- H5. Never two owners, whoever writes ------------------------------------------------------------------------
do $$
begin
  perform pg_temp.ok('H5 a promotion beside the owner, and a new owner row',
    concat_ws('/', pg_temp.role_('hc3', 'h2', 'owner'),
              pg_temp.srun(format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner'')', pg_temp.id('hc3'), pg_temp.id('out1'))), pg_temp.owner('hc3')),
    '23505/23505/h1');
  update public.users set school_verified = false where id = pg_temp.id('h4');
  perform pg_temp.ok('H5 the school email trigger is still behind it', pg_temp.role_('hc3', 'h4', 'admin'), 'P0001');
  perform pg_temp.ok('H5 the Club log takes the three new kinds and no other',
    concat_ws('/', pg_temp.srun(format('insert into public.club_log (org_id, actor_id, kind, detail) select %L, %L, k, ''{"title": "x"}'' from unnest(array[''event_update_sent'',''event_update_removed'']) k',
                                       pg_temp.id('hc3'), pg_temp.id('h1'))),
              pg_temp.srun(format('insert into public.club_log (org_id, actor_id, kind) values (%L, %L, ''owner_gone'')', pg_temp.id('hc3'), pg_temp.id('h1'))),
              pg_temp.srun(format('insert into public.club_log (org_id, actor_id, kind, detail) values (%L, %L, ''event_update_sent'', ''{"body": "x"}'')', pg_temp.id('hc3'), pg_temp.id('h1')))),
    'ok 2/23514/23514');
end $$;

-- H6. The offer's Otto row goes with the offer ----------------------------------------------------------------
-- hc2 and hc3: h1 owns both, h2 is an officer of both. sendHandoverNotice
-- writes the row; the routes no longer delete it, the trigger does.
do $$
begin
  insert into public.push_devices (user_id, transport, address, p256dh, auth, platform, origin)
  values (pg_temp.id('h2'), 'webpush', 'https://push.example.test/euh-h2', 'x', 'x', 'ios-web', 'https://example.test');
  perform pg_temp.ok('H6 setup: one club, one owner, one officer each', pg_temp.owner('hc2') || '/' || pg_temp.owner('hc3') || '/' ||
    (select string_agg(m.role, ',' order by m.org_id = pg_temp.id('hc3')) from public.org_members m where m.user_id = pg_temp.id('h2') and m.org_id in (pg_temp.id('hc2'), pg_temp.id('hc3'))), 'h1/h1/admin,admin');
  perform pg_temp.ok('H6 an offer, its Otto row, its queued push', concat_ws(' ', pg_temp.offer('hc3', 'h1', 'h2', 'p1'), pg_temp.note('hc3', 'h2'), pg_temp.notes('hc3', 'h2')), 'ok 1 ok 1 1/1');
  perform pg_temp.ok('H6 called off or turned down (the routes'' one delete): both go',
    pg_temp.srun(format('delete from public.org_handovers where org_id = %L and id = %L', pg_temp.id('hc3'), pg_temp.id('p1'))) || ' ' || pg_temp.notes('hc3', 'h2'), 'ok 1 0/0');
  perform pg_temp.ok('H6 a role change: this club''s row goes; another club''s offer row and the other kinds stay', concat_ws(' ',
    pg_temp.offer('hc3', 'h1', 'h2', 'p2'), pg_temp.note('hc3', 'h2'), pg_temp.offer('hc2', 'h1', 'h2', 'p3'), pg_temp.note('hc2', 'h2'),
    pg_temp.srun(format('insert into public.notifications (user_id, actor_id, type, org_id) values (%L, %L, ''club_handover_done'', %L)', pg_temp.id('h2'), pg_temp.id('h1'), pg_temp.id('hc3'))),
    pg_temp.role_('hc3', 'h2', 'member'), pg_temp.notes('hc3', 'h2'), pg_temp.notes('hc2', 'h2'),
    pg_temp.n(format('select count(*) from public.notifications where user_id = %L and org_id = %L and type = ''club_handover_done''', pg_temp.id('h2'), pg_temp.id('hc3'))),
    pg_temp.role_('hc3', 'h2', 'admin')),
    'ok 1 ok 1 ok 1 ok 1 ok 1 ok 1 0/0 1/1 1 ok 1');
  update public.org_handovers set expires_at = now() where org_id = pg_temp.id('hc2');
  perform pg_temp.ok('H6 one that only ran out keeps its row (the readers drop it), until the next ask clears it',
    pg_temp.notes('hc2', 'h2') || ' ' || pg_temp.srun(format('delete from public.org_handovers where org_id = %L and expires_at <= now()', pg_temp.id('hc2')))
    || ' ' || pg_temp.notes('hc2', 'h2'), '1/1 ok 1 0/0');
  perform pg_temp.ok('H6 accepted: the row and its push go in the same transaction', concat_ws(' ',
    pg_temp.offer('hc2', 'h1', 'h2', 'p4'), pg_temp.note('hc2', 'h2'), pg_temp.accept('h2', 'hc2', 'p4'), pg_temp.notes('hc2', 'h2'), pg_temp.owner('hc2')),
    'ok 1 ok 1 accepted 0/0 h2');
  perform pg_temp.ok('H6 the officer leaves straight through the data API: both go', concat_ws(' ',
    pg_temp.offer('hc3', 'h1', 'h2', 'p5'), pg_temp.note('hc3', 'h2'),
    pg_temp.run('authenticated', pg_temp.id('h2'), format('delete from public.org_members where org_id = %L and user_id = %L', pg_temp.id('hc3'), pg_temp.id('h2'))),
    pg_temp.notes('hc3', 'h2')), 'ok 1 ok 1 ok 1 0/0');
  perform pg_temp.ok('H6 the club is deleted with an offer open: it goes cleanly, row and all', concat_ws(' ',
    pg_temp.offer('hc2', 'h2', 'h1', 'p6'), pg_temp.note('hc2', 'h1'),
    pg_temp.srun(format('delete from public.orgs where id = %L', pg_temp.id('hc2'))), pg_temp.offers('hc2'), pg_temp.notes('hc2', 'h1')), 'ok 1 ok 1 ok 1 0 0/0');
end $$;

do $$ begin
  raise notice 'event-updates-handover-check: all % cases passed', current_setting('euh.passed', true);
end $$;

rollback;

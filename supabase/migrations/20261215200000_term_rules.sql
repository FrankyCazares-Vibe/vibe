-- ---------------------------------------------------------------------------
-- 20261215200000_term_rules.sql
--
-- PLAIN ENGLISH
-- Franky's calls of Dec 15, 2026 (handoffs/2026-12-15-term-rules/SPEC.md):
-- 18: both event reminders (the day before, the hour before) now go to
--     Going AND Interested.
-- 13: someone a club took out, or one of its owner or officers blocked, can't
--     RSVP to or check in at its events. Most of it is live since Dec 11
--     (20261211180000); this closes the doors that were still open.
-- 14: a hidden (deleted) event keeps its RSVPs and its check-ins.
--
-- WHAT IT DOES
--   0. PRE-FLIGHT (catalog reads only): every body this file restates reads
--      as its file left it, the same without its `--` lines (the production
--      connector has stored bodies that way), or as this file makes it (a
--      second run). The rules it leans on read as before: event_part_state,
--      event_audience_ok, blocks_drop_club_event_access, event_prune_audience,
--      run_event_reminders, push_on_notification_insert, the push trigger and
--      the cron job. Anything else stops the file.
--   1. queue_event_reminders: r.status in ('going', 'maybe'). The windows,
--      the hidden-club filter, event_audience_ok and ON CONFLICT are as before.
--   2. event_checkin_mark ("Mark as here"): a hidden event answers not_found;
--      a person the club keeps out answers not_on_list, the word the app
--      already shows ("not on the list"). It never tells the officer why.
--   3. event_checkin_unmark and event_checkin_clear: a hidden event answers
--      not_found, so the check-ins a hide keeps can't be erased afterwards.
--   4. org_members_role_drop_kept_out, a new AFTER UPDATE OF role trigger:
--      made owner or officer -> the RSVPs and requests of the people they
--      blocked go, for the club's events that have not ended and are not
--      hidden (never another owner or officer's); made a plain member while
--      the owner or a current owner/officer has blocked them -> their own go
--      the same way. org_members_event_access_on_leave does the second for
--      anyone who leaves of their own accord.
--   5. org_members_drop_club_access: a removal leaves a hidden event's RSVPs
--      alone (policy, RSVPs row: a hidden event keeps its RSVPs).
--   6. events_admission_grandfather and the leave arm of
--      org_members_event_access_on_leave never store an approval for a person
--      the club keeps out.
--   7. POST-CHECK in the transaction: every md5 below, definer settings,
--      grants, the trigger and its place in the name order; then BY BEHAVIOUR
--      in one block the private SQLSTATE P0C41 always rolls back.
--   8. notify pgrst.
--
-- KEPT OUT, written inline (triggers and the officer's own client can't ask
-- event_part_state: it answers 'outside' about anyone but the caller to a
-- browser role). It is event_part_state's kept_out arm word for word, with
-- the org_removals alias x instead of r, over `public.events e` and
-- `public.orgs o`. src/lib/events/term-rules-migration.test.ts holds every
-- copy to that arm.
--
-- HAND-OVER: org_handover_accept moves two roles (owner -> officer, then
-- officer -> owner). Neither crosses the officer line, so the new trigger
-- does nothing there. Triggers AFTER UPDATE OF role on org_members fire in
-- name order: chat_org_members_rooms, org_handovers_drop_on_role_change,
-- then org_members_role_drop_kept_out. An RSVP it deletes takes its event
-- chat row with it (chat_rsvps_room), as the block trigger's do.
--
-- NOT HERE (Franky's notes): kept out looks only at the host club, never at
-- invited clubs; notices already sent stay in Otto; check-ins are never
-- deleted by any of this.
--
-- NO COMMENTS INSIDE FUNCTION BODIES, and no backslash-u anywhere: the
-- production connector drops the first and decodes the second.
--
-- PRE-FLIGHT on PRODUCTION (read-only; catalog only). Expected: the md5s in
-- section 0, never this file's own (the last md5 of each body it restates):
--   select p.oid::regprocedure, md5(p.prosrc) from pg_proc p
--    where p.oid in ('public.queue_event_reminders(timestamptz)'::regprocedure,
--      'public.event_checkin_mark(uuid,uuid)'::regprocedure, 'public.event_checkin_unmark(uuid,uuid)'::regprocedure,
--      'public.event_checkin_clear(uuid)'::regprocedure, 'public.org_members_drop_club_access()'::regprocedure,
--      'public.org_members_event_access_on_leave()'::regprocedure, 'public.events_admission_grandfather()'::regprocedure);
--
-- LOCK. One trigger on org_members (milliseconds of SHARE ROW EXCLUSIVE),
-- seven bodies replaced. lock_timeout 5s: the file fails whole rather than
-- queue; run it again.
--
-- SAFE TO RUN AGAIN: create or replace, drop-if-exists then create for the
-- trigger, and the pre-flight accepts this file's own md5s. RUNNING AN OLDER
-- FILE AGAIN AFTER THIS ONE puts its old body back (20261210120000 would
-- remind Going only again): never do that.
--
-- HOW TO APPLY. Locally, through the unix socket:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261215200000_term_rules.sql
-- Never `supabase db push`, `db reset` or `migration up`. On production only
-- the main session applies it, after Franky's yes (NOT given yet), with the
-- connector's apply_migration (the body between begin and commit), then
-- renames the connector's row to '20261215200000' / 'term_rules'. The
-- behaviour probe borrows nine existing accounts and a throwaway club, all
-- rolled back; it prints nothing about a person.
--
-- DEPLOY ORDER: this file, then the code (the copy and the policy say
-- Interested gets reminders). The old code on the new database is fine.
--
-- ROLLBACK (one transaction): drop trigger if exists
-- org_members_role_drop_kept_out on public.org_members; drop function if
-- exists public.org_members_role_drop_kept_out(); then each other body again
-- with `create or replace`, as its file has it: queue_event_reminders
-- (20261210120000), event_checkin_mark, event_checkin_unmark and
-- event_checkin_clear (20261019120000), org_members_drop_club_access
-- (20260928100000), org_members_event_access_on_leave and
-- events_admission_grandfather (20261211180000); delete from
-- supabase_migrations.schema_migrations where version = '20261215200000';
-- notify pgrst, 'reload schema'; commit.
--
-- REHEARSED on the local stack on Dec 15, 2026: a dry run ending in ROLLBACK;
-- then applied: "pre-flight ok (not applied yet)", "definitions, grants and
-- triggers ok", "post-check ok (65 behaviour steps)", COMMIT; applied again:
-- "applied before; running again", the same. Ten broken copies (Going only,
-- mark ignoring hidden or kept out, the trigger on another column, a removal
-- dropping hidden RSVPs, a grandfathered approval for someone kept out, unmark
-- or clear on a hidden event, a kept-out leaver keeping RSVPs, no demotion
-- arm) each failed the probe. event-checkins-check.sql (132),
-- event-requests-check.sql (108), event-updates-handover-check.sql (94) and
-- event-updates-handover-race.sh (21) still pass. The md5s for "without its
-- notes" drop whole `--` lines, which reproduces production's stored
-- event_checkin_state (f9c24e3a..., 20261214100000). A greedy strip (each
-- `--` to end of line plus the whitespace before it, blank lines included)
-- reproduces that md5 too; queue_event_reminders (9b74b921...) and
-- org_members_drop_club_access (f42a890f...) read differently under it, so
-- the pre-flight accepts those as well. Production: NOT read or
-- touched; the local cron job is switched off (active false), so the
-- post-check reports that instead of requiring it.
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
      ('public.events', array['id', 'org_id', 'creator_id', 'title', 'starts_at', 'ends_at', 'created_at', 'deleted_at', 'admission', 'visibility']),
      ('public.rsvps', array['event_id', 'user_id', 'status']),
      ('public.orgs', array['id', 'owner_id', 'hidden_at']),
      ('public.org_members', array['org_id', 'user_id', 'role']),
      ('public.org_removals', array['org_id', 'user_id']),
      ('public.blocks', array['blocker_id', 'blocked_id']),
      ('public.event_requests', array['event_id', 'user_id', 'status', 'resolved_at']),
      ('public.event_checkins', array['event_id', 'user_id']),
      ('public.notifications', array['user_id', 'actor_id', 'type', 'org_id', 'event_id', 'event_title', 'event_starts_at'])
    ) as t (tbl, cols)
  loop
    if to_regclass(r.tbl) is null then
      raise exception 'term-rules: % is missing', r.tbl;
    end if;
    if (select count(*) from pg_attribute a where a.attrelid = r.tbl::regclass and not a.attisdropped
          and a.attname = any (r.cols)) <> cardinality(r.cols) then
      raise exception 'term-rules: a column this file reads is missing on %', r.tbl;
    end if;
  end loop;

  for r in
    select * from (values
      ('public.queue_event_reminders(timestamptz)',      array['51f629383aea6d8032e1ba88fc73de22', '3335c0bfcc88cbb115522a56f8ec0665', '9b74b92158ec4a3cfa7575afe3f50f4e', '5d617614e4d06c70cbcc012e137e327f'], false),
      ('public.event_checkin_mark(uuid,uuid)',           array['1de3dfeb236eb2605c98d89ac2ed3669', '467e489f08a700adc5c92141c40ae459', 'a51f3794cae8d8cedd8e43e873cd00e5'], false),
      ('public.event_checkin_unmark(uuid,uuid)',         array['10474b74b5cbcf7c5ac387ca3304d9b1', 'ff47c60100a0870c3a78ba2fd7a28cf9'], false),
      ('public.event_checkin_clear(uuid)',               array['3910b80e3e06af5f7e3ae227422b608f', 'a93c0e2b6dd16ae7a95e9273b0825382'], false),
      ('public.org_members_drop_club_access()',          array['3e097d76ef92e101e5aa55d533727368', 'ffc92db38178b3a53a54a54edc609310', 'f42a890f42ea1c6558f0f97e99b10777', 'c17485a0e8081a2654f4ded969117b56'], false),
      ('public.org_members_event_access_on_leave()',     array['b236be19a1a4e36de8036bb8c287a52a', 'f8c9d071c950ab53ecefba9c5699f0bd'], false),
      ('public.events_admission_grandfather()',          array['d01efa727414cf3bb1a4b5b3ac5b66df', '46d0ca98e3e71ceef054116c93522155'], false),
      ('public.org_members_role_drop_kept_out()',        array['191362704b414f8d8fbce6b34f892d91'], true),
      ('public.event_part_state(uuid,uuid)',             array['b27fe01412efbed40bc4e9b07f07df04'], false),
      ('public.event_audience_ok(uuid,uuid)',            array['e99e18e6adfefbc6af4875d2fe1015a7'], false),
      ('public.blocks_drop_club_event_access()',         array['666b05cbca591ab08831c7d82b788882'], false),
      ('public.event_prune_audience(uuid,uuid)',         array['e0317128c104890a7226e1c96bbebc4f'], false),
      ('public.run_event_reminders()',                   array['102426b6d987095153cb5fee1661b26f', '4ebcecab806bfd740c1c2fe44d6ef3df'], false),
      ('public.push_on_notification_insert()',           array['c5c529b807d6416702a2052f77db3fe1', '339687183593ba833e0ce957512b23e6'], false)
    ) as t (sig, want, may_be_absent)
  loop
    select md5(p.prosrc) into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if (got is null and not r.may_be_absent) or (got is not null and got <> all (r.want)) then
      raise exception 'term-rules: % reads md5 %; read it first', r.sig, coalesce(got, '(missing)');
    end if;
  end loop;

  select string_agg(p.proname || '(' || oidvectortypes(p.proargtypes) || ')', ', ') into got
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('queue_event_reminders', 'event_checkin_mark', 'event_checkin_unmark', 'event_checkin_clear',
                       'org_members_drop_club_access', 'org_members_event_access_on_leave',
                       'events_admission_grandfather', 'org_members_role_drop_kept_out')
     and p.proname || '(' || oidvectortypes(p.proargtypes) || ')' not in (
       'queue_event_reminders(timestamp with time zone)', 'event_checkin_mark(uuid, uuid)',
       'event_checkin_unmark(uuid, uuid)', 'event_checkin_clear(uuid)', 'org_members_drop_club_access()',
       'org_members_event_access_on_leave()', 'events_admission_grandfather()', 'org_members_role_drop_kept_out()');
  if got is not null then
    raise exception 'term-rules: another function holds one of the names: %', got;
  end if;

  select pg_get_constraintdef(c.oid) into got from pg_constraint c
   where c.conrelid = 'public.rsvps'::regclass and c.conname = 'rsvps_status_check';
  if got is distinct from 'CHECK ((status = ANY (ARRAY[''going''::text, ''maybe''::text, ''no''::text])))' then
    raise exception 'term-rules: rsvps_status_check drifted: %; re-read who is Interested', coalesce(got, '(missing)');
  end if;

  for r in
    select * from (values
      ('public.notifications', 'trg_push_on_notification', 'public.push_on_notification_insert()'),
      ('public.org_members', 'org_members_drop_club_access', 'public.org_members_drop_club_access()'),
      ('public.org_members', 'org_members_event_access_on_leave', 'public.org_members_event_access_on_leave()'),
      ('public.events', 'events_admission_grandfather', 'public.events_admission_grandfather()'),
      ('public.blocks', 'blocks_drop_club_event_access', 'public.blocks_drop_club_event_access()')
    ) as t (tbl, tg, fn)
  loop
    if not exists (select 1 from pg_trigger t
                    where t.tgrelid = r.tbl::regclass and t.tgname = r.tg
                      and t.tgfoid = to_regprocedure(r.fn) and t.tgenabled = 'O') then
      raise exception 'term-rules: trigger % on % is missing, disabled or calls something else', r.tg, r.tbl;
    end if;
  end loop;

  if (select count(*) from cron.job j where j.jobname = 'vibe-event-reminders'
        and j.schedule = '*/5 * * * *' and j.command = 'select public.run_event_reminders()') <> 1 then
    raise exception 'term-rules: the cron job vibe-event-reminders is not the one 20261210120000 made';
  end if;

  raise notice 'term-rules: pre-flight ok (%)',
    case when to_regprocedure('public.org_members_role_drop_kept_out()') is null
         then 'not applied yet' else 'applied before; running again' end;
end $$;

-- 1. REMINDERS TO GOING AND INTERESTED (call 18) -----------------------------------
create or replace function public.queue_event_reminders(p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_now      timestamptz := coalesce(p_now, now());
  v_inserted integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  insert into public.notifications
    (user_id, actor_id, type, org_id, event_id, event_title, event_starts_at)
  select r.user_id, e.creator_id, k.kind, e.org_id, e.id, e.title, e.starts_at
    from (values ('event_reminder_day',  interval '24 hours', interval '23 hours'),
                 ('event_reminder_hour', interval '1 hour',   interval '0 hours'))
           as k (kind, lead_time, window_floor)
    join public.events e
      on e.starts_at >  v_now + k.window_floor
     and e.starts_at <= v_now + k.lead_time
     and e.created_at <= e.starts_at - k.lead_time
    join public.rsvps r
      on r.event_id = e.id
     and r.status in ('going', 'maybe')
    left join public.orgs o
      on o.id = e.org_id
   where (e.org_id is null or (o.id is not null and o.hidden_at is null))
     and public.event_audience_ok(e.id, r.user_id)
  on conflict (user_id, event_id, type)
     where type in ('event_reminder_day', 'event_reminder_hour')
     do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

comment on function public.queue_event_reminders(timestamptz) is
  'Writes the event reminders due at p_now: event_reminder_day for events starting in (p_now+23h, p_now+24h] posted at least 24 h ahead, event_reminder_hour for (p_now, p_now+1h] posted at least 1 h ahead; to RSVPs that are going or maybe (Interested), who pass event_audience_ok, in clubs that are not hidden. Once each (notifications_event_reminder_once). Returns rows written (20261210120000; Interested since 20261215200000).';

-- 2. MARK AS HERE: never a hidden event, never someone the club keeps out ------------
create or replace function public.event_checkin_mark(p_event_id uuid, p_user_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_starts timestamptz;
  v_ends   timestamptz;
  v_hidden timestamptz;
  v_gone   timestamptz;
begin
  if (select auth.uid()) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select e.starts_at, e.ends_at, o.hidden_at, e.deleted_at
    into v_starts, v_ends, v_hidden, v_gone
    from public.events e
    left join public.orgs o on o.id = e.org_id
   where e.id = p_event_id;
  if not found or v_gone is not null then
    return 'not_found';
  end if;
  if not public.can_manage_event(p_event_id) then
    return 'not_manager';
  end if;
  if public.is_restricted_now() then
    return 'restricted';
  end if;
  if v_hidden is not null then
    return 'org_hidden';
  end if;
  if now() < v_starts - interval '1 hour' or now() > v_ends + interval '24 hours' then
    return 'outside_window';
  end if;
  if not exists (select 1 from public.rsvps r
                  where r.event_id = p_event_id and r.user_id = p_user_id
                    and r.status in ('going', 'maybe'))
     or exists (select 1
                  from public.events e
                  left join public.orgs o on o.id = e.org_id
                 where e.id = p_event_id
                   and not exists (select 1 from public.org_members m
                                    where m.org_id = e.org_id and m.user_id = p_user_id and m.role in ('owner', 'admin'))
                   and (exists (select 1 from public.org_removals x
                                 where x.org_id = e.org_id and x.user_id = p_user_id)
                        or exists (select 1 from public.blocks b
                                    where b.blocked_id = p_user_id
                                      and (b.blocker_id = o.owner_id
                                           or exists (select 1 from public.org_members m
                                                       where m.org_id = e.org_id and m.user_id = b.blocker_id
                                                         and m.role in ('owner', 'admin')))))) then
    return 'not_on_list';
  end if;
  insert into public.event_checkins (event_id, user_id)
  values (p_event_id, p_user_id)
  on conflict (event_id, user_id) do nothing;
  if found then
    return 'marked';
  end if;
  return 'already';
end
$$;

comment on function public.event_checkin_mark(uuid, uuid) is
  'Event check-in (20261019120000, 20261215200000): an officer marks someone with a going/maybe RSVP as here, from 1 h before the start to 24 h after the end; works with check-in stopped. A hidden event is not_found; someone the club keeps out (removed, or blocked by its owner or a current owner/officer; never its own officers) is not_on_list, never told apart. Answers marked | already | not_found | not_manager | restricted | org_hidden | outside_window | not_on_list. Caller = auth.uid(); 42501 without one.';

-- 3. A HIDE KEEPS ITS CHECK-INS: no unmark, no clear on a hidden event -------------
create or replace function public.event_checkin_unmark(p_event_id uuid, p_user_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.deleted_at is null) then
    return 'not_found';
  end if;
  if not public.can_manage_event(p_event_id) then
    return 'not_manager';
  end if;
  delete from public.event_checkins c
   where c.event_id = p_event_id and c.user_id = p_user_id;
  return 'removed';
end
$$;

comment on function public.event_checkin_unmark(uuid, uuid) is
  'Event check-in (20261019120000, 20261215200000): an officer takes one check-in off (idempotent). A hidden event is not_found: its check-ins stay for the term. Answers removed | not_found | not_manager. Caller = auth.uid(); 42501 without one.';

create or replace function public.event_checkin_clear(p_event_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id and e.deleted_at is null) then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not public.can_manage_event(p_event_id) then
    return jsonb_build_object('status', 'not_manager');
  end if;
  delete from public.event_checkins c where c.event_id = p_event_id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('status', 'cleared', 'cleared', v_n);
end
$$;

comment on function public.event_checkin_clear(uuid) is
  'Event check-in (20261019120000, 20261215200000): an officer deletes all of an event''s check-ins. A hidden event is not_found: its check-ins stay for the term. jsonb {status: cleared | not_found | not_manager, cleared}. Caller = auth.uid(); 42501 without one.';

-- 4. A ROLE CHANGE MOVES THE OFFICER LINE: drop what a block now keeps out ----------
create or replace function public.org_members_role_drop_kept_out()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role in ('owner', 'admin') and old.role not in ('owner', 'admin') then
    delete from public.rsvps r
     using public.events e, public.blocks b
     where e.id = r.event_id
       and e.org_id = new.org_id
       and b.blocker_id = new.user_id
       and b.blocked_id = r.user_id
       and e.ends_at > now()
       and e.deleted_at is null
       and not exists (select 1 from public.org_members m
                        where m.org_id = new.org_id and m.user_id = r.user_id and m.role in ('owner', 'admin'));
    delete from public.event_requests q
     using public.events e, public.blocks b
     where e.id = q.event_id
       and e.org_id = new.org_id
       and b.blocker_id = new.user_id
       and b.blocked_id = q.user_id
       and e.ends_at > now()
       and e.deleted_at is null
       and not exists (select 1 from public.org_members m
                        where m.org_id = new.org_id and m.user_id = q.user_id and m.role in ('owner', 'admin'));
  elsif old.role in ('owner', 'admin') and new.role not in ('owner', 'admin') then
    delete from public.rsvps r
     using public.events e, public.orgs o
     where e.id = r.event_id
       and o.id = e.org_id
       and e.org_id = new.org_id
       and r.user_id = new.user_id
       and e.ends_at > now()
       and e.deleted_at is null
       and not exists (select 1 from public.org_members m
                        where m.org_id = e.org_id and m.user_id = new.user_id and m.role in ('owner', 'admin'))
       and (exists (select 1 from public.org_removals x
                     where x.org_id = e.org_id and x.user_id = new.user_id)
            or exists (select 1 from public.blocks b
                        where b.blocked_id = new.user_id
                          and (b.blocker_id = o.owner_id
                               or exists (select 1 from public.org_members m
                                           where m.org_id = e.org_id and m.user_id = b.blocker_id
                                             and m.role in ('owner', 'admin')))));
    delete from public.event_requests q
     using public.events e, public.orgs o
     where e.id = q.event_id
       and o.id = e.org_id
       and e.org_id = new.org_id
       and q.user_id = new.user_id
       and e.ends_at > now()
       and e.deleted_at is null
       and not exists (select 1 from public.org_members m
                        where m.org_id = e.org_id and m.user_id = new.user_id and m.role in ('owner', 'admin'))
       and (exists (select 1 from public.org_removals x
                     where x.org_id = e.org_id and x.user_id = new.user_id)
            or exists (select 1 from public.blocks b
                        where b.blocked_id = new.user_id
                          and (b.blocker_id = o.owner_id
                               or exists (select 1 from public.org_members m
                                           where m.org_id = e.org_id and m.user_id = b.blocker_id
                                             and m.role in ('owner', 'admin')))));
  end if;
  return null;
end
$$;

comment on function public.org_members_role_drop_kept_out() is
  'Call 13 (20261215200000): AFTER UPDATE OF role on org_members. Made owner or officer: the RSVPs and requests of the people they blocked go, for the club''s events that have not ended and are not hidden (never another owner or officer''s). Made a plain member while the club keeps them out (removed, or blocked by its owner or a current owner/officer): their own go the same way. Owner <-> officer (a hand-over) does nothing. Check-ins are never touched. SECURITY DEFINER; inline SQL only.';

drop trigger if exists org_members_role_drop_kept_out on public.org_members;
create trigger org_members_role_drop_kept_out
  after update of role on public.org_members
  for each row when (old.role is distinct from new.role)
  execute function public.org_members_role_drop_kept_out();

-- 5. A REMOVAL LEAVES A HIDDEN EVENT'S RSVPs ALONE (call 14) ------------------------
create or replace function public.org_members_drop_club_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.channel_members cm
   using public.channels c
   where c.id = cm.channel_id
     and c.org_id = old.org_id
     and cm.user_id = old.user_id;

  delete from public.org_channel_members ocm
   using public.channels c
   where c.id = ocm.channel_id
     and c.org_id = old.org_id
     and ocm.user_id = old.user_id;

  if exists (select 1 from public.org_removals r
              where r.org_id = old.org_id and r.user_id = old.user_id) then
    delete from public.rsvps rv
     using public.events e
     where e.id = rv.event_id
       and e.org_id = old.org_id
       and e.ends_at > now()
       and e.deleted_at is null
       and rv.user_id = old.user_id;
  end if;

  return old;
end
$$;

comment on function public.org_members_drop_club_access() is
  'S67 sec wave 2 #14/#15, 20261215200000: AFTER DELETE on org_members. Drops the ex-member''s channel_members and org_channel_members rows on the club''s channels; when an org_removals row exists (a removal, not a leave) also their RSVPs to the club''s events that haven''t ended and are not hidden (a hidden event keeps its RSVPs). SECURITY DEFINER because self-leave deletes with the cookie client.';

-- 6. NO APPROVAL FOR SOMEONE THE CLUB KEEPS OUT; a kept-out leaver's RSVPs go ------
create or replace function public.org_members_event_access_on_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.users u where u.id = old.user_id) then
    return null;
  end if;
  delete from public.rsvps r
   using public.events e
   where e.id = r.event_id
     and r.user_id = old.user_id
     and e.visibility = 'invited'
     and e.ends_at > now()
     and e.deleted_at is null
     and not exists (select 1 from public.org_members m
                      where m.user_id = old.user_id
                        and (m.org_id = e.org_id
                             or m.org_id in (select i.org_id from public.event_invited_clubs i where i.event_id = e.id)));
  delete from public.event_requests q
   using public.events e
   where e.id = q.event_id
     and q.user_id = old.user_id
     and e.visibility = 'invited'
     and e.ends_at > now()
     and e.deleted_at is null
     and not exists (select 1 from public.org_members m
                      where m.user_id = old.user_id
                        and (m.org_id = e.org_id
                             or m.org_id in (select i.org_id from public.event_invited_clubs i where i.event_id = e.id)));
  if not exists (select 1 from public.orgs o where o.id = old.org_id)
     or exists (select 1 from public.org_removals x where x.org_id = old.org_id and x.user_id = old.user_id) then
    return null;
  end if;
  delete from public.rsvps r
   using public.events e, public.orgs o
   where e.id = r.event_id
     and o.id = e.org_id
     and e.org_id = old.org_id
     and r.user_id = old.user_id
     and e.ends_at > now()
     and e.deleted_at is null
     and not exists (select 1 from public.org_members m
                      where m.org_id = e.org_id and m.user_id = old.user_id and m.role in ('owner', 'admin'))
     and (exists (select 1 from public.org_removals x
                   where x.org_id = e.org_id and x.user_id = old.user_id)
          or exists (select 1 from public.blocks b
                      where b.blocked_id = old.user_id
                        and (b.blocker_id = o.owner_id
                             or exists (select 1 from public.org_members m
                                         where m.org_id = e.org_id and m.user_id = b.blocker_id
                                           and m.role in ('owner', 'admin')))));
  delete from public.event_requests q
   using public.events e, public.orgs o
   where e.id = q.event_id
     and o.id = e.org_id
     and e.org_id = old.org_id
     and q.user_id = old.user_id
     and e.ends_at > now()
     and e.deleted_at is null
     and not exists (select 1 from public.org_members m
                      where m.org_id = e.org_id and m.user_id = old.user_id and m.role in ('owner', 'admin'))
     and (exists (select 1 from public.org_removals x
                   where x.org_id = e.org_id and x.user_id = old.user_id)
          or exists (select 1 from public.blocks b
                      where b.blocked_id = old.user_id
                        and (b.blocker_id = o.owner_id
                             or exists (select 1 from public.org_members m
                                         where m.org_id = e.org_id and m.user_id = b.blocker_id
                                           and m.role in ('owner', 'admin')))));
  insert into public.event_requests as q (event_id, user_id, status, resolved_at)
  select r.event_id, old.user_id, 'approved', now()
    from public.rsvps r
    join public.events e on e.id = r.event_id
    left join public.orgs o on o.id = e.org_id
   where r.user_id = old.user_id
     and r.status in ('going', 'maybe')
     and e.org_id = old.org_id
     and e.admission = 'request'
     and e.ends_at > now()
     and e.deleted_at is null
     and not (not exists (select 1 from public.org_members m
                           where m.org_id = e.org_id and m.user_id = old.user_id and m.role in ('owner', 'admin'))
              and (exists (select 1 from public.org_removals x
                            where x.org_id = e.org_id and x.user_id = old.user_id)
                   or exists (select 1 from public.blocks b
                               where b.blocked_id = old.user_id
                                 and (b.blocker_id = o.owner_id
                                      or exists (select 1 from public.org_members m
                                                  where m.org_id = e.org_id and m.user_id = b.blocker_id
                                                    and m.role in ('owner', 'admin'))))))
  on conflict (event_id, user_id) do update
    set status = 'approved', resolved_at = coalesce(q.resolved_at, now());
  return null;
end
$$;

comment on function public.org_members_event_access_on_leave() is
  '20261211180000, 20261215200000: AFTER DELETE on org_members. (a) Drops the ex-member''s RSVPs and requests on invited events that have not ended where they are no longer in the host club or any invited club. (b) On a voluntary leave: if the club keeps them out (blocked by its owner or a current owner/officer), their RSVPs and requests for its events that have not ended and are not hidden go; otherwise an approval is stored for each By request event of that club they hold Going or Interested on, so they stay Going (never for someone kept out). Skips (b) while the club is being deleted; does nothing while the account is. SECURITY DEFINER; inline SQL only.';

create or replace function public.events_admission_grandfather()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.event_requests (event_id, user_id, status, resolved_at)
  select r.event_id, r.user_id, 'approved', now()
    from public.rsvps r
   where r.event_id = new.id
     and r.status in ('going', 'maybe')
     and not exists (select 1 from public.org_members m
                      where m.org_id = new.org_id and m.user_id = r.user_id)
     and not exists (select 1
                       from public.events e
                       left join public.orgs o on o.id = e.org_id
                      where e.id = new.id
                        and not exists (select 1 from public.org_members m
                                         where m.org_id = e.org_id and m.user_id = r.user_id and m.role in ('owner', 'admin'))
                        and (exists (select 1 from public.org_removals x
                                      where x.org_id = e.org_id and x.user_id = r.user_id)
                             or exists (select 1 from public.blocks b
                                         where b.blocked_id = r.user_id
                                           and (b.blocker_id = o.owner_id
                                                or exists (select 1 from public.org_members m
                                                            where m.org_id = e.org_id and m.user_id = b.blocker_id
                                                              and m.role in ('owner', 'admin'))))))
  on conflict (event_id, user_id) do nothing;
  return null;
end
$$;

comment on function public.events_admission_grandfather() is
  '20261211180000, 20261215200000: AFTER UPDATE OF admission on events, when it goes from open to request. Stores an approval for every Going or Interested holder who is not a member of the club, so they stay Going; never for someone the club keeps out (removed, or blocked by its owner or a current owner/officer). SECURITY DEFINER; inline SQL only.';

-- 7. POST-CHECK inside the transaction: any miss undoes the whole file -------------
do $$
declare
  got text;
  bad text := '';
  r   record;
  api text;
begin
  for r in
    select * from (values
      ('public.queue_event_reminders(timestamptz)',      array['5d617614e4d06c70cbcc012e137e327f'], true),
      ('public.event_checkin_mark(uuid,uuid)',           array['a51f3794cae8d8cedd8e43e873cd00e5'], true),
      ('public.event_checkin_unmark(uuid,uuid)',         array['ff47c60100a0870c3a78ba2fd7a28cf9'], true),
      ('public.event_checkin_clear(uuid)',               array['a93c0e2b6dd16ae7a95e9273b0825382'], true),
      ('public.org_members_drop_club_access()',          array['c17485a0e8081a2654f4ded969117b56'], false),
      ('public.org_members_event_access_on_leave()',     array['f8c9d071c950ab53ecefba9c5699f0bd'], false),
      ('public.events_admission_grandfather()',          array['46d0ca98e3e71ceef054116c93522155'], false),
      ('public.org_members_role_drop_kept_out()',        array['191362704b414f8d8fbce6b34f892d91'], false),
      ('public.event_part_state(uuid,uuid)',             array['b27fe01412efbed40bc4e9b07f07df04'], true),
      ('public.event_audience_ok(uuid,uuid)',            array['e99e18e6adfefbc6af4875d2fe1015a7'], true),
      ('public.blocks_drop_club_event_access()',         array['666b05cbca591ab08831c7d82b788882'], false),
      ('public.event_prune_audience(uuid,uuid)',         array['e0317128c104890a7226e1c96bbebc4f'], true),
      ('public.run_event_reminders()',                   array['102426b6d987095153cb5fee1661b26f', '4ebcecab806bfd740c1c2fe44d6ef3df'], true),
      ('public.push_on_notification_insert()',           array['c5c529b807d6416702a2052f77db3fe1', '339687183593ba833e0ce957512b23e6'], false)
    ) as t (sig, want, callable)
  loop
    select md5(p.prosrc) into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if got is null or got <> all (r.want) then
      bad := bad || format(' %s reads md5 %s;', r.sig, coalesce(got, '(missing)'));
      continue;
    end if;
    if r.sig <> 'public.push_on_notification_insert()'
       and not exists (select 1 from pg_proc p where p.oid = to_regprocedure(r.sig)
                          and p.prosecdef and p.proconfig = array['search_path=""']) then
      bad := bad || format(' %s is not SECURITY DEFINER on an empty search_path;', r.sig);
    end if;
    if r.callable then
      foreach api in array array['anon', 'authenticated', 'service_role'] loop
        if not has_function_privilege(api, to_regprocedure(r.sig), 'execute') then
          bad := bad || format(' %s lacks EXECUTE on %s;', api, r.sig);
        end if;
      end loop;
      if exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                  where p.oid = to_regprocedure(r.sig) and a.grantee = 0) then
        bad := bad || format(' PUBLIC holds EXECUTE on %s;', r.sig);
      end if;
    end if;
  end loop;

  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.org_members'::regclass
                    and t.tgname = 'org_members_role_drop_kept_out'
                    and t.tgfoid = 'public.org_members_role_drop_kept_out()'::regprocedure
                    and t.tgenabled = 'O' and t.tgtype = 17
                    and t.tgattr::text = (select a.attnum::text from pg_attribute a
                                           where a.attrelid = 'public.org_members'::regclass and a.attname = 'role')
                    and pg_get_triggerdef(t.oid) like '% WHEN ((old.role IS DISTINCT FROM new.role)) %') then
    bad := bad || ' trigger org_members_role_drop_kept_out is not AFTER UPDATE OF role FOR EACH ROW WHEN the role changes;';
  end if;
  select string_agg(t.tgname, ', ' order by t.tgname) into got
    from pg_trigger t
   where t.tgrelid = 'public.org_members'::regclass and not t.tgisinternal
     and t.tgtype & 16 = 16 and t.tgtype & 2 = 0;
  if got is distinct from 'chat_org_members_rooms, org_handovers_drop_on_role_change, org_members_role_drop_kept_out' then
    bad := bad || format(' the AFTER UPDATE triggers on org_members are now: %s;', coalesce(got, '(none)'));
  end if;

  if (select count(*) from cron.job j where j.jobname = 'vibe-event-reminders'
        and j.schedule = '*/5 * * * *' and j.command = 'select public.run_event_reminders()') <> 1 then
    bad := bad || ' the cron job vibe-event-reminders moved;';
  end if;
  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.notifications'::regclass and t.tgname = 'trg_push_on_notification'
                    and t.tgfoid = 'public.push_on_notification_insert()'::regprocedure and t.tgenabled = 'O') then
    bad := bad || ' trg_push_on_notification moved;';
  end if;

  if bad <> '' then
    raise exception 'term-rules post-check failed:%', bad;
  end if;
  raise notice 'term-rules: definitions, grants and triggers ok (cron job active: %)',
    (select j.active from cron.job j where j.jobname = 'vibe-event-reminders');
end $$;

-- 7b. BY BEHAVIOUR. Every step runs in its own subtransaction; all of them sit
-- in one block that the private SQLSTATE P0C41 rolls back: the throwaway club,
-- its events, RSVPs, asks, blocks, check-ins, reminders and queued pushes, and
-- the nine accounts' school_verified. [what, role, sql, answer]: the answer is
-- the statement's one value as text, 'ok' for a statement with none, or the
-- SQLSTATE that refused it. One wrong answer undoes the whole file.
-- Events: 1 reminders (400 days on), 2 under way, 3 upcoming, 4 upcoming and
-- hidden, 5 ended, 6 By request, 7 open (made By request below).
do $$
declare
  o     uuid := gen_random_uuid();
  ev    uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
                        gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  h     uuid := gen_random_uuid();
  tb    timestamptz := date_trunc('minute', now()) + interval '400 days';
  ids   uuid[];
  ua    uuid;
  ub    uuid;
  ub2   uuid;
  um    uuid;
  ux    uuid;
  uk    uuid;
  up    uuid;
  up2   uuid;
  ur    uuid;
  r0    text := current_setting('role', true);
  c0    text := current_setting('request.jwt.claims', true);
  steps text[];
  step  text[];
  got   text;
  bad   text := '';
  ran   integer := 0;
  ins   constant text := 'insert into public.events (id, org_id, creator_id, title, starts_at, ends_at, created_at, deleted_at, admission) values (%L, %L, %L, ''Term rules probe'', %L, %L, %L, %L, %L)';
  rl    constant text := 'update public.org_members set role = %L where org_id = %L and user_id = %L';
  blk   constant text := 'insert into public.blocks (blocker_id, blocked_id) values (%L, %L)';
  mark  constant text := 'select public.event_checkin_mark(%L, %L)';
  who   constant text := 'select set_config(''request.jwt.claims'', %L, true) is not null';
  queue constant text := 'select public.queue_event_reminders(%L) >= %s';
  mine  constant text := 'select concat_ws(''/'', %s) from public.rsvps where user_id = %L';
begin
  select array_agg(z.id order by z.created_at, z.id) into ids
    from (select p.id, p.created_at from public.users p
           where exists (select 1 from auth.users x where x.id = p.id)
             and not p.is_platform_admin
             and not exists (select 1 from public.blocks x where p.id in (x.blocker_id, x.blocked_id))
             and not exists (select 1 from public.account_restrictions x where x.user_id = p.id)
           order by p.created_at, p.id limit 9) z;
  if coalesce(cardinality(ids), 0) < 9 then
    raise notice 'term-rules: fewer than nine plain accounts; behaviour probe skipped';
    return;
  end if;
  ua := ids[1]; ub := ids[2]; ub2 := ids[3]; um := ids[4]; ux := ids[5];
  uk := ids[6]; up := ids[7]; up2 := ids[8]; ur := ids[9];

  steps := array[
    array['setup: confirmed accounts', '', format('update public.users set school_verified = true where id = any (%L)', ids), 'ok'],
    array['setup: a club', '', format('insert into public.orgs (id, handle, name, owner_id, verified) values (%L, %L, ''Term rules probe'', %L, true)', o, 'probe' || left(replace(o::text, '-', ''), 12), ua), 'ok'],
    array['setup: an owner, two officers, three members', '', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner''), (%L, %L, ''admin''), (%L, %L, ''admin''), (%L, %L, ''member''), (%L, %L, ''member''), (%L, %L, ''member'')', o, ua, o, ub, o, ub2, o, um, o, up2, o, ur), 'ok'],
    array['setup: someone the club took out', '', format('insert into public.org_removals (org_id, user_id, removed_by) values (%L, %L, %L)', o, uk, ua), 'ok'],
    array['setup: reminders event', '', format(ins, ev[1], o, ua, tb + interval '24 hours 5 minutes', tb + interval '26 hours', tb - interval '2 days', null, 'open'), 'ok'],
    array['setup: under way', '', format(ins, ev[2], o, ua, now() - interval '30 minutes', now() + interval '2 hours', now() - interval '1 day', null, 'open'), 'ok'],
    array['setup: upcoming', '', format(ins, ev[3], o, ua, now() + interval '2 days', now() + interval '2 days 3 hours', now() - interval '1 day', null, 'open'), 'ok'],
    array['setup: upcoming, hidden', '', format(ins, ev[4], o, ua, now() + interval '2 days', now() + interval '2 days 3 hours', now() - interval '1 day', now(), 'open'), 'ok'],
    array['setup: ended', '', format(ins, ev[5], o, ua, now() - interval '1 day', now() - interval '20 hours', now() - interval '2 days', null, 'open'), 'ok'],
    array['setup: By request', '', format(ins, ev[6], o, ua, now() + interval '2 days', now() + interval '2 days 3 hours', now() - interval '1 day', null, 'request'), 'ok'],
    array['setup: open, to be made By request', '', format(ins, ev[7], o, ua, now() + interval '2 days', now() + interval '2 days 3 hours', now() - interval '1 day', null, 'open'), 'ok'],

    array['reminders: Going, Interested, Not going, Interested but taken out', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''maybe''), (%L, %L, ''no''), (%L, %L, ''maybe'')', ev[1], up, ev[1], up2, ev[1], ub2, ev[1], uk), 'ok'],
    array['the day run', 'service_role', format(queue, tb + interval '5 minutes', 2), 'true'],
    array['the hour run', 'service_role', format(queue, tb + interval '23 hours 5 minutes', 2), 'true'],
    array['both again', 'service_role', format('select public.queue_event_reminders(%L) + public.queue_event_reminders(%L) >= 0', tb + interval '5 minutes', tb + interval '23 hours 5 minutes'), 'true'],
    array['one day and one hour row each for Going and Interested; none for Not going or taken out', '', format('select concat_ws(''/'', count(*) filter (where user_id = %L and type = ''event_reminder_day''), count(*) filter (where user_id = %L and type = ''event_reminder_hour''), count(*) filter (where user_id = %L and type = ''event_reminder_day''), count(*) filter (where user_id = %L and type = ''event_reminder_hour''), count(*) filter (where user_id = %L), count(*) filter (where user_id = %L)) from public.notifications where event_id = %L', up, up, up2, up2, ub2, uk, ev[1]), '1/1/1/1/0/0'],
    array['a browser can''t queue reminders', 'authenticated', format(queue, tb, 0), '42501'],
    array['nor can anon', 'anon', format(queue, tb, 0), '42501'],

    array['mark: two people and someone taken out are Going', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''maybe''), (%L, %L, ''going'')', ev[2], up, ev[2], ur, ev[2], uk), 'ok'],
    array['signed in as an officer', '', format(who, json_build_object('sub', ub, 'role', 'authenticated')::text), 'true'],
    array['mark someone taken out', 'authenticated', format(mark, ev[2], uk), 'not_on_list'],
    array['mark someone on the list', 'authenticated', format(mark, ev[2], up), 'marked'],

    array['a plain member blocks someone', '', format(blk, um, ux), 'ok'],
    array['who is Going to every kind of event', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going'')', ev[2], ux, ev[3], ux, ev[4], ux, ev[5], ux), 'ok'],
    array['and asked to go to the By request one', '', format('insert into public.event_requests (event_id, user_id) values (%L, %L)', ev[6], ux), 'ok'],
    array['the member who blocked is made an officer', 'service_role', format(rl, 'admin', o, um), 'ok'],
    array['under way and upcoming go, hidden and ended stay, the ask goes', '', format('select concat_ws(''/'', count(*) filter (where event_id = %L), count(*) filter (where event_id = %L), count(*) filter (where event_id = %L), count(*) filter (where event_id = %L), (select count(*) from public.event_requests q where q.user_id = %L and q.event_id = %L)) from public.rsvps where user_id = %L', ev[2], ev[3], ev[4], ev[5], ux, ev[6], ux), '0/0/1/1/0'],
    array['a leftover Interested for them', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''maybe'')', ev[2], ux), 'ok'],
    array['mark someone a current officer blocked', 'authenticated', format(mark, ev[2], ux), 'not_on_list'],

    array['the event is hidden', '', format('update public.events set deleted_at = now() where id = %L', ev[2]), 'ok'],
    array['mark on a hidden event', 'authenticated', format(mark, ev[2], up), 'not_found'],
    array['unmark on a hidden event', 'authenticated', format('select public.event_checkin_unmark(%L, %L)', ev[2], up), 'not_found'],
    array['clear on a hidden event', 'authenticated', format('select public.event_checkin_clear(%L) ->> ''status''', ev[2]), 'not_found'],
    array['its check-in stays', '', format('select count(*) from public.event_checkins where event_id = %L', ev[2]), '1'],
    array['shown again', '', format('update public.events set deleted_at = null where id = %L', ev[2]), 'ok'],
    array['unmark works again', 'authenticated', format('select public.event_checkin_unmark(%L, %L)', ev[2], up), 'removed'],
    array['clear works again', 'authenticated', format('select public.event_checkin_clear(%L) ->> ''status''', ev[2]), 'cleared'],
    array['mark Going again', 'authenticated', format(mark, ev[2], up), 'marked'],
    array['mark Interested', 'authenticated', format(mark, ev[2], ur), 'marked'],
    array['signed out', '', format(who, ''), 'true'],
    array['mark with nobody signed in', 'authenticated', format(mark, ev[2], up), '42501'],

    array['the owner blocks an officer (who keeps their RSVPs while an officer)', '', format(blk, ua, ub2), 'ok'],
    array['the owner and both officers are Going', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going'')', ev[3], ua, ev[3], ub, ev[3], ub2, ev[4], ub2), 'ok'],
    array['a hand-over offer', 'service_role', format('insert into public.org_handovers (org_id, id, from_user, to_user) values (%L, %L, %L, %L)', o, h, ua, ub), 'ok'],
    array['accepted: two role changes in one go', 'service_role', format('select public.org_handover_accept(%L, %L, %L)', ub, o, h), 'accepted'],
    array['nobody''s RSVP moved', '', format('select count(*) from public.rsvps where event_id = %L and user_id in (%L, %L, %L)', ev[3], ua, ub, ub2), '3'],
    array['the blocked officer is made a member', 'service_role', format(rl, 'member', o, ub2), 'ok'],
    array['their upcoming RSVP goes, the hidden one stays', '', format('select concat_ws(''/'', count(*) filter (where event_id = %L), count(*) filter (where event_id = %L)) from public.rsvps where user_id = %L', ev[3], ev[4], ub2), '0/1'],
    array['an officer nobody blocked is made a member', 'service_role', format(rl, 'member', o, ua), 'ok'],
    array['keeps theirs', '', format('select count(*) from public.rsvps where event_id = %L and user_id = %L', ev[3], ua), '1'],

    array['the new owner blocks an officer', '', format(blk, ub, um), 'ok'],
    array['who is Going to two events, one By request; so is a member', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''maybe'')', ev[3], um, ev[6], um, ev[6], up2, ev[3], up2), 'ok'],
    array['the blocked officer leaves', '', format('delete from public.org_members where org_id = %L and user_id = %L', o, um), 'ok'],
    array['their RSVPs go and no approval is stored', '', format('select concat_ws(''/'', (select count(*) from public.rsvps r where r.user_id = %L and r.event_id in (%L, %L)), (select count(*) from public.event_requests q where q.user_id = %L and q.event_id = %L))', um, ev[3], ev[6], um, ev[6]), '0/0'],
    array['a member nobody blocked leaves', '', format('delete from public.org_members where org_id = %L and user_id = %L', o, up2), 'ok'],
    array['they stay Going through an approval', '', format('select concat_ws(''/'', (select q.status from public.event_requests q where q.user_id = %L and q.event_id = %L), (select count(*) from public.rsvps r where r.user_id = %L and r.event_id in (%L, %L)))', up2, ev[6], up2, ev[3], ev[6]), 'approved/2'],

    array['an open event: someone taken out and someone outside the club are Going', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''maybe'')', ev[7], uk, ev[7], up), 'ok'],
    array['it is made By request', '', format('update public.events set admission = ''request'' where id = %L', ev[7]), 'ok'],
    array['an approval for the one outside only', '', format('select concat_ws(''/'', count(*) filter (where user_id = %L), count(*) filter (where user_id = %L)) from public.event_requests where event_id = %L and status = ''approved''', up, uk, ev[7]), '1/0'],

    array['a member Going upcoming, hidden and ended', '', format('insert into public.rsvps (event_id, user_id, status) values (%L, %L, ''going''), (%L, %L, ''going''), (%L, %L, ''going'')', ev[3], ur, ev[4], ur, ev[5], ur), 'ok'],
    array['taken out: the removal first', '', format('insert into public.org_removals (org_id, user_id, removed_by) values (%L, %L, %L)', o, ur, ub), 'ok'],
    array['then the membership', '', format('delete from public.org_members where org_id = %L and user_id = %L', o, ur), 'ok'],
    array['upcoming goes; hidden and ended stay', '', format('select concat_ws(''/'', count(*) filter (where event_id = %L), count(*) filter (where event_id = %L), count(*) filter (where event_id = %L)) from public.rsvps where user_id = %L', ev[3], ev[4], ev[5], ur), '0/1/1'],
    array['no role change, leave or removal touched a check-in', '', format('select count(*) from public.event_checkins where event_id = %L and user_id in (%L, %L)', ev[2], up, ur), '2'],
    array['the club is deleted', 'service_role', format('delete from public.orgs where id = %L', o), 'ok']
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
    raise exception using errcode = 'P0C41', message = coalesce(nullif(bad, ''), 'ok');
  exception when sqlstate 'P0C41' then
    bad := sqlerrm;
  end;

  if bad is distinct from 'ok' or ran <> array_length(steps, 1) then
    raise exception 'term-rules: the behaviour probe (% of % steps):%', ran, array_length(steps, 1), bad;
  end if;
  if exists (select 1 from public.orgs where id = o) or exists (select 1 from public.events where id = any (ev))
     or current_setting('role', true) is distinct from r0
     or coalesce(current_setting('request.jwt.claims', true), '') is distinct from coalesce(c0, '') then
    raise exception 'term-rules: the probe left something behind';
  end if;
  raise notice 'term-rules: post-check ok (% behaviour steps)', ran;
end $$;

-- 8. tell PostgREST (delivered at commit) -----------------------------------------------
notify pgrst, 'reload schema';

commit;

-- ---------------------------------------------------------------------------
-- 20261215100000_event_updates_and_handover.sql
--
-- PLAIN ENGLISH
-- Two things the first officers asked for (the contract is
-- handoffs/2026-12-14-event-updates-and-handover/SPEC.md).
-- A. Send an update: an owner or officer sends one short one-way text to
--    everyone who said Going to a club event. It comes from the club, nobody
--    can reply, and an event gets 3 of them, ever.
-- B. Hand the club over: the owner asks one officer; if that officer says yes
--    they become the owner and the old owner becomes an officer. A club has
--    exactly one owner at every moment, and from today the database refuses a
--    second one.
--
-- WHAT IT DOES
--   0. PRE-FLIGHT (catalog reads and counts): the tables and columns this file
--      reads; the two rules it reuses (event_part_state, event_audience_ok)
--      and the school email trigger read as their files left them; the three
--      CHECKs it widens read as before or as this file leaves them; its own
--      functions are absent or this file's; no browser role can write orgs or
--      org_members.role. STOPS if any club has two owner rows. Reports (never
--      stops on) clubs whose owner_id and owner row disagree.
--   1. public.event_updates: the words, who sent them, how many people they
--      reached, and who took one down. Server only.
--   2. notifications.event_update_id, its two indexes, and four kinds appended
--      after the 20: event_update, club_handover_offer, club_handover_done,
--      club_handover_declined. Shape: an update names its event, its club and
--      the update; a hand-over notice names its club.
--   3. club_log_kind_check: three kinds appended after the 16:
--      event_update_sent, event_update_removed, owner_changed.
--   4. org_members_one_owner: at most one owner row per club.
--      orgs.owner_changed_at: when a club last changed owners.
--   5. public.org_handovers: the one open offer a club may have, the trigger
--      that ends it when either person's role changes, the one that refuses
--      an offer that isn't from the owner to an officer, and the one that
--      takes the offer's Otto row (and its queued push) with it however the
--      offer ends.
--   6. event_update_audience, event_update_send, event_update_remove. The
--      last two write their Club log lines (event_update_sent on 'sent' only;
--      event_update_removed only when an owner or officer took it down) in
--      the same transaction.
--   7. org_handover_accept.
--   8. POST-CHECK (in the transaction; any miss undoes the whole file): every
--      definition, grant, index, CHECK and trigger, then BY BEHAVIOUR in one
--      subtransaction a private SQLSTATE (P0C31) always rolls back.
--   9. notify pgrst.
--
-- HOW THE WORDS MAP (event_update_send). not_found: no such event, an event
-- that was deleted (hidden), or an id some other update already has.
-- forbidden: not an owner or officer of the club now, an event with no club,
-- or an officer whose school email is not confirmed. restricted: the sender is
-- suspended or banned. unverified: the CLUB is not checked, or is hidden (the
-- route says which, it reads the club first). ended, limit, nobody: as named.
-- A body that is blank or over 280 once trimmed is the route's own mistake:
-- 22023. event_update_remove answers forbidden to a restricted person too.
--
-- LOCKS INSIDE THE FUNCTIONS. A send takes its event row (FOR NO KEY UPDATE:
-- an RSVP, which only needs KEY SHARE, never waits; a second send, an edit and
-- a delete do), so two officers can't both take the last place. An accept
-- takes the club, then the two members in user_id order, then the offer:
-- removing a member and deleting the club take them in that same order. A new
-- offer takes the club and its two members FOR SHARE, in that order too, so it
-- waits for an accept, a role change or a hide and then sees what it did.
-- Deleting an ACCOUNT can meet an accept the other way round; Postgres ends
-- one of them with 40P01 and the route says try again.
--
-- GRANTS. event_updates: RLS on, no policy, nothing for anon or authenticated;
-- service_role SELECT and DELETE (DELETE is for cancelling or hiding an event;
-- the functions do every other write). org_handovers: the same, with INSERT
-- too. Callable functions: revoke all from public, EXECUTE to anon,
-- authenticated and service_role, and anon and authenticated get 42501 INSIDE
-- (the standing rule, 20260922090000: never revoke EXECUTE from an API role,
-- that check crashes this image).
-- orgs.owner_changed_at IS READABLE by every signed-in person who can see the
-- club: authenticated holds SELECT on the whole orgs table, so a column can't
-- be held back on its own. That is accepted here (a date, no name, beside
-- owner_id which they read already); nobody but the service role writes it.
-- notifications.event_update_id is readable on your own rows only: an id, and
-- event_updates itself answers nobody but the server.
--
-- NO COMMENTS INSIDE FUNCTION BODIES: production's connector has dropped them
-- before, which changes md5(prosrc).
--
-- PRE-FLIGHT on PRODUCTION (read-only; catalog and counts only, never a row).
-- Expected in brackets; any other answer: STOP and read first.
--   1. Not applied yet [null | null | null | f]:
--     select to_regclass('public.event_updates'), to_regclass('public.org_handovers'),
--            to_regprocedure('public.org_handover_accept(uuid,uuid,uuid)'),
--            exists (select 1 from pg_attribute where attrelid = 'public.notifications'::regclass and attname = 'event_update_id' and not attisdropped);
--   2. Clubs with two owner rows [0: THE one that stops the file], owner rows
--      that are not the club's owner_id [0], clubs with an owner_id and no
--      owner row [0]:
--     select (select count(*) from (select org_id from public.org_members where role = 'owner' group by org_id having count(*) > 1) d),
--            (select count(*) from public.org_members m join public.orgs o on o.id = m.org_id where m.role = 'owner' and m.user_id is distinct from o.owner_id),
--            (select count(*) from public.orgs o where o.owner_id is not null and not exists (select 1 from public.org_members m where m.org_id = o.id and m.role = 'owner'));
--   3. The rules it reuses [b27fe01412efbed40bc4e9b07f07df04 |
--      e99e18e6adfefbc6af4875d2fe1015a7 | 5062f72fdec374a7de95874dd55c3d63]:
--     select p.oid::regprocedure, md5(p.prosrc) from pg_proc p
--      where p.oid in ('public.event_part_state(uuid,uuid)'::regprocedure, 'public.event_audience_ok(uuid,uuid)'::regprocedure,
--                      'public.org_members_officer_school_email()'::regprocedure);
--   4. The CHECKs [20 kinds ending 'event_request_approved'; the shape of
--      20261211180000; 16 kinds ending 'page_changed']:
--     select conname, pg_get_constraintdef(oid) from pg_constraint
--      where conname in ('notifications_type_check', 'notifications_notice_kinds_shape', 'club_log_kind_check');
--
-- LOCK. Two nullable columns (no rewrite), three CHECKs (one scan each of
-- small tables), three indexes on existing tables, one trigger: milliseconds
-- of ACCESS EXCLUSIVE on notifications, club_log, org_members and orgs.
-- lock_timeout 5s makes the file fail whole instead of queueing; run it again.
--
-- SAFE TO RUN AGAIN: if not exists, CREATE OR REPLACE, CHECKs only while they
-- still read the old text, drop-if-exists then create for the trigger.
-- RUNNING OLDER FILES AGAIN AFTER THIS ONE stops at their own pre-flights or
-- probes (20261209120000 and 20261211180000 see the new CHECKs; the probe of
-- 20261210150000 makes a second owner row). That is expected.
--
-- HOW TO APPLY. Locally, through the unix socket:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261215100000_event_updates_and_handover.sql
--   then scripts/sql/event-updates-handover-check.sql (rolls back) and
--   scripts/sql/event-updates-handover-race.sh (two sessions; cleans up).
-- Never `supabase db push` (the CLI is linked to production), `db reset` or
-- `migration up`. On production only the main session applies it, after
-- Franky's yes (NOT given yet), with the connector's apply_migration (the body
-- between begin and commit), then renames the connector's auto-timestamp row to
-- '20261215100000' / 'event_updates_and_handover'. The behaviour probe uses
-- four existing accounts, a throwaway club and event, all rolled back; it
-- prints nothing about a person.
--
-- DEPLOY ORDER: THIS FILE FIRST, then the code. The old code on the new
-- database is fine (it never writes the new kinds, and never makes a second
-- owner). The new code on the old database: the hand-over screen keeps its
-- help line, and sending an update fails with its "try again" sentence.
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. PRE-FLIGHT 1 [event_updates | org_handovers | the function | t].
--   2. Grants [f f | f f | t f f t | t t f t]:
--     select has_any_column_privilege('anon', 'public.event_updates', 'select'), has_any_column_privilege('authenticated', 'public.event_updates', 'select'),
--            has_any_column_privilege('anon', 'public.org_handovers', 'select'), has_any_column_privilege('authenticated', 'public.org_handovers', 'select'),
--            has_table_privilege('service_role', 'public.event_updates', 'select'), has_table_privilege('service_role', 'public.event_updates', 'insert'),
--            has_table_privilege('service_role', 'public.event_updates', 'update'), has_table_privilege('service_role', 'public.event_updates', 'delete'),
--            has_table_privilege('service_role', 'public.org_handovers', 'select'), has_table_privilege('service_role', 'public.org_handovers', 'insert'),
--            has_table_privilege('service_role', 'public.org_handovers', 'update'), has_table_privilege('service_role', 'public.org_handovers', 'delete');
--   3. PRE-FLIGHT 2 [0 | as before | as before].
--   4. Every new body's md5 [the list in section 8]: the 'bodies' part of it.
--
-- ROLLBACK (one transaction; only after the code that uses it is rolled back).
-- READ THIS FIRST: it loses every update's words and every open offer, and
-- takes the Club log's lines about both with them (club_log refuses a young
-- DELETE, so its guard is switched off for that one statement).
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';
--   DROP FUNCTION IF EXISTS public.event_update_send(uuid, uuid, uuid, text);
--   DROP FUNCTION IF EXISTS public.event_update_remove(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.event_update_audience(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.org_handover_accept(uuid, uuid, uuid);
--   DROP TRIGGER IF EXISTS org_handovers_drop_on_role_change ON public.org_members;
--   DROP FUNCTION IF EXISTS public.org_handovers_drop_on_role_change();
--   DROP TABLE IF EXISTS public.org_handovers;
--   DROP FUNCTION IF EXISTS public.org_handovers_check_people();
--   DROP FUNCTION IF EXISTS public.org_handovers_drop_offer_notice();
--   DROP INDEX IF EXISTS public.org_members_one_owner;
--   ALTER TABLE public.orgs DROP COLUMN IF EXISTS owner_changed_at;
--   DELETE FROM public.notifications WHERE type IN ('event_update', 'club_handover_offer', 'club_handover_done', 'club_handover_declined');
--   ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
--   ALTER TABLE public.notifications DROP CONSTRAINT notifications_notice_kinds_shape;
--   -- then both CHECKs exactly as 20261211180000 section 4 adds them.
--   ALTER TABLE public.notifications DROP COLUMN IF EXISTS event_update_id;
--   DROP TABLE IF EXISTS public.event_updates;
--   ALTER TABLE public.club_log DISABLE TRIGGER club_log_no_change;
--   DELETE FROM public.club_log WHERE kind IN ('event_update_sent', 'event_update_removed', 'owner_changed');
--   ALTER TABLE public.club_log ENABLE TRIGGER club_log_no_change;
--   ALTER TABLE public.club_log DROP CONSTRAINT club_log_kind_check;
--   -- then club_log_kind_check with the 16 kinds of 20261207120000.
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261215100000';
--   NOTIFY pgrst, 'reload schema';
--   COMMIT;
--
-- REHEARSED on the local stack on Dec 14, 2026: a dry run ending in ROLLBACK;
-- then applied: "pre-flight ok (not applied yet)", "definitions and grants
-- ok", "post-check ok (67 behaviour steps)", COMMIT; applied again: "applied
-- before; running again", the same three. event-updates-handover-check.sql:
-- all 81 cases passed (13 broken copies of the functions each failed a case).
-- event-updates-handover-race.sh: all 21 passed, every table's row count the
-- same before and after. event-requests-check.sql (108) and
-- event-checkins-check.sql (132) still pass. Production: NOT read or touched.
-- AGAIN on Dec 14, after the Club log lines moved into event_update_send and
-- event_update_remove and org_handovers_drop_offer_notice was added: the
-- pre-flight refused the earlier local copy (event_update_send's old md5), so
-- the ROLLBACK above ran locally first; then applied: "post-check ok (71
-- behaviour steps)"; applied again: "applied before; running again", the
-- same. event-updates-handover-check.sql: all 94 cases passed (with the
-- trigger dropped, or the earlier send or remove, it fails). The race script:
-- all 21 passed.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 0. PRE-FLIGHT (catalog reads and counts only) ---------------------------------
do $$
declare
  got text;
  n   bigint;
  r   record;
  old_type constant text := 'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text, ''event_request''::text, ''event_request_approved''::text])))';
  old_shape constant text := 'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''event_request''::text, ''event_request_approved''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text, ''event_request''::text, ''event_request_approved''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL))))';
  old_log constant text := 'CHECK ((kind = ANY (ARRAY[''post_posted''::text, ''post_edited''::text, ''post_deleted''::text, ''event_posted''::text, ''event_changed''::text, ''event_cancelled''::text, ''checkin_started''::text, ''checkin_marked''::text, ''board_posted''::text, ''board_removed''::text, ''people_let_in''::text, ''officer_made''::text, ''title_changed''::text, ''member_removed''::text, ''follower_removed''::text, ''page_changed''::text])))';
begin
  for r in
    select * from (values
      ('public.events', array['id', 'org_id', 'creator_id', 'title', 'starts_at', 'ends_at', 'deleted_at']),
      ('public.rsvps', array['event_id', 'user_id', 'status']),
      ('public.orgs', array['id', 'owner_id', 'verified', 'hidden_at']),
      ('public.org_members', array['org_id', 'user_id', 'role']),
      ('public.users', array['id', 'school_verified', 'is_platform_admin']),
      ('public.account_restrictions', array['user_id', 'starts_at', 'ends_at', 'lifted_at']),
      ('public.notifications', array['user_id', 'actor_id', 'type', 'org_id', 'event_id', 'event_title', 'event_starts_at']),
      ('public.club_log', array['org_id', 'actor_id', 'kind', 'subject_id', 'target_user_id', 'detail'])
    ) as t (tbl, cols)
  loop
    if to_regclass(r.tbl) is null then
      raise exception 'updates-handover: % is missing', r.tbl;
    end if;
    if (select count(*) from pg_attribute a where a.attrelid = r.tbl::regclass and not a.attisdropped
          and a.attname = any (r.cols)) <> cardinality(r.cols) then
      raise exception 'updates-handover: a column this file reads is missing on %', r.tbl;
    end if;
  end loop;

  -- The bodies it reuses, as their files left them; its own, absent or as below.
  for r in
    select * from (values
      ('public.event_part_state(uuid,uuid)',             'b27fe01412efbed40bc4e9b07f07df04', false),
      ('public.event_audience_ok(uuid,uuid)',            'e99e18e6adfefbc6af4875d2fe1015a7', false),
      ('public.org_members_officer_school_email()',      '5062f72fdec374a7de95874dd55c3d63', false),
      ('public.event_update_audience(uuid,uuid)',        'e972378734787cfc2c807f893c409d33', true),
      ('public.event_update_send(uuid,uuid,uuid,text)',  'de3f6e9808b2e79762ac29a2daad1dcb', true),
      ('public.event_update_remove(uuid,uuid)',          '1b9fb8aac4fa9762a0e55b7a20ac354e', true),
      ('public.org_handovers_drop_on_role_change()',     '8008c3a4557f6a0edca33a35bcc61d41', true),
      ('public.org_handovers_check_people()',            'e8eef2f746adbaed48440e33f888984a', true),
      ('public.org_handovers_drop_offer_notice()',       '57465f0e4e8e780b9fff8e977bfdf08c', true),
      ('public.org_handover_accept(uuid,uuid,uuid)',     '5a943fb8cf6f2c0f980b2e500a18a377', true)
    ) as t (sig, want, may_be_absent)
  loop
    select md5(p.prosrc) into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if (got is null and not r.may_be_absent) or (got is not null and got <> r.want) then
      raise exception 'updates-handover: % reads md5 %; read it first', r.sig, coalesce(got, '(missing)');
    end if;
  end loop;

  -- The CHECKs: the text before this file, or a text that already holds its
  -- last kind (the POST-CHECK pins the new texts whole).
  for r in
    select * from (values
      ('public.notifications', 'notifications_type_check', old_type, '''club_handover_declined''::text])))'),
      ('public.notifications', 'notifications_notice_kinds_shape', old_shape, '(event_update_id IS NOT NULL))))'),
      ('public.club_log', 'club_log_kind_check', old_log, '''owner_changed''::text])))')
    ) as t (tbl, con, before, ending)
  loop
    select pg_get_constraintdef(c.oid) into got from pg_constraint c
     where c.conrelid = r.tbl::regclass and c.conname = r.con;
    if got is distinct from r.before and right(coalesce(got, ''), char_length(r.ending)) <> r.ending then
      raise exception 'updates-handover: % drifted: %', r.con, coalesce(got, '(missing)');
    end if;
  end loop;

  -- Ownership is written by the server only.
  if has_any_column_privilege('anon', 'public.orgs', 'INSERT, UPDATE')
     or has_any_column_privilege('authenticated', 'public.orgs', 'INSERT, UPDATE')
     or has_any_column_privilege('anon', 'public.org_members', 'INSERT, UPDATE')
     or has_any_column_privilege('authenticated', 'public.org_members', 'INSERT, UPDATE') then
    raise exception 'updates-handover: a browser role can write orgs or org_members; read that grant first';
  end if;

  -- One owner per club. Two owner rows: a person decides, not this file.
  select count(*) into n
    from (select 1 from public.org_members m where m.role = 'owner' group by m.org_id having count(*) > 1) d;
  if n > 0 then
    raise exception 'updates-handover: % club(s) have two owner rows; decide who owns each before this file runs', n;
  end if;
  select count(*) into n
    from public.orgs o
   where o.owner_id is distinct from
         (select m.user_id from public.org_members m where m.org_id = o.id and m.role = 'owner');
  raise notice 'updates-handover: pre-flight ok (%); % club(s) whose owner_id and owner row disagree (not touched here)',
    case when to_regclass('public.event_updates') is null then 'not applied yet' else 'applied before; running again' end, n;
end $$;

-- 1. THE UPDATES -------------------------------------------------------------------
create table if not exists public.event_updates (
  id         uuid primary key,
  event_id   uuid not null references public.events (id) on delete cascade,
  org_id     uuid not null references public.orgs (id) on delete cascade,
  sent_by    uuid references public.users (id) on delete set null,
  body       text not null,
  reached    integer not null,
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references public.users (id) on delete set null,
  constraint event_updates_body_check check (
    char_length(body) between 1 and 280 and body = btrim(body, E' \t\n\r')
  ),
  constraint event_updates_reached_check check (reached >= 0),
  constraint event_updates_removed_shape check (removed_by is null or removed_at is not null)
);
create index if not exists idx_event_updates_event on public.event_updates (event_id, created_at desc);
create index if not exists idx_event_updates_org on public.event_updates (org_id);
create index if not exists idx_event_updates_sent_by on public.event_updates (sent_by) where sent_by is not null;
create index if not exists idx_event_updates_removed_by on public.event_updates (removed_by) where removed_by is not null;

alter table public.event_updates enable row level security;
revoke all on public.event_updates from anon, authenticated, service_role;
grant select, delete on public.event_updates to service_role;

comment on table public.event_updates is
  'Event updates (20261215100000): one short one-way text from a club to everyone Going to its event, 3 per event ever (a removed one still counts). Server only: no policy, no browser grant. Written only by event_update_send and event_update_remove; the service role reads, and deletes when an event is cancelled or hidden. The id is made by the sender''s device, so a retry never sends twice.';
comment on column public.event_updates.sent_by is
  'The officer who sent it. Never leaves the server to a reader: officers see it only through the Club log. Null once that account is deleted.';
comment on column public.event_updates.reached is
  'How many people it was sent to, counted in the same transaction. Officers only.';
comment on column public.event_updates.removed_at is
  'When an officer or a platform admin took it down; null = shown. The words stay here, hidden, until the event or the club goes.';

-- 2. NOTICES: WHICH UPDATE, AND FOUR KINDS (20 -> 24, same order, + 4) -------------
alter table public.notifications
  add column if not exists event_update_id uuid references public.event_updates (id) on delete cascade;
create unique index if not exists notifications_event_update_once
  on public.notifications (user_id, event_update_id) where event_update_id is not null;
create index if not exists idx_notifications_event_update
  on public.notifications (event_update_id) where event_update_id is not null;

comment on column public.notifications.event_update_id is
  'Which event update an event_update notice carries (20261215100000). The words stay in event_updates, so one copy is taken down once; deleting the update deletes its notices, and each notice''s queued push with it.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_type_check'
       and pg_get_constraintdef(oid) like '%''club_handover_declined''::text%'
  ) then
    alter table public.notifications drop constraint notifications_type_check;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('follow', 'connection', 'like', 'comment', 'mention',
                      'org_invite', 'org_request_approved', 'event_cancelled',
                      'org_join_request', 'org_role_given', 'org_verified',
                      'org_verify_asked', 'event_changed', 'event_new', 'board_post',
                      'event_reminder_day', 'event_reminder_hour', 'repost',
                      'event_request', 'event_request_approved',
                      'event_update', 'club_handover_offer', 'club_handover_done',
                      'club_handover_declined'));
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_notice_kinds_shape'
       and pg_get_constraintdef(oid) like '%''club_handover_declined''::text%'
  ) then
    alter table public.notifications drop constraint notifications_notice_kinds_shape;
    alter table public.notifications
      add constraint notifications_notice_kinds_shape
      check (
        (type not in ('event_changed', 'event_new', 'event_reminder_day', 'event_reminder_hour',
                      'event_request', 'event_request_approved', 'event_update')
           or event_id is not null)
        and (type not in ('org_role_given', 'org_verified', 'org_verify_asked', 'event_new', 'board_post',
                          'event_request', 'event_request_approved', 'event_update',
                          'club_handover_offer', 'club_handover_done', 'club_handover_declined')
           or org_id is not null)
        and (type <> 'repost' or post_id is not null)
        and (type <> 'event_update' or event_update_id is not null)
      );
  end if;
end $$;

comment on constraint notifications_type_check on public.notifications is
  'The notification types. 20261209120000 and 20261211180000 made the first 20; 20261215100000 added event_update (to everyone Going: the club sent an update), club_handover_offer (to the officer asked), club_handover_done (to the old owner) and club_handover_declined (to the owner). Those four come from the club and never show their actor. Written by the service role (src/lib/notify/insert-notice.ts) and by queue_event_reminders and event_update_send.';
comment on constraint notifications_notice_kinds_shape on public.notifications is
  'An event kind (changed, new, the two reminders, the two request kinds, update) names its event; a club kind (those from a club, the three hand-over kinds) its club; a repost its post; an event update its update (20261209120000, 20261211180000, 20261215100000).';

-- 3. THE CLUB LOG: THREE KINDS (16 -> 19, same order, + 3) ---------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.club_log'::regclass
       and conname = 'club_log_kind_check'
       and pg_get_constraintdef(oid) like '%''owner_changed''::text%'
  ) then
    alter table public.club_log drop constraint club_log_kind_check;
    alter table public.club_log
      add constraint club_log_kind_check
      check (kind in ('post_posted', 'post_edited', 'post_deleted',
                      'event_posted', 'event_changed', 'event_cancelled',
                      'checkin_started', 'checkin_marked',
                      'board_posted', 'board_removed',
                      'people_let_in', 'officer_made', 'title_changed',
                      'member_removed', 'follower_removed',
                      'page_changed',
                      'event_update_sent', 'event_update_removed', 'owner_changed'));
  end if;
end $$;

comment on constraint club_log_kind_check on public.club_log is
  'The Club log''s kinds (src/lib/club-log/kinds.ts). 20261215100000 added event_update_sent (written by event_update_send) and event_update_removed (written by event_update_remove when an owner or officer takes one down; a platform admin''s goes in the moderation log instead), both with the event''s title in detail, never the update''s words, and owner_changed (written by org_handover_accept; actor = the old owner, target = the new one).';

-- 4. ONE OWNER PER CLUB ----------------------------------------------------------------
-- Checked row by row, so a swap must demote first, then promote.
create unique index if not exists org_members_one_owner
  on public.org_members (org_id) where role = 'owner';
comment on index public.org_members_one_owner is
  'A club has at most one owner row (20261215100000). orgs.owner_id says the same thing a second time; org_handover_accept moves both in one transaction.';

alter table public.orgs add column if not exists owner_changed_at timestamptz;
comment on column public.orgs.owner_changed_at is
  'When the club last changed owners (org_handover_accept, 20261215100000); null = never. Lets the admin clubs list say a checked club changed owners. Readable like the rest of the row; written by the server only.';

-- 5. THE OPEN OFFER ----------------------------------------------------------------------
-- The two member foreign keys end the offer when either person leaves, is
-- removed or deletes their account, however they go (an officer can leave
-- straight through the data API). org_id as the key: one offer per club.
create table if not exists public.org_handovers (
  org_id     uuid primary key references public.orgs (id) on delete cascade,
  id         uuid not null default gen_random_uuid(),
  from_user  uuid not null,
  to_user    uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  constraint org_handovers_id_key unique (id),
  constraint org_handovers_two_people check (from_user <> to_user),
  constraint org_handovers_from_member foreign key (org_id, from_user)
    references public.org_members (org_id, user_id) on delete cascade,
  constraint org_handovers_to_member foreign key (org_id, to_user)
    references public.org_members (org_id, user_id) on delete cascade
);

alter table public.org_handovers enable row level security;
revoke all on public.org_handovers from anon, authenticated, service_role;
grant select, insert, delete on public.org_handovers to service_role;

comment on table public.org_handovers is
  'The one open offer to hand a club to one of its officers (20261215100000). Server only: no policy, no browser grant; a route shows it to the owner and the officer asked, nobody else. Gone when it is accepted, called off or turned down, when either person leaves, is removed or changes role, and with the club. Past expires_at it can''t be accepted; the next offer replaces it.';
comment on column public.org_handovers.id is
  'The offer the officer actually saw. An accept names it, so a screen left open can''t accept a newer offer.';

-- Making the same officer a member and then an officer again must not bring an
-- old offer back to life. org_handover_accept deletes the offer before it
-- touches a role, so this finds nothing to delete during a hand-over.
create or replace function public.org_handovers_drop_on_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.org_handovers h
   where h.org_id = new.org_id
     and (h.from_user = new.user_id or h.to_user = new.user_id);
  return null;
end
$$;

comment on function public.org_handovers_drop_on_role_change() is
  'AFTER UPDATE OF role on org_members (20261215100000): an open hand-over offer ends when the owner or the officer asked changes role.';

drop trigger if exists org_handovers_drop_on_role_change on public.org_members;
create trigger org_handovers_drop_on_role_change
  after update of role on public.org_members
  for each row when (old.role is distinct from new.role)
  execute function public.org_handovers_drop_on_role_change();

-- The other half: an offer written while its club changes owners, is hidden,
-- or while the officer is made a member lands after the delete above ran, and
-- would then hold the club's only place. This waits for that change and reads
-- the club and both people again, so it is refused instead. AFTER, so the
-- keys and CHECKs of the table still answer first.
create or replace function public.org_handovers_check_people()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner  uuid;
  v_hidden timestamptz;
begin
  select o.owner_id, o.hidden_at into v_owner, v_hidden
    from public.orgs o
   where o.id = new.org_id
     for share;
  perform 1
    from public.org_members m
   where m.org_id = new.org_id and m.user_id in (new.from_user, new.to_user)
   order by m.user_id
     for share;
  if v_owner is distinct from new.from_user
     or not exists (select 1 from public.org_members m
                     where m.org_id = new.org_id and m.user_id = new.from_user and m.role = 'owner') then
    raise exception 'org_handovers: owner_only' using errcode = '23514';
  end if;
  if v_hidden is not null then
    raise exception 'org_handovers: club_hidden' using errcode = '23514';
  end if;
  if not exists (select 1 from public.org_members m
                  where m.org_id = new.org_id and m.user_id = new.to_user and m.role = 'admin') then
    raise exception 'org_handovers: not_officer' using errcode = '23514';
  end if;
  return null;
end
$$;

comment on function public.org_handovers_check_people() is
  'AFTER INSERT on org_handovers (20261215100000): only the club''s owner, by orgs.owner_id and by role, offers it, only to an officer, and only while the club is not hidden. Refuses with 23514 and "org_handovers: owner_only | club_hidden | not_officer", which the route reads.';

drop trigger if exists org_handovers_check_people on public.org_handovers;
create trigger org_handovers_check_people
  after insert on public.org_handovers
  for each row execute function public.org_handovers_check_people();

-- However an offer ends (accepted, called off, turned down, a role change,
-- leaving, the club hidden or deleted, an account deleted), its Otto row goes
-- with it, and that row's queued push (push_outbox cascades). One that only
-- runs out is not deleted, so the readers still filter by expires_at.
create or replace function public.org_handovers_drop_offer_notice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.notifications n
   where n.type = 'club_handover_offer'
     and n.user_id = old.to_user
     and n.org_id = old.org_id;
  return null;
end
$$;

comment on function public.org_handovers_drop_offer_notice() is
  'AFTER DELETE on org_handovers (20261215100000): the officer''s club_handover_offer notice for that club goes with the offer, and its queued push with the notice, however the offer ended.';

drop trigger if exists org_handovers_drop_offer_notice on public.org_handovers;
create trigger org_handovers_drop_offer_notice
  after delete on public.org_handovers
  for each row execute function public.org_handovers_drop_offer_notice();

-- 6. SENDING AN UPDATE ---------------------------------------------------------------------
-- Who an update reaches right now: Going (never Interested), not the sender,
-- not suspended or banned, and still let in by event_audience_ok (members
-- only, invited clubs, By request, removed or blocked, hidden event). People
-- outside the club count like everyone else. Over PostgREST a set is cut at
-- the API's row limit: ask for an exact count, don't count the rows.
create or replace function public.event_update_audience(p_event uuid, p_officer uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select r.user_id
      from public.rsvps r
     where r.event_id = p_event
       and r.status = 'going'
       and r.user_id is distinct from p_officer
       and not exists (select 1 from public.account_restrictions x
                        where x.user_id = r.user_id
                          and x.lifted_at is null
                          and x.starts_at <= now()
                          and (x.ends_at is null or x.ends_at > now()))
       and public.event_audience_ok(p_event, r.user_id);
end
$$;

comment on function public.event_update_audience(uuid, uuid) is
  'Who an event update from p_officer reaches now (20261215100000): Going, not p_officer, not restricted, and event_audience_ok. SERVICE ROLE ONLY (anon and authenticated get 42501). Used by event_update_send and, for the number on the composer, by the route.';

revoke all on function public.event_update_audience(uuid, uuid) from public;
grant execute on function public.event_update_audience(uuid, uuid) to anon, authenticated, service_role;

-- One transaction decides everything: the place (3 per event, under the event
-- row's lock), who it reaches, the saved number and the notices. The notices
-- carry events.creator_id as their actor because that column can't be null; a
-- club notice never shows its actor. "already" comes before every other
-- refusal so a retry of a send that worked reads as sent.
create or replace function public.event_update_send(p_officer uuid, p_event uuid, p_id uuid, p_body text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_limit   constant integer := 3;
  v_body    text := btrim(coalesce(p_body, ''), E' \t\n\r');
  e         record;
  u         record;
  v_used    integer;
  v_people  uuid[];
  v_reached integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_officer is null or p_event is null or p_id is null then
    return jsonb_build_object('word', 'not_found', 'reached', null, 'left', null);
  end if;
  if char_length(v_body) not between 1 and 280 then
    raise exception 'p_body must be 1 to 280 characters' using errcode = '22023';
  end if;

  select x.org_id, x.creator_id, x.title, x.starts_at, x.ends_at, x.deleted_at into e
    from public.events x
   where x.id = p_event
     for no key update;
  if not found then
    return jsonb_build_object('word', 'not_found', 'reached', null, 'left', null);
  end if;
  select count(*)::integer into v_used from public.event_updates x where x.event_id = p_event;

  select x.event_id, x.sent_by, x.reached into u from public.event_updates x where x.id = p_id;
  if found then
    if u.event_id = p_event and u.sent_by = p_officer then
      return jsonb_build_object('word', 'already', 'reached', u.reached, 'left', greatest(c_limit - v_used, 0));
    end if;
    return jsonb_build_object('word', 'not_found', 'reached', null, 'left', null);
  end if;

  if e.deleted_at is not null then
    return jsonb_build_object('word', 'not_found', 'reached', null, 'left', null);
  end if;
  if e.org_id is null
     or not exists (select 1 from public.org_members m
                      join public.users p on p.id = m.user_id
                     where m.org_id = e.org_id and m.user_id = p_officer
                       and m.role in ('owner', 'admin')
                       and p.school_verified) then
    return jsonb_build_object('word', 'forbidden', 'reached', null, 'left', null);
  end if;
  if exists (select 1 from public.account_restrictions x
              where x.user_id = p_officer
                and x.lifted_at is null
                and x.starts_at <= now()
                and (x.ends_at is null or x.ends_at > now())) then
    return jsonb_build_object('word', 'restricted', 'reached', null, 'left', null);
  end if;
  if not exists (select 1 from public.orgs o
                  where o.id = e.org_id and o.verified and o.hidden_at is null) then
    return jsonb_build_object('word', 'unverified', 'reached', null, 'left', null);
  end if;
  if e.ends_at <= now() then
    return jsonb_build_object('word', 'ended', 'reached', null, 'left', greatest(c_limit - v_used, 0));
  end if;
  if v_used >= c_limit then
    return jsonb_build_object('word', 'limit', 'reached', null, 'left', 0);
  end if;

  select array_agg(a.user_id) into v_people
    from public.event_update_audience(p_event, p_officer) as a (user_id);
  v_reached := coalesce(cardinality(v_people), 0);
  if v_reached = 0 then
    return jsonb_build_object('word', 'nobody', 'reached', 0, 'left', c_limit - v_used);
  end if;

  insert into public.event_updates (id, event_id, org_id, sent_by, body, reached)
  values (p_id, p_event, e.org_id, p_officer, v_body, v_reached)
  on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('word', 'not_found', 'reached', null, 'left', null);
  end if;
  insert into public.notifications
    (user_id, actor_id, type, org_id, event_id, event_title, event_starts_at, event_update_id)
  select p.id, e.creator_id, 'event_update', e.org_id, p_event, e.title, e.starts_at, p_id
    from unnest(v_people) as p (id);
  insert into public.club_log (org_id, actor_id, kind, subject_id, detail)
  values (e.org_id, p_officer, 'event_update_sent', p_event,
          jsonb_strip_nulls(jsonb_build_object('title', nullif(left(btrim(regexp_replace(coalesce(e.title, ''),
            '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'), ' '), 140), ''))));

  return jsonb_build_object('word', 'sent', 'reached', v_reached, 'left', c_limit - v_used - 1);
end
$$;

comment on function public.event_update_send(uuid, uuid, uuid, text) is
  'Send an event update (20261215100000). SERVICE ROLE ONLY (anon and authenticated get 42501). Answers {word, reached, left}; word is sent | already (the same id, event and officer: nothing is sent again) | not_found | forbidden | restricted | unverified (the club is not checked, or is hidden) | ended | limit | nobody. 22023 for a body that is not 1 to 280 characters once trimmed. Locks the event row, so 3 per event holds when two officers send at once. On sent, and only then, writes the Club log line event_update_sent (actor = the sender, the event''s title, never the words) in the same transaction.';

revoke all on function public.event_update_send(uuid, uuid, uuid, text) from public;
grant execute on function public.event_update_send(uuid, uuid, uuid, text) to anon, authenticated, service_role;

-- Taking one down: from the event (removed_at), from Otto (its notices) and
-- from the push queue (push_outbox goes with its notice). The place it used
-- is not given back. An owner's or officer's takedown is told in the Club log
-- here; a moderator's is not (the route writes the moderation log).
create or replace function public.event_update_remove(p_user uuid, p_update uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  u         record;
  v_officer boolean;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select x.org_id, x.event_id, x.removed_at into u
    from public.event_updates x
   where x.id = p_update
     for update;
  if not found then
    return 'not_found';
  end if;
  v_officer := exists (select 1 from public.org_members m
                        where m.org_id = u.org_id and m.user_id = p_user and m.role in ('owner', 'admin'));
  if exists (select 1 from public.account_restrictions x
              where x.user_id = p_user
                and x.lifted_at is null
                and x.starts_at <= now()
                and (x.ends_at is null or x.ends_at > now()))
     or not (v_officer
             or exists (select 1 from public.users p where p.id = p_user and p.is_platform_admin)) then
    return 'forbidden';
  end if;
  if u.removed_at is not null then
    return 'already';
  end if;
  update public.event_updates x
     set removed_at = now(), removed_by = p_user
   where x.id = p_update;
  delete from public.notifications n where n.event_update_id = p_update;
  if v_officer then
    insert into public.club_log (org_id, actor_id, kind, subject_id, detail)
    select u.org_id, p_user, 'event_update_removed', u.event_id,
           jsonb_strip_nulls(jsonb_build_object('title', nullif(left(btrim(regexp_replace(coalesce(x.title, ''),
             '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g'), ' '), 140), '')))
      from public.events x
     where x.id = u.event_id;
  end if;
  return 'removed';
end
$$;

comment on function public.event_update_remove(uuid, uuid) is
  'Take an event update down (20261215100000). SERVICE ROLE ONLY (anon and authenticated get 42501). A current owner or officer of its club, or a platform admin, and never someone suspended or banned. removed | already | not_found | forbidden. Deletes its notices; each queued push goes with its notice. It still counts toward the 3. On removed by an owner or officer, writes the Club log line event_update_removed (the event''s title, never the words) in the same transaction; a platform admin who isn''t one gets no Club log line (the route writes the moderation log).';

revoke all on function public.event_update_remove(uuid, uuid) from public;
grant execute on function public.event_update_remove(uuid, uuid) to anon, authenticated, service_role;

-- 7. TAKING THE CLUB OVER ------------------------------------------------------------------
-- Everyone else sees one owner before this commits and one after. The locks
-- come first and everything is read again under them. Any error undoes all of
-- it, the school email trigger's own refusal included.
create or replace function public.org_handover_accept(p_user uuid, p_org uuid, p_offer uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_owner   uuid;
  v_hidden  timestamptz;
  v_from    uuid;
  v_expires timestamptz;
  v_hit     integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select o.owner_id, o.hidden_at into v_owner, v_hidden
    from public.orgs o
   where o.id = p_org
     for no key update;
  if not found or p_user is null then
    return 'not_found';
  end if;
  if v_owner = p_user then
    return 'already';
  end if;
  if v_hidden is not null then
    return 'hidden';
  end if;

  perform 1
    from public.org_members m
   where m.org_id = p_org and m.user_id in (v_owner, p_user)
   order by m.user_id
     for no key update;
  select h.from_user, h.expires_at into v_from, v_expires
    from public.org_handovers h
   where h.org_id = p_org and h.id = p_offer and h.to_user = p_user
     for update;
  if not found then
    return 'gone';
  end if;
  if v_from is distinct from v_owner
     or not exists (select 1 from public.org_members m
                     where m.org_id = p_org and m.user_id = v_owner and m.role = 'owner')
     or not exists (select 1 from public.org_members m
                     where m.org_id = p_org and m.user_id = p_user and m.role = 'admin') then
    return 'gone';
  end if;
  if v_expires <= now() then
    return 'expired';
  end if;
  if exists (select 1 from public.account_restrictions x
              where x.user_id in (v_owner, p_user)
                and x.lifted_at is null
                and x.starts_at <= now()
                and (x.ends_at is null or x.ends_at > now())) then
    return 'restricted';
  end if;
  if not exists (select 1 from public.users p where p.id = p_user and p.school_verified) then
    return 'needs_school_email';
  end if;

  delete from public.org_handovers h where h.org_id = p_org;
  update public.org_members m set role = 'admin'
   where m.org_id = p_org and m.user_id = v_owner and m.role = 'owner';
  get diagnostics v_hit = row_count;
  if v_hit <> 1 then
    raise exception 'org_handover_accept: the owner row moved' using errcode = '40001';
  end if;
  update public.org_members m set role = 'owner'
   where m.org_id = p_org and m.user_id = p_user and m.role = 'admin';
  get diagnostics v_hit = row_count;
  if v_hit <> 1 then
    raise exception 'org_handover_accept: the officer row moved' using errcode = '40001';
  end if;
  update public.orgs o set owner_id = p_user, owner_changed_at = now() where o.id = p_org;
  insert into public.club_log (org_id, actor_id, kind, target_user_id)
  values (p_org, v_owner, 'owner_changed', p_user);
  return 'accepted';
end
$$;

comment on function public.org_handover_accept(uuid, uuid, uuid) is
  'The officer asked says yes (20261215100000). SERVICE ROLE ONLY (anon and authenticated get 42501). In one transaction: the offer goes, the old owner becomes an officer, p_user becomes the owner, orgs.owner_id and owner_changed_at move, and the Club log gets owner_changed. accepted | already (p_user owns the club now) | not_found | hidden | gone (no such offer, or either person is no longer what they were) | expired | restricted (either person) | needs_school_email. Deleting the offer takes the officer''s offer notice with it (org_handovers_drop_offer_notice); the done notice is the route''s.';

revoke all on function public.org_handover_accept(uuid, uuid, uuid) from public;
grant execute on function public.org_handover_accept(uuid, uuid, uuid) to anon, authenticated, service_role;

-- 8. POST-CHECK inside the transaction: any miss aborts the whole file ---------------
do $$
declare
  got text;
  bad text := '';
  r   record;
begin
  for r in
    select * from (values
      ('public.event_updates', 'id uuid not null|event_id uuid not null|org_id uuid not null|sent_by uuid|body text not null|reached integer not null|created_at timestamp with time zone not null default now()|removed_at timestamp with time zone|removed_by uuid'),
      ('public.org_handovers', 'org_id uuid not null|id uuid not null default gen_random_uuid()|from_user uuid not null|to_user uuid not null|created_at timestamp with time zone not null default now()|expires_at timestamp with time zone not null default (now() + ''7 days''::interval)')
    ) as t (tbl, want)
  loop
    select string_agg(format('%s %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                             case when a.attnotnull then ' not null' else '' end,
                             coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '')), '|' order by a.attnum)
      into got
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = r.tbl::regclass and a.attnum > 0 and not a.attisdropped;
    if got is distinct from r.want then
      bad := bad || format(' %s reads "%s";', r.tbl, got);
    end if;
  end loop;

  for r in
    select * from (values
      ('public.event_updates', 'event_updates_body_check', 'CHECK ((((char_length(body) >= 1) AND (char_length(body) <= 280)) AND (body = btrim(body, '' ' || E'\t\n\r' || '''::text))))'),
      ('public.event_updates', 'event_updates_reached_check', 'CHECK ((reached >= 0))'),
      ('public.event_updates', 'event_updates_removed_shape', 'CHECK (((removed_by IS NULL) OR (removed_at IS NOT NULL)))'),
      ('public.event_updates', 'event_updates_event_id_fkey', 'FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE'),
      ('public.event_updates', 'event_updates_org_id_fkey', 'FOREIGN KEY (org_id) REFERENCES orgs(id) ON DELETE CASCADE'),
      ('public.event_updates', 'event_updates_sent_by_fkey', 'FOREIGN KEY (sent_by) REFERENCES users(id) ON DELETE SET NULL'),
      ('public.event_updates', 'event_updates_removed_by_fkey', 'FOREIGN KEY (removed_by) REFERENCES users(id) ON DELETE SET NULL'),
      ('public.org_handovers', 'org_handovers_pkey', 'PRIMARY KEY (org_id)'),
      ('public.org_handovers', 'org_handovers_id_key', 'UNIQUE (id)'),
      ('public.org_handovers', 'org_handovers_two_people', 'CHECK ((from_user <> to_user))'),
      ('public.org_handovers', 'org_handovers_org_id_fkey', 'FOREIGN KEY (org_id) REFERENCES orgs(id) ON DELETE CASCADE'),
      ('public.org_handovers', 'org_handovers_from_member', 'FOREIGN KEY (org_id, from_user) REFERENCES org_members(org_id, user_id) ON DELETE CASCADE'),
      ('public.org_handovers', 'org_handovers_to_member', 'FOREIGN KEY (org_id, to_user) REFERENCES org_members(org_id, user_id) ON DELETE CASCADE'),
      ('public.notifications', 'notifications_event_update_id_fkey', 'FOREIGN KEY (event_update_id) REFERENCES event_updates(id) ON DELETE CASCADE'),
      ('public.notifications', 'notifications_type_check', 'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text, ''event_request''::text, ''event_request_approved''::text, ''event_update''::text, ''club_handover_offer''::text, ''club_handover_done''::text, ''club_handover_declined''::text])))'),
      ('public.notifications', 'notifications_notice_kinds_shape', 'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''event_request''::text, ''event_request_approved''::text, ''event_update''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text, ''event_request''::text, ''event_request_approved''::text, ''event_update''::text, ''club_handover_offer''::text, ''club_handover_done''::text, ''club_handover_declined''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL)) AND ((type <> ''event_update''::text) OR (event_update_id IS NOT NULL))))'),
      ('public.club_log', 'club_log_kind_check', 'CHECK ((kind = ANY (ARRAY[''post_posted''::text, ''post_edited''::text, ''post_deleted''::text, ''event_posted''::text, ''event_changed''::text, ''event_cancelled''::text, ''checkin_started''::text, ''checkin_marked''::text, ''board_posted''::text, ''board_removed''::text, ''people_let_in''::text, ''officer_made''::text, ''title_changed''::text, ''member_removed''::text, ''follower_removed''::text, ''page_changed''::text, ''event_update_sent''::text, ''event_update_removed''::text, ''owner_changed''::text])))')
    ) as t (tbl, con, want)
  loop
    select replace(pg_get_constraintdef(c.oid), 'public.', '') || case when c.convalidated then '' else ' (not validated)' end
      into got from pg_constraint c
     where c.conrelid = r.tbl::regclass and c.conname = r.con;
    if got is distinct from r.want then
      bad := bad || format(' %s reads "%s";', r.con, coalesce(got, '(missing)'));
    end if;
  end loop;

  for r in
    select * from (values
      ('public.org_members_one_owner', 'CREATE UNIQUE INDEX org_members_one_owner ON public.org_members USING btree (org_id) WHERE (role = ''owner''::text)'),
      ('public.notifications_event_update_once', 'CREATE UNIQUE INDEX notifications_event_update_once ON public.notifications USING btree (user_id, event_update_id) WHERE (event_update_id IS NOT NULL)'),
      ('public.idx_notifications_event_update', 'CREATE INDEX idx_notifications_event_update ON public.notifications USING btree (event_update_id) WHERE (event_update_id IS NOT NULL)'),
      ('public.idx_event_updates_event', 'CREATE INDEX idx_event_updates_event ON public.event_updates USING btree (event_id, created_at DESC)')
    ) as t (idx, want)
  loop
    select pg_get_indexdef(i.indexrelid) || case when i.indisvalid then '' else ' (not valid)' end
      into got from pg_index i where i.indexrelid = to_regclass(r.idx);
    if got is distinct from r.want then
      bad := bad || format(' %s reads "%s";', r.idx, coalesce(got, '(missing)'));
    end if;
  end loop;

  -- bodies: md5, SECURITY DEFINER, volatility, search_path ''; the callable
  -- ones revoke-public + the three API roles.
  for r in
    select * from (values
      ('public.event_update_audience(uuid,uuid)',        'e972378734787cfc2c807f893c409d33', 's', true),
      ('public.event_update_send(uuid,uuid,uuid,text)',  'de3f6e9808b2e79762ac29a2daad1dcb', 'v', true),
      ('public.event_update_remove(uuid,uuid)',          '1b9fb8aac4fa9762a0e55b7a20ac354e', 'v', true),
      ('public.org_handovers_drop_on_role_change()',     '8008c3a4557f6a0edca33a35bcc61d41', 'v', false),
      ('public.org_handovers_check_people()',            'e8eef2f746adbaed48440e33f888984a', 'v', false),
      ('public.org_handovers_drop_offer_notice()',       '57465f0e4e8e780b9fff8e977bfdf08c', 'v', false),
      ('public.org_handover_accept(uuid,uuid,uuid)',     '5a943fb8cf6f2c0f980b2e500a18a377', 'v', true)
    ) as t (sig, want_md5, want_vol, grants)
  loop
    select format('%s|%s|%s|%s', md5(p.prosrc), p.prosecdef, p.provolatile, array_to_string(p.proconfig, ','))
      into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if got is distinct from format('%s|t|%s|search_path=""', r.want_md5, r.want_vol) then
      bad := bad || format(' %s reads "%s";', r.sig, coalesce(got, '(missing)'));
    end if;
    if r.grants and (
         exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                  where p.oid = to_regprocedure(r.sig) and a.grantee = 0)
         or not has_function_privilege('anon', r.sig, 'EXECUTE')
         or not has_function_privilege('authenticated', r.sig, 'EXECUTE')
         or not has_function_privilege('service_role', r.sig, 'EXECUTE')) then
      bad := bad || format(' %s grants are not revoke-public + anon, authenticated, service_role;', r.sig);
    end if;
  end loop;

  select pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text into got
    from pg_trigger t
   where t.tgrelid = 'public.org_members'::regclass and t.tgname = 'org_handovers_drop_on_role_change';
  if got is distinct from 'CREATE TRIGGER org_handovers_drop_on_role_change AFTER UPDATE OF role ON public.org_members FOR EACH ROW WHEN ((old.role IS DISTINCT FROM new.role)) EXECUTE FUNCTION public.org_handovers_drop_on_role_change() enabled=O'
     and got is distinct from 'CREATE TRIGGER org_handovers_drop_on_role_change AFTER UPDATE OF role ON public.org_members FOR EACH ROW WHEN ((old.role IS DISTINCT FROM new.role)) EXECUTE FUNCTION org_handovers_drop_on_role_change() enabled=O' then
    bad := bad || format(' the trigger reads "%s";', coalesce(got, '(missing)'));
  end if;
  select pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text into got
    from pg_trigger t
   where t.tgrelid = 'public.org_handovers'::regclass and t.tgname = 'org_handovers_check_people';
  if got is distinct from 'CREATE TRIGGER org_handovers_check_people AFTER INSERT ON public.org_handovers FOR EACH ROW EXECUTE FUNCTION public.org_handovers_check_people() enabled=O'
     and got is distinct from 'CREATE TRIGGER org_handovers_check_people AFTER INSERT ON public.org_handovers FOR EACH ROW EXECUTE FUNCTION org_handovers_check_people() enabled=O' then
    bad := bad || format(' the offer trigger reads "%s";', coalesce(got, '(missing)'));
  end if;
  select pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text into got
    from pg_trigger t
   where t.tgrelid = 'public.org_handovers'::regclass and t.tgname = 'org_handovers_drop_offer_notice';
  if got is distinct from 'CREATE TRIGGER org_handovers_drop_offer_notice AFTER DELETE ON public.org_handovers FOR EACH ROW EXECUTE FUNCTION public.org_handovers_drop_offer_notice() enabled=O'
     and got is distinct from 'CREATE TRIGGER org_handovers_drop_offer_notice AFTER DELETE ON public.org_handovers FOR EACH ROW EXECUTE FUNCTION org_handovers_drop_offer_notice() enabled=O' then
    bad := bad || format(' the notice trigger reads "%s";', coalesce(got, '(missing)'));
  end if;

  -- Grants are the boundary: RLS on, no policy, not in realtime, nothing for a
  -- browser role, and the service role exactly as written.
  for r in
    select * from (values
      ('public.event_updates', 'DELETE,SELECT'),
      ('public.org_handovers', 'DELETE,INSERT,SELECT')
    ) as t (tbl, want)
  loop
    if not (select c.relrowsecurity from pg_class c where c.oid = r.tbl::regclass)
       or exists (select 1 from pg_policy p where p.polrelid = r.tbl::regclass)
       or exists (select 1 from pg_publication_tables p where format('%s.%s', p.schemaname, p.tablename) = r.tbl) then
      bad := bad || format(' %s: row level security off, a policy, or in a publication;', r.tbl);
    end if;
    if exists (select 1 from pg_class c, aclexplode(c.relacl) a
                where c.oid = r.tbl::regclass and a.grantee in (0, 'anon'::regrole, 'authenticated'::regrole))
       or exists (select 1 from pg_attribute a where a.attrelid = r.tbl::regclass and a.attacl is not null) then
      bad := bad || format(' a browser role holds a grant on %s;', r.tbl);
    end if;
    select string_agg(a.privilege_type, ',' order by a.privilege_type) into got
      from pg_class c, aclexplode(c.relacl) a
     where c.oid = r.tbl::regclass and a.grantee = 'service_role'::regrole;
    if got is distinct from r.want then
      bad := bad || format(' service_role holds %s on %s;', coalesce(got, '(nothing)'), r.tbl);
    end if;
  end loop;
  if has_any_column_privilege('authenticated', 'public.orgs', 'UPDATE')
     or has_column_privilege('authenticated', 'public.notifications', 'event_update_id', 'UPDATE') then
    bad := bad || ' a browser role can write owner_changed_at or event_update_id;';
  end if;

  if bad <> '' then
    raise exception 'updates-handover post-check failed:%', bad;
  end if;
  raise notice 'updates-handover: definitions and grants ok';
end $$;

-- 8b. BY BEHAVIOUR. Every step runs in its own subtransaction; all of them sit
-- in one block that the private SQLSTATE P0C31 rolls back: the throwaway club
-- and event, its notices and queued pushes, the four accounts'
-- school_verified and the suspension. [what, role, sql, answer]: the answer is
-- the statement's one value as text, 'ok' for a statement with none, or the
-- SQLSTATE that refused it. One word is wrong: the whole file is undone.
do $$
declare
  o     uuid := gen_random_uuid();
  ev    uuid := gen_random_uuid();
  u     uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  h     uuid[] := array[gen_random_uuid(), gen_random_uuid()];
  ids   uuid[];
  a     uuid;
  b     uuid;
  c     uuid;
  d     uuid;
  r0    text := current_setting('role', true);
  steps text[];
  step  text[];
  got   text;
  bad   text := '';
  ran   integer := 0;
  send  constant text := 'select concat_ws(''/'', j ->> ''word'', coalesce(j ->> ''reached'', ''-''), coalesce(j ->> ''left'', ''-'')) from public.event_update_send(%L, %L, %L, %L) j';
  offer constant text := 'insert into public.org_handovers (org_id, id, from_user, to_user) values (%L, %L, %L, %L)';
  yes   constant text := 'select public.org_handover_accept(%L, %L, %L)';
  rl    constant text := 'update public.org_members set role = %L where org_id = %L and user_id = %L';
  rsvp  constant text := 'insert into public.rsvps (event_id, user_id, status) values (%L, %L, %L)';
  ntc   constant text := 'insert into public.notifications (user_id, actor_id, type, org_id, event_id, event_update_id) values (%L, %L, %L, %L, %L, %L)';
begin
  select array_agg(z.id order by z.created_at, z.id) into ids
    from (select p.id, p.created_at from public.users p
           where exists (select 1 from auth.users x where x.id = p.id)
             and not p.is_platform_admin
             and not exists (select 1 from public.blocks x where p.id in (x.blocker_id, x.blocked_id))
             and not exists (select 1 from public.account_restrictions x where x.user_id = p.id)
           order by p.created_at, p.id limit 4) z;
  if coalesce(cardinality(ids), 0) < 4 then
    raise notice 'updates-handover: fewer than four plain accounts; behaviour probe skipped';
    return;
  end if;
  a := ids[1]; b := ids[2]; c := ids[3]; d := ids[4];

  steps := array[
    array['setup: confirmed accounts', '', format('update public.users set school_verified = true where id = any (%L)', ids), 'ok'],
    array['setup: a club', '', format('insert into public.orgs (id, handle, name, owner_id, verified) values (%L, %L, ''Updates probe'', %L, true)', o, 'probe' || left(replace(o::text, '-', ''), 12), a), 'ok'],
    array['setup: an owner, two officers', '', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner''), (%L, %L, ''admin''), (%L, %L, ''admin'')', o, a, o, b, o, d), 'ok'],
    array['setup: an event', '', format('insert into public.events (id, org_id, creator_id, title, starts_at, ends_at) values (%L, %L, %L, ''Updates probe'', now() + interval ''2 hours'', now() + interval ''4 hours'')', ev, o, a), 'ok'],
    array['a second owner row', 'service_role', format(rl, 'owner', o, d), '23505'],
    array['nobody is Going but the sender', 'service_role', format(rsvp, ev, a, 'going') || ' returning ''in''', 'in'],
    array['so nobody to send to', 'service_role', format(send, a, ev, u[1], 'Probe'), 'nobody/0/3'],
    array['an officer is Going', 'service_role', format(rsvp, ev, b, 'going'), 'ok'],
    array['someone outside the club is Going', 'service_role', format(rsvp, ev, c, 'going'), 'ok'],
    array['an officer is Interested', 'service_role', format(rsvp, ev, d, 'maybe'), 'ok'],
    array['someone outside the club can''t send', 'service_role', format(send, c, ev, u[1], 'Probe'), 'forbidden/-/-'],
    array['a blank one', 'service_role', format(send, a, ev, u[1], E' \n '), '22023'],
    array['281 characters', 'service_role', format(send, a, ev, u[1], repeat('a', 281)), '22023'],
    array['the first', 'service_role', format(send, a, ev, u[1], E' Probe\nline two \n'), 'sent/2/2'],
    array['the same id again', 'service_role', format(send, a, ev, u[1], 'Probe'), 'already/2/2'],
    array['one Club log line, by the sender, the event''s title', '', format('select count(*) || ''/'' || bool_and(actor_id = %L and subject_id = %L and detail = ''{"title": "Updates probe"}'') from public.club_log where org_id = %L and kind = ''event_update_sent''', a, ev, o), '1/true'],
    array['the same id, another officer', 'service_role', format(send, d, ev, u[1], 'Probe'), 'not_found/-/-'],
    array['kept trimmed, line break kept', '', format('select body = E''Probe\nline two'' from public.event_updates where id = %L', u[1]), 'true'],
    array['two notices, with the event and the club', '', format('select count(*) || ''/'' || bool_and(n.user_id in (%L, %L) and n.actor_id = %L and n.org_id = %L and n.event_id = %L and n.event_title = ''Updates probe'' and n.event_starts_at is not null) from public.notifications n where n.event_update_id = %L and n.type = ''event_update''', b, c, a, o, ev, u[1]), '2/true'],
    array['the second, Interested left out', 'service_role', format(send, b, ev, u[2], 'Probe'), 'sent/2/1'],
    array['setup: the owner is suspended', '', format('insert into public.account_restrictions (identity_key, key_kind, user_id, kind, ends_at, reason_code) values (%L, ''personal'', %L, ''suspension'', now() + interval ''1 day'', ''other'')', 'probe:' || o, a), 'ok'],
    array['a suspended sender', 'service_role', format(send, a, ev, u[3], 'Probe'), 'restricted/-/-'],
    array['a suspended person is left out', 'service_role', format(send, b, ev, u[3], 'Probe'), 'sent/1/0'],
    array['the fourth', 'service_role', format(send, b, ev, u[4], 'Probe'), 'limit/-/0'],
    array['taken down by someone outside', 'service_role', format('select public.event_update_remove(%L, %L)', c, u[1]), 'forbidden'],
    array['taken down by an officer', 'service_role', format('select public.event_update_remove(%L, %L)', b, u[1]), 'removed'],
    array['and again', 'service_role', format('select public.event_update_remove(%L, %L)', d, u[1]), 'already'],
    array['the Club log: three sent, one removed by that officer', '', format('select count(*) filter (where kind = ''event_update_sent'') || ''/'' || count(*) filter (where kind = ''event_update_removed'') || ''/'' || bool_and(kind <> ''event_update_removed'' or (actor_id = %L and subject_id = %L and detail = ''{"title": "Updates probe"}'')) from public.club_log where org_id = %L', b, ev, o), '3/1/true'],
    array['its notices went, the others stayed', '', format('select count(*) filter (where event_update_id = %L) || ''/'' || count(*) from public.notifications where event_id = %L', u[1], ev), '0/3'],
    array['it still counts', 'service_role', format(send, b, ev, u[4], 'Probe'), 'limit/-/0'],
    array['an update notice with no update', 'service_role', format(ntc, c, a, 'event_update', o, ev, null), '23514'],
    array['an offer notice with no club', 'service_role', format(ntc, b, a, 'club_handover_offer', null, null, null), '23514'],
    array['the three hand-over notices', 'service_role', format('insert into public.notifications (user_id, actor_id, type, org_id) select %L, %L, k, %L from unnest(array[''club_handover_offer'', ''club_handover_done'', ''club_handover_declined'']) k', b, a, o), 'ok'],
    array['a browser: send', 'authenticated', format(send, a, ev, u[4], 'Probe'), '42501'],
    array['a browser: audience', 'authenticated', format('select count(*) from public.event_update_audience(%L, %L)', ev, a), '42501'],
    array['a browser: remove', 'authenticated', format('select public.event_update_remove(%L, %L)', a, u[2]), '42501'],
    array['a browser: accept', 'authenticated', format(yes, b, o, h[1]), '42501'],
    array['a browser: the two tables', 'authenticated', 'select (select count(*) from public.event_updates) + (select count(*) from public.org_handovers)', '42501'],
    array['an offer to someone outside the club', 'service_role', format(offer, o, h[1], a, c), '23503'],
    array['an offer to oneself', 'service_role', format(offer, o, h[1], a, a), '23514'],
    array['an offer by an officer', 'service_role', format(offer, o, h[1], b, d), '23514'],
    array['an offer', 'service_role', format(offer, o, h[1], a, b), 'ok'],
    array['a second one', 'service_role', format(offer, o, h[2], a, d), '23505'],
    array['the officer is made a member', 'service_role', format(rl, 'member', o, b), 'ok'],
    array['the offer notice went with the offer, the other two stayed', '', format('select string_agg(type, '','' order by type) from public.notifications where user_id = %L and org_id = %L and type like ''club_handover%%''', b, o), 'club_handover_declined,club_handover_done'],
    array['an offer to a plain member', 'service_role', format(offer, o, h[2], a, b), '23514'],
    array['and an officer again', 'service_role', format(rl, 'admin', o, b), 'ok'],
    array['the old offer is dead', 'service_role', format(yes, b, o, h[1]), 'gone'],
    array['a new offer', 'service_role', format(offer, o, h[2], a, b), 'ok'],
    array['and its notice', 'service_role', format(ntc, b, a, 'club_handover_offer', o, null, null), 'ok'],
    array['accepted with the old id', 'service_role', format(yes, b, o, h[1]), 'gone'],
    array['accepted by another officer', 'service_role', format(yes, d, o, h[2]), 'gone'],
    array['while the owner is suspended', 'service_role', format(yes, b, o, h[2]), 'restricted'],
    array['setup: the suspension is lifted', '', format('update public.account_restrictions set lifted_at = now() where identity_key = %L', 'probe:' || o), 'ok'],
    array['setup: the officer is no longer confirmed', '', format('update public.users set school_verified = false where id = %L', b), 'ok'],
    array['an unconfirmed officer', 'service_role', format(yes, b, o, h[2]), 'needs_school_email'],
    array['setup: confirmed again, the club hidden', '', format('with x as (update public.users set school_verified = true where id = %L) update public.orgs set hidden_at = now() where id = %L', b, o), 'ok'],
    array['a hidden club', 'service_role', format(yes, b, o, h[2]), 'hidden'],
    array['a hidden club can''t send', 'service_role', format(send, b, ev, u[4], 'Probe'), 'unverified/-/-'],
    array['setup: shown again, the offer ran out', '', format('with x as (update public.orgs set hidden_at = null where id = %L) update public.org_handovers set expires_at = now() - interval ''1 second'' where org_id = %L', o, o), 'ok'],
    array['after 7 days', 'service_role', format(yes, b, o, h[2]), 'expired'],
    array['setup: in time', '', format('update public.org_handovers set expires_at = now() + interval ''1 day'' where org_id = %L', o), 'ok'],
    array['a club that is not there', 'service_role', format(yes, b, h[1], h[2]), 'not_found'],
    array['accepted', 'service_role', format(yes, b, o, h[2]), 'accepted'],
    array['accepted twice', 'service_role', format(yes, b, o, h[2]), 'already'],
    array['the offer notice went with the accept', '', format('select count(*) from public.notifications where user_id = %L and org_id = %L and type = ''club_handover_offer''', b, o), '0'],
    array['one owner, and both facts agree', '', format('select count(*) filter (where m.role = ''owner'') || ''/'' || bool_and((m.role = ''owner'') = (m.user_id = g.owner_id)) || ''/'' || bool_or(m.user_id = %L and m.role = ''admin'') || ''/'' || bool_and(g.owner_id = %L and g.owner_changed_at is not null) from public.org_members m join public.orgs g on g.id = m.org_id where g.id = %L', a, b, o), '1/true/true/true'],
    array['the offer is gone, the log says who', '', format('select (select count(*) from public.org_handovers where org_id = %L) || ''/'' || count(*) from public.club_log where org_id = %L and kind = ''owner_changed'' and actor_id = %L and target_user_id = %L', o, o, a, b), '0/1'],
    array['the event is cancelled: updates and notices go', 'service_role', format('delete from public.events where id = %L', ev), 'ok'],
    array['nothing of them is left', '', format('select (select count(*) from public.event_updates where event_id = %L) + (select count(*) from public.notifications where event_update_id is not null and org_id = %L)', ev, o), '0'],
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
    raise exception using errcode = 'P0C31', message = coalesce(nullif(bad, ''), 'ok');
  exception when sqlstate 'P0C31' then
    bad := sqlerrm;
  end;

  if bad is distinct from 'ok' or ran <> array_length(steps, 1) then
    raise exception 'updates-handover: the behaviour probe (% of % steps):%', ran, array_length(steps, 1), bad;
  end if;
  if exists (select 1 from public.orgs where id = o) or exists (select 1 from public.event_updates where id = any (u))
     or current_setting('role', true) is distinct from r0 then
    raise exception 'updates-handover: the probe left something behind';
  end if;
  raise notice 'updates-handover: post-check ok (% behaviour steps)', ran;
end $$;

-- 9. tell PostgREST (delivered at commit) -----------------------------------------------
notify pgrst, 'reload schema';

commit;

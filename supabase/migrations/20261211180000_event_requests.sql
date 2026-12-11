-- ---------------------------------------------------------------------------
-- 20261211180000_event_requests.sql
--
-- PLAIN ENGLISH
-- "By request" events, invited clubs, and calls 13 and 14 (Franky approved
-- Dec 11, 2026; design in the build's design.md, sections 1-2 and 6).
-- An officer now picks two things for a club event: who can see it
-- (Everyone, Members only, or Clubs you invite) and how people come (open:
-- Going / Interested, as today; or By request: someone who is not in the club
-- taps Ask to go and an officer approves). Members of the club never ask. An
-- approval writes their Going. Call 13: someone the club took out, or one of
-- its owner or officers blocked, still sees what any student sees but can't
-- RSVP, ask or check in at that club's events. Call 14: deleting an event
-- that has ended, or one people checked in at, HIDES it: its check-ins and
-- RSVPs stay, and only the club's current owner and officers still see it
-- (who came this term). Every event that exists today stays Everyone, open
-- and not hidden.
--
-- WHAT IT DOES
--   0. PRE-FLIGHT, catalog reads and two counts: the tables and columns this
--      file reads; the four bodies it restates read as 20261025100000 left
--      them (or production's comment-stripped copy, or this file's own); the
--      nine bodies it makes are absent or this file's; the three CHECKs it
--      widens and events_delete_manager read as before or as this file
--      leaves them; the rsvps write policies still call event_audience_ok;
--      events are read only through event_visible and written only by the
--      routes; no event breaks the new CHECKs [0, 0].
--   1. events.admission text not null default 'open' (events_admission_check
--      open | request); events.deleted_at timestamptz (null = live);
--      events_visibility_check widened to everyone | members | invited;
--      events_modes_shape: Members only is never By request, an event with no
--      club is Everyone and open.
--   2. public.event_requests (event_id, user_id, status pending | approved |
--      declined, asked_at, resolved_at): RLS on; a signed-in person reads
--      four columns of their own rows; only the service role writes.
--   3. public.event_invited_clubs (event_id, org_id, invited_at): server only.
--   4. notifications_type_check 18 -> 20 kinds (event_request,
--      event_request_approved); notifications_notice_kinds_shape: both name
--      their event and their club.
--   5. event_part_state(p_event_id, p_user) -> ok | outside | kept_out | ask:
--      the ONE rule for taking part.
--   6. event_audience_ok restated as event_part_state = 'ok' (same
--      signature: rsvps_insert_own, rsvps_update_own and
--      queue_event_reminders pick it all up, no ALTER POLICY).
--   7. event_has_checkins(p_event_id); events_delete_manager's club arm
--      gains: not hidden, not ended, no check-in (critique 1).
--   8. event_visible restated: hidden -> the club's current owner and
--      officers only; invited -> host members, invited clubs' members (host
--      not hidden), platform admins.
--   9. event_checkin_self_as restated: outside -> not_found, kept_out ->
--      unavailable, ask -> ask_first.
--  10. chat_create_event_card restated: P0C23 for a hidden event too; P0C27
--      for any event that is not Everyone.
--  11-13. event_request_ask, event_request_resolve, event_prune_audience:
--      SERVICE ROLE ONLY (42501 for anon and authenticated).
--  14. Four triggers, inline SQL only (never event_part_state: inside a
--      trigger fired by a cookie-client write the role is still
--      'authenticated'): org_removals_drop_event_requests (AFTER INSERT OR
--      UPDATE: recordOrgRemoval upserts), org_members_event_access_on_leave
--      (AFTER DELETE: invited-event pruning, and a stored approval for a
--      Going member who leaves a By request event's club),
--      events_admission_grandfather (open -> request keeps everyone going,
--      same transaction), blocks_drop_club_event_access (an officer's block).
--  15. POST-CHECK: columns, every CHECK's text, the md5, SECURITY DEFINER,
--      search_path and volatility of all thirteen bodies, grants, policies,
--      the four triggers, no new table in a publication; then notify pgrst.
--
-- WHAT THE APP DOES (same deploy, batches B2-B5): POST/PATCH /api/events take
-- visibility (3 words), admission and invited_org_ids; DELETE hides an ended
-- or checked-in event (service role UPDATE of deleted_at) and hard-deletes
-- only an upcoming, unchecked one; PUT/DELETE /api/events/[id]/request ask
-- and take back; GET /api/events/[id]/requests and POST .../requests/[userId]
-- are the officers' list and answers; every service-role events read filters
-- deleted_at; the two notice kinds are club notices.
--
-- DOES NOT: touch event_rsvp_counts (requests never count), rsvps_select_
-- own_or_manager, rsvps_delete_own (anyone can always take back an RSVP),
-- event_checkin_mine (your check-in at a hidden event stays in Settings),
-- event_checkin_state, event_checkin_mark (officers mark people on the RSVP
-- list; approve at the door, then mark), the chat triggers (an approved
-- non-member never joins the event chat), org_members_drop_club_access (a
-- removal still drops upcoming RSVPs), or any existing row. A hidden event's
-- RSVPs are left alone by every trigger here.
--
-- GRANTS. events: none (authenticated already reads every column on rows RLS
-- shows it, and holds no INSERT or UPDATE: the routes stay the only
-- writers). event_requests: revoke all from anon, authenticated, service_role;
-- authenticated SELECT (event_id, user_id, status, asked_at) under
-- event_requests_select_own; service_role SELECT, INSERT, UPDATE, DELETE.
-- event_invited_clubs: revoke all; service_role SELECT, INSERT, DELETE; no
-- policy. New callable functions: revoke all from public, EXECUTE to anon,
-- authenticated, service_role (the standing rule, 20260922090000: never
-- revoke EXECUTE from an API role, refuse inside). CREATE OR REPLACE keeps
-- the restated four's grants. Trigger functions keep the default, like
-- org_members_drop_club_access (not REST-callable).
--
-- NO COMMENTS INSIDE FUNCTION BODIES: production's connector has dropped
-- them before (20261210150000), which changes md5(prosrc). The restated
-- event_checkin_self_as loses its inner comments for that reason; its code
-- is otherwise 20261025100000's with the one change above.
--
-- LIVE STATE (LOCAL stack, Dec 11 2026, read-only; schema_migrations ends at
-- 20261210100000, with 20261210120000/130000/150000 applied without their
-- rows): no events.admission or deleted_at, no event_requests or
-- event_invited_clubs. md5(prosrc): event_visible
-- 7ecd5f9632f1e95b6953dac3fc64bf95, event_audience_ok
-- 37d0ac63e1beed28c0784bde93605e36, event_checkin_self_as
-- 21fa5eb33ad3171298605625ddaf0aec, chat_create_event_card
-- 96b390e8d425d5c981aaa1067a52b506 (all 20261025100000's), can_manage_event
-- f09163bbf84c24ae3c17d7922ce9c2e7. events_delete_manager USING as
-- 20260928110000:443-448. 36 events, 0 org-less. PRODUCTION: NOT read. If
-- its connector dropped the comment lines of event_audience_ok or
-- event_checkin_self_as when 20261025100000 was applied, their md5s read
-- be380f02dffa3bb03d75b931235ede34 / fb0b408f981aba84b8b53b97ed9ae3bf
-- (computed, not seen); the PRE-FLIGHT takes those too, nothing else.
--
-- PRE-FLIGHT on PRODUCTION (read-only; catalog, md5 and counts only, never a
-- row). Expected in brackets; any other answer: STOP and read first.
--   1. Not applied yet [null | null | f]:
--     select to_regclass('public.event_requests'), to_regprocedure('public.event_part_state(uuid,uuid)'),
--            exists (select 1 from pg_attribute where attrelid = 'public.events'::regclass and attname = 'admission' and not attisdropped);
--   2. The four bodies [the LIVE STATE md5s, or the two comment-stripped ones]:
--     select p.oid::regprocedure, md5(p.prosrc) from pg_proc p
--      where p.oid in ('public.event_visible(uuid,uuid,uuid)'::regprocedure, 'public.event_audience_ok(uuid,uuid)'::regprocedure,
--                      'public.event_checkin_self_as(uuid,uuid,text,text)'::regprocedure,
--                      'public.chat_create_event_card(uuid,uuid,uuid,text,text)'::regprocedure);
--   3. The CHECKs [events_visibility_check two words; notifications_type_check
--      the 18 kinds ending 'repost'; notifications_notice_kinds_shape as 20261209120000]:
--     select conname, pg_get_constraintdef(oid) from pg_constraint
--      where conname in ('events_visibility_check', 'notifications_type_check', 'notifications_notice_kinds_shape');
--   4. The policies [rsvps_insert_own / rsvps_update_own WITH CHECK ends
--      AND event_audience_ok(event_id, auth.uid()); events_delete_manager
--      as LIVE STATE; events_select_visible = event_visible(org_id, creator_id, id)]:
--     select tablename, policyname, cmd, qual, with_check from pg_policies
--      where schemaname = 'public' and tablename in ('rsvps', 'events') order by 1, 2;
--   5. Rows the new CHECKs would refuse [0 | 0] and how many events [a count]:
--     select count(*) filter (where visibility not in ('everyone', 'members', 'invited')),
--            count(*) filter (where org_id is null and visibility <> 'everyone'), count(*) from public.events;
--   6. Who may write events [anon f|f, authenticated f|f]:
--     select r, has_table_privilege(r, 'public.events', 'insert'), has_any_column_privilege(r, 'public.events', 'update')
--       from (values ('anon'), ('authenticated')) as v (r);
--
-- LOCK. ADD COLUMN with a constant default (no rewrite), three CHECKs (one
-- scan each of small tables), ALTER POLICY and four CREATE TRIGGERs hold
-- ACCESS EXCLUSIVE / SHARE ROW EXCLUSIVE on events, notifications,
-- org_members, org_removals and blocks for milliseconds. lock_timeout 5s
-- makes the file fail whole instead of queueing behind a long read; run it
-- again.
--
-- SAFE TO RUN AGAIN, inside a transaction or as plain statements: add column
-- if not exists, create table / index if not exists, CHECKs only when absent
-- or still the old text, CREATE OR REPLACE, ALTER POLICY, drop-if-exists
-- then create for the policy and the triggers, and a PRE-FLIGHT that accepts
-- this file's own md5s and texts.
--
-- HOW TO APPLY. Locally, through the unix socket (one builder at a time):
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261211180000_event_requests.sql
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -c "insert into supabase_migrations.schema_migrations (version, name) values ('20261211180000', 'event_requests') on conflict (version) do nothing;"
--   then the behaviour checks: scripts/sql/event-requests-check.sql (rolls
--   back) and node scripts/event-requests-e2e.mjs (cleans up).
-- Never `supabase db push` (the CLI is linked to production), `db reset` or
-- `migration up`. On production only the main session applies it, after
-- Franky's yes (NOT given yet), with the connector's apply_migration (the
-- body between begin and commit), then renames the connector's
-- auto-timestamp row to '20261211180000' / 'event_requests'.
--
-- DEPLOY ORDER: THIS FILE FIRST, then the code. The new code selects and
-- writes admission and deleted_at and calls the new functions; on a database
-- without them those reads answer 500. The old code on the new database is
-- fine (every row reads open / not hidden), with ONE window: the old code's
-- "Delete event" on an ENDED event (or one people checked in at) now
-- deletes 0 rows and answers 404 until the new code ships. That is the
-- point (it no longer erases who came).
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. PRE-FLIGHT 1 [event_requests | event_part_state(uuid,uuid) | t].
--   2. The bodies [the NEW md5s below]: PRE-FLIGHT 2's query.
--   3. The CHECKs [events_visibility_check three words, events_admission_check,
--      events_modes_shape, notifications_type_check 20 kinds ending
--      'event_request', 'event_request_approved']: PRE-FLIGHT 3's query plus
--      events_admission_check, events_modes_shape.
--   4. events_delete_manager [the club arm ends AND (deleted_at IS NULL) AND
--      (ends_at > now()) AND (NOT event_has_checkins(id))]: PRE-FLIGHT 4.
--   5. Grants [authenticated: t f f f t f; anon f]:
--     select has_column_privilege('authenticated', 'public.event_requests', 'status', 'select'),
--            has_column_privilege('authenticated', 'public.event_requests', 'resolved_at', 'select'),
--            has_table_privilege('authenticated', 'public.event_requests', 'insert'),
--            has_any_column_privilege('authenticated', 'public.event_invited_clubs', 'select'),
--            has_function_privilege('authenticated', 'public.event_part_state(uuid,uuid)', 'execute'),
--            has_any_column_privilege('anon', 'public.event_requests', 'select');
--   6. Not in realtime [0]: select count(*) from pg_publication_tables
--      where tablename in ('event_requests', 'event_invited_clubs');
--   NEW md5(prosrc): event_part_state b27fe01412efbed40bc4e9b07f07df04,
--   event_audience_ok e99e18e6adfefbc6af4875d2fe1015a7, event_has_checkins
--   097c413f4851b93bef56323d78b1b6fc, event_visible
--   d217d53d845caa9bc909c89e54b49790, event_checkin_self_as
--   bc967dfed6e614d6c8173bd213bb709e, chat_create_event_card
--   abbd7b905599163d32acdb3967c952ee, event_request_ask
--   51595c864fd7957cb182bfdc64e894e1, event_request_resolve
--   0354124687a544480e938ba45220f3cf, event_prune_audience
--   e0317128c104890a7226e1c96bbebc4f, org_removals_drop_event_requests
--   c8519594829ff22532cad0efb0a6b8df, org_members_event_access_on_leave
--   b236be19a1a4e36de8036bb8c287a52a, events_admission_grandfather
--   d01efa727414cf3bb1a4b5b3ac5b66df, blocks_drop_club_event_access
--   666b05cbca591ab08831c7d82b788882.
--
-- ROLLBACK (one transaction; run it only after the code that reads and
-- writes admission, deleted_at and the two tables is rolled back).
-- READ THIS FIRST: dropping the tables loses every request to go (waiting,
-- approved and declined); dropping deleted_at UN-HIDES every deleted event
-- at once (it shows again to everyone who could see it), and invited events
-- must become something the old CHECK takes. Count them and decide with
-- Franky before running it:
--   select count(*) filter (where deleted_at is not null), count(*) filter (where visibility = 'invited'),
--          count(*) filter (where admission = 'request') from public.events;
--   BEGIN;
--   SET LOCAL lock_timeout = '5s';
--   DROP TRIGGER IF EXISTS org_removals_drop_event_requests ON public.org_removals;
--   DROP TRIGGER IF EXISTS org_members_event_access_on_leave ON public.org_members;
--   DROP TRIGGER IF EXISTS events_admission_grandfather ON public.events;
--   DROP TRIGGER IF EXISTS blocks_drop_club_event_access ON public.blocks;
--   ALTER POLICY events_delete_manager ON public.events USING (
--     ((org_id IS NULL) AND (auth.uid() = creator_id))
--     OR ((org_id IS NOT NULL) AND (NOT public.is_restricted_now())
--         AND (public.org_member_role(org_id, auth.uid()) = ANY (ARRAY['owner'::text, 'admin'::text]))));
--   -- then event_visible, event_audience_ok, event_checkin_self_as and
--   -- chat_create_event_card EXACTLY as 20261025100000 defines them (its
--   -- sections 2, 3, 5 and 6), each as CREATE OR REPLACE FUNCTION with that
--   -- file's body and settings (back to the LIVE STATE md5s), then:
--   DROP FUNCTION IF EXISTS public.event_request_ask(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.event_request_resolve(uuid, uuid, uuid, text);
--   DROP FUNCTION IF EXISTS public.event_prune_audience(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.event_part_state(uuid, uuid);
--   DROP FUNCTION IF EXISTS public.event_has_checkins(uuid);
--   DROP FUNCTION IF EXISTS public.org_removals_drop_event_requests();
--   DROP FUNCTION IF EXISTS public.org_members_event_access_on_leave();
--   DROP FUNCTION IF EXISTS public.events_admission_grandfather();
--   DROP FUNCTION IF EXISTS public.blocks_drop_club_event_access();
--   DROP TABLE IF EXISTS public.event_invited_clubs;
--   DROP TABLE IF EXISTS public.event_requests;
--   DELETE FROM public.notifications WHERE type IN ('event_request', 'event_request_approved');
--   ALTER TABLE public.notifications DROP CONSTRAINT notifications_type_check;
--   ALTER TABLE public.notifications DROP CONSTRAINT notifications_notice_kinds_shape;
--   -- then both CHECKs exactly as 20261209120000 sections 3 and 4 add them.
--   UPDATE public.events SET visibility = 'members' WHERE visibility = 'invited';  -- narrower, never wider
--   ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_modes_shape;
--   ALTER TABLE public.events DROP CONSTRAINT events_visibility_check;
--   ALTER TABLE public.events ADD CONSTRAINT events_visibility_check CHECK (visibility IN ('everyone', 'members'));
--   ALTER TABLE public.events DROP COLUMN IF EXISTS admission;   -- drops events_admission_check
--   ALTER TABLE public.events DROP COLUMN IF EXISTS deleted_at;  -- UN-HIDES deleted events
--   DELETE FROM supabase_migrations.schema_migrations WHERE version = '20261211180000';
--   NOTIFY pgrst, 'reload schema';
--   COMMIT;
--
-- REHEARSED on the local stack on Dec 11, 2026 (batch B1): a dry run ending
-- in ROLLBACK first (the PRE-FLIGHT once refused its own regclass cast on a
-- missing table, fixed; the POST-CHECK printed the deparsed CHECK and
-- policy texts, which are now pinned); then applied: "pre-flight ok (not
-- applied yet)", "post-check ok", COMMIT, the schema_migrations row; applied
-- again: "pre-flight ok (applied before; running again)", "post-check ok".
-- scripts/sql/event-requests-check.sql: all 108 cases passed (C1-C15,
-- rolled back, nothing left). node scripts/event-requests-e2e.mjs: E1-E12
-- passed through PostgREST with real tokens (A1-A4, the routes, need --app).
-- The ROLLBACK above, dry run (its statements, the four bodies copied from
-- 20261025100000 and the two CHECKs from 20261209120000, then ROLLBACK
-- instead of COMMIT): the LIVE STATE md5s, the old CHECK and policy texts,
-- no new function, column or table; then rolled back. The local stack keeps
-- the file applied, with its row.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 0. PRE-FLIGHT (catalog reads and two counts only) -----------------------------
do $$
declare
  got text;
  bad text;
  n bigint;
  r record;
  rsvp_check constant text := '((auth.uid() = user_id) AND (NOT is_restricted_now()) AND rsvp_on_home_campus(event_id) AND event_org_visible(event_id) AND event_audience_ok(event_id, auth.uid()))';
  old_delete constant text := '(((org_id IS NULL) AND (auth.uid() = creator_id)) OR ((org_id IS NOT NULL) AND (NOT is_restricted_now()) AND (org_member_role(org_id, auth.uid()) = ANY (ARRAY[''owner''::text, ''admin''::text]))))';
  new_delete constant text := '(((org_id IS NULL) AND (auth.uid() = creator_id)) OR ((org_id IS NOT NULL) AND (NOT is_restricted_now()) AND (org_member_role(org_id, auth.uid()) = ANY (ARRAY[''owner''::text, ''admin''::text])) AND (deleted_at IS NULL) AND (ends_at > now()) AND (NOT event_has_checkins(id))))';
  old_type constant text := 'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text])))';
  new_type constant text := 'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text, ''event_request''::text, ''event_request_approved''::text])))';
  old_shape constant text := 'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL))))';
  new_shape constant text := 'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''event_request''::text, ''event_request_approved''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text, ''event_request''::text, ''event_request_approved''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL))))';
  old_vis constant text := 'CHECK ((visibility = ANY (ARRAY[''everyone''::text, ''members''::text])))';
  new_vis constant text := 'CHECK ((visibility = ANY (ARRAY[''everyone''::text, ''members''::text, ''invited''::text])))';
begin
  if to_regclass('public.events') is null or to_regclass('public.rsvps') is null
     or to_regclass('public.orgs') is null or to_regclass('public.users') is null
     or to_regclass('public.org_members') is null or to_regclass('public.org_removals') is null
     or to_regclass('public.blocks') is null or to_regclass('public.notifications') is null
     or to_regclass('public.event_checkins') is null or to_regclass('public.account_restrictions') is null
     or to_regclass('public.channels') is null then
    raise exception 'event-requests: a table this file reads is missing';
  end if;
  if (select count(*) from pg_attribute a where a.attrelid = 'public.events'::regclass and not a.attisdropped
        and a.attname in ('id', 'org_id', 'creator_id', 'starts_at', 'ends_at', 'visibility')) <> 6
     or (select count(*) from pg_attribute a where a.attrelid = 'public.orgs'::regclass and not a.attisdropped
        and a.attname in ('id', 'owner_id', 'hidden_at')) <> 3
     or (select count(*) from pg_attribute a where a.attrelid = 'public.org_members'::regclass and not a.attisdropped
        and a.attname in ('org_id', 'user_id', 'role')) <> 3
     or (select count(*) from pg_attribute a where a.attrelid = 'public.org_removals'::regclass and not a.attisdropped
        and a.attname in ('org_id', 'user_id')) <> 2
     or (select count(*) from pg_attribute a where a.attrelid = 'public.blocks'::regclass and not a.attisdropped
        and a.attname in ('blocker_id', 'blocked_id')) <> 2
     or (select count(*) from pg_attribute a where a.attrelid = 'public.users'::regclass and not a.attisdropped
        and a.attname in ('id', 'is_platform_admin', 'terms_accepted_at', 'age_attested_at')) <> 4
     or (select count(*) from pg_attribute a where a.attrelid = 'public.notifications'::regclass and not a.attisdropped
        and a.attname in ('type', 'event_id', 'org_id', 'post_id')) <> 4 then
    raise exception 'event-requests: a column this file reads is missing';
  end if;

  -- A second run: the new columns must be the ones this file makes.
  for r in
    select * from (values ('admission', 'text not null default ''open''::text'),
                          ('deleted_at', 'timestamp with time zone')) as t (col, want)
  loop
    select format('%s%s%s', format_type(a.atttypid, a.atttypmod),
                  case when a.attnotnull then ' not null' else '' end,
                  coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''))
      into got
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = 'public.events'::regclass and a.attname = r.col and not a.attisdropped;
    if got is not null and got <> r.want then
      raise exception 'event-requests: events.% already exists as "%"', r.col, got;
    end if;
  end loop;
  if to_regclass('public.event_requests') is not null
     and (select string_agg(attname, ',' order by attnum) from pg_attribute
           where attrelid = to_regclass('public.event_requests') and attnum > 0 and not attisdropped)
         is distinct from 'event_id,user_id,status,asked_at,resolved_at' then
    raise exception 'event-requests: public.event_requests already exists with other columns; read it first';
  end if;
  if to_regclass('public.event_invited_clubs') is not null
     and (select string_agg(attname, ',' order by attnum) from pg_attribute
           where attrelid = to_regclass('public.event_invited_clubs') and attnum > 0 and not attisdropped)
         is distinct from 'event_id,org_id,invited_at' then
    raise exception 'event-requests: public.event_invited_clubs already exists with other columns; read it first';
  end if;

  -- Rows the new CHECKs would refuse [0, 0].
  select count(*) into n from public.events where visibility not in ('everyone', 'members', 'invited');
  if n > 0 then
    raise exception 'event-requests: % event(s) hold a visibility outside everyone/members/invited', n;
  end if;
  select count(*) into n from public.events where org_id is null and visibility <> 'everyone';
  if n > 0 then
    raise exception 'event-requests: % org-less event(s) are not Everyone; events_modes_shape would refuse them', n;
  end if;

  -- The bodies this file restates (old, production''s comment-stripped copy, or
  -- this file''s), and the ones it makes (absent, or this file''s).
  for r in
    select * from (values
      ('public.event_visible(uuid,uuid,uuid)',                    '7ecd5f9632f1e95b6953dac3fc64bf95', '7ecd5f9632f1e95b6953dac3fc64bf95', 'd217d53d845caa9bc909c89e54b49790', false),
      ('public.event_audience_ok(uuid,uuid)',                     '37d0ac63e1beed28c0784bde93605e36', 'be380f02dffa3bb03d75b931235ede34', 'e99e18e6adfefbc6af4875d2fe1015a7', false),
      ('public.event_checkin_self_as(uuid,uuid,text,text)',       '21fa5eb33ad3171298605625ddaf0aec', 'fb0b408f981aba84b8b53b97ed9ae3bf', 'bc967dfed6e614d6c8173bd213bb709e', false),
      ('public.chat_create_event_card(uuid,uuid,uuid,text,text)', '96b390e8d425d5c981aaa1067a52b506', '96b390e8d425d5c981aaa1067a52b506', 'abbd7b905599163d32acdb3967c952ee', false),
      ('public.can_manage_event(uuid)',                           'f09163bbf84c24ae3c17d7922ce9c2e7', 'f09163bbf84c24ae3c17d7922ce9c2e7', 'f09163bbf84c24ae3c17d7922ce9c2e7', false),
      ('public.event_part_state(uuid,uuid)',                      '-', '-', 'b27fe01412efbed40bc4e9b07f07df04', true),
      ('public.event_has_checkins(uuid)',                         '-', '-', '097c413f4851b93bef56323d78b1b6fc', true),
      ('public.event_request_ask(uuid,uuid)',                     '-', '-', '51595c864fd7957cb182bfdc64e894e1', true),
      ('public.event_request_resolve(uuid,uuid,uuid,text)',       '-', '-', '0354124687a544480e938ba45220f3cf', true),
      ('public.event_prune_audience(uuid,uuid)',                  '-', '-', 'e0317128c104890a7226e1c96bbebc4f', true),
      ('public.org_removals_drop_event_requests()',                 '-', '-', 'c8519594829ff22532cad0efb0a6b8df', true),
      ('public.org_members_event_access_on_leave()',              '-', '-', 'b236be19a1a4e36de8036bb8c287a52a', true),
      ('public.events_admission_grandfather()',                   '-', '-', 'd01efa727414cf3bb1a4b5b3ac5b66df', true),
      ('public.blocks_drop_club_event_access()',                  '-', '-', '666b05cbca591ab08831c7d82b788882', true)
    ) as t (sig, old_md5, prod_md5, new_md5, may_be_absent)
  loop
    select md5(p.prosrc) into got from pg_proc p where p.oid = to_regprocedure(r.sig);
    if got is null and not r.may_be_absent then
      raise exception 'event-requests: % is missing', r.sig;
    end if;
    if got is not null and got not in (r.old_md5, r.prod_md5, r.new_md5) then
      raise exception 'event-requests: % drifted (md5 %); read it first', r.sig, got;
    end if;
  end loop;

  -- The CHECKs this file widens: as 20261209120000 / 20261025100000 left them, or as this file does.
  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_type_check';
  if got is distinct from old_type and got is distinct from new_type then
    raise exception 'event-requests: notifications_type_check drifted: %', coalesce(got, '(missing)');
  end if;
  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_notice_kinds_shape';
  if got is distinct from old_shape and got is distinct from new_shape then
    raise exception 'event-requests: notifications_notice_kinds_shape drifted: %', coalesce(got, '(missing)');
  end if;
  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.events'::regclass and conname = 'events_visibility_check';
  if got is distinct from old_vis and got is distinct from new_vis then
    raise exception 'event-requests: events_visibility_check drifted: %', coalesce(got, '(missing)');
  end if;

  -- Policies: the rsvps write policies still call event_audience_ok; events
  -- are read only through event_visible; the DELETE policy as 20260928110000
  -- left it (or as this file does); browser roles can't write events.
  for r in select policyname, cmd from pg_policies
            where schemaname = 'public' and tablename = 'rsvps' and policyname in ('rsvps_insert_own', 'rsvps_update_own')
  loop
    select replace(with_check, 'public.', '') into got from pg_policies
     where schemaname = 'public' and tablename = 'rsvps' and policyname = r.policyname;
    if got is distinct from rsvp_check then
      raise exception 'event-requests: % no longer reads as 20261025100000 left it: %', r.policyname, got;
    end if;
  end loop;
  if (select count(*) from pg_policies where schemaname = 'public' and tablename = 'rsvps'
        and policyname in ('rsvps_insert_own', 'rsvps_update_own')) <> 2 then
    raise exception 'event-requests: rsvps_insert_own or rsvps_update_own is missing';
  end if;
  select replace(qual, 'public.', '') into got from pg_policies
   where schemaname = 'public' and tablename = 'events' and policyname = 'events_select_visible' and cmd = 'SELECT';
  if got is distinct from 'event_visible(org_id, creator_id, id)' then
    raise exception 'event-requests: events_select_visible drifted: %', coalesce(got, '(missing)');
  end if;
  select replace(qual, 'public.', '') into got from pg_policies
   where schemaname = 'public' and tablename = 'events' and policyname = 'events_delete_manager' and cmd = 'DELETE';
  if got is distinct from old_delete and got is distinct from new_delete then
    raise exception 'event-requests: events_delete_manager drifted: %', coalesce(got, '(missing)');
  end if;
  select string_agg(policyname, ', ') into bad from pg_policies
   where schemaname = 'public' and tablename = 'events' and permissive = 'PERMISSIVE'
     and cmd in ('DELETE', 'ALL') and policyname <> 'events_delete_manager';
  if bad is not null then
    raise exception 'event-requests: another permissive DELETE policy on events would OR around this file: %', bad;
  end if;
  if has_table_privilege('anon', 'public.events', 'INSERT')
     or has_table_privilege('authenticated', 'public.events', 'INSERT')
     or has_any_column_privilege('anon', 'public.events', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.events', 'UPDATE') then
    raise exception 'event-requests: a browser role can write events; the routes must stay the only writers';
  end if;

  raise notice 'event-requests: pre-flight ok (%)',
    case when to_regclass('public.event_requests') is null then 'not applied yet' else 'applied before; running again' end;
end $$;

-- 1. EVENTS: HOW PEOPLE COME, HIDDEN AFTER DELETE, A THIRD AUDIENCE -------------
-- Constant default and a nullable column: no table rewrite. Every event reads
-- 'open' and not hidden.
alter table public.events
  add column if not exists admission text not null default 'open';
alter table public.events
  add column if not exists deleted_at timestamptz;

comment on column public.events.admission is
  'How people come (Dec 11, 2026; 20261211180000): ''open'' (Going / Interested) or ''request'' (By request: someone who is not a member of the club taps Ask to go and an officer approves; event_part_state). Written by POST/PATCH /api/events (service role); events_admission_check, events_modes_shape.';
comment on column public.events.deleted_at is
  'Hidden, not deleted; check-ins and RSVPs stay (call 14, 20261211180000). Set only by DELETE /api/events/[id] (service role) for an event that has ended or has any check-in. Null = live. A hidden event is seen only by its club''s current owner and officers (event_visible) and takes nobody (event_part_state).';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.events'::regclass and conname = 'events_admission_check') then
    alter table public.events
      add constraint events_admission_check check (admission in ('open', 'request'));
  end if;
  if exists (select 1 from pg_constraint
              where conrelid = 'public.events'::regclass and conname = 'events_visibility_check'
                and pg_get_constraintdef(oid) = 'CHECK ((visibility = ANY (ARRAY[''everyone''::text, ''members''::text])))') then
    alter table public.events drop constraint events_visibility_check;
    alter table public.events
      add constraint events_visibility_check check (visibility in ('everyone', 'members', 'invited'));
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.events'::regclass and conname = 'events_modes_shape') then
    alter table public.events
      add constraint events_modes_shape check (
        (visibility <> 'members' or admission = 'open')
        and (org_id is not null or (visibility = 'everyone' and admission = 'open'))
      );
  end if;
end $$;

comment on constraint events_visibility_check on public.events is
  'Who can see the event: everyone, members (the club''s members) or invited (the club''s members and the members of the clubs in event_invited_clubs). 20261025100000; ''invited'' since 20261211180000.';
comment on constraint events_modes_shape on public.events is
  'Members only events are never By request (members never ask), and an event with no club is Everyone and open (20261211180000).';

-- 2. REQUESTS TO GO --------------------------------------------------------------
create table if not exists public.event_requests (
  event_id    uuid not null references public.events (id) on delete cascade,
  user_id     uuid not null references public.users (id) on delete cascade,
  status      text not null default 'pending',
  asked_at    timestamptz not null default now(),
  resolved_at timestamptz,
  primary key (event_id, user_id),
  constraint event_requests_status_check check (status in ('pending', 'approved', 'declined')),
  constraint event_requests_resolved_shape check ((status = 'pending') = (resolved_at is null))
);
create index if not exists idx_event_requests_user on public.event_requests (user_id);
create index if not exists idx_event_requests_waiting on public.event_requests (event_id, asked_at)
  where status = 'pending';

alter table public.event_requests enable row level security;
revoke all on public.event_requests from anon, authenticated, service_role;
grant select (event_id, user_id, status, asked_at) on public.event_requests to authenticated;
grant select, insert, update, delete on public.event_requests to service_role;

drop policy if exists event_requests_select_own on public.event_requests;
create policy event_requests_select_own on public.event_requests
  for select to authenticated using (user_id = (select auth.uid()));

comment on table public.event_requests is
  'Requests to go to a By request event (20261211180000). One row per person per event: pending, then approved or declined (an officer may approve a declined one). Written only by event_request_ask / event_request_resolve and the routes (service role) and by this file''s triggers. The asker reads their own row (no resolved_at); officers'' lists are served by a route after a manager check. No resolved_by: the officer is not stored.';
comment on column public.event_requests.resolved_at is
  'When an officer answered (or Vibe stored an approval); null while pending (event_requests_resolved_shape). Not readable by browser roles.';

-- 3. WHICH CLUBS AN EVENT INVITES ---------------------------------------------------
create table if not exists public.event_invited_clubs (
  event_id   uuid not null references public.events (id) on delete cascade,
  org_id     uuid not null references public.orgs (id) on delete cascade,
  invited_at timestamptz not null default now(),
  primary key (event_id, org_id)
);
create index if not exists idx_event_invited_clubs_org on public.event_invited_clubs (org_id);

alter table public.event_invited_clubs enable row level security;
revoke all on public.event_invited_clubs from anon, authenticated, service_role;
grant select, insert, delete on public.event_invited_clubs to service_role;

comment on table public.event_invited_clubs is
  'The clubs an invited event (visibility ''invited'') is shown to (20261211180000). Server only, like org_removals: no policy, no browser grant. The routes check 1..10 verified, not hidden clubs on the host''s campus; this table only stores the pairs. A club deleted takes its rows with it.';

-- 4. TWO NOTICE KINDS: 20261209120000's 18 values, same order, + 2 ----------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_type_check'
       and pg_get_constraintdef(oid) like '%''event_request_approved''::text%'
  ) then
    alter table public.notifications drop constraint notifications_type_check;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('follow', 'connection', 'like', 'comment', 'mention',
                      'org_invite', 'org_request_approved', 'event_cancelled',
                      'org_join_request', 'org_role_given', 'org_verified',
                      'org_verify_asked', 'event_changed', 'event_new', 'board_post',
                      'event_reminder_day', 'event_reminder_hour', 'repost',
                      'event_request', 'event_request_approved'));
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_notice_kinds_shape'
       and pg_get_constraintdef(oid) like '%''event_request_approved''::text%'
  ) then
    alter table public.notifications drop constraint if exists notifications_notice_kinds_shape;
    alter table public.notifications
      add constraint notifications_notice_kinds_shape
      check (
        (type not in ('event_changed', 'event_new', 'event_reminder_day', 'event_reminder_hour',
                      'event_request', 'event_request_approved')
           or event_id is not null)
        and (type not in ('org_role_given', 'org_verified', 'org_verify_asked', 'event_new', 'board_post',
                          'event_request', 'event_request_approved')
           or org_id is not null)
        and (type <> 'repost' or post_id is not null)
      );
  end if;
end $$;

comment on constraint notifications_type_check on public.notifications is
  'The notification types. 20261209120000 added org_role_given, org_verified, org_verify_asked, event_changed, event_new, board_post, event_reminder_day, event_reminder_hour and repost; 20261211180000 added event_request (to a club''s owner and officers: someone asked to go) and event_request_approved (to the asker). All but repost are from a club (or Vibe) and never show their actor. Written by the service role only (src/lib/notify/insert-notice.ts).';
comment on constraint notifications_notice_kinds_shape on public.notifications is
  'An event kind (changed, new, the two reminders, the two request kinds) names its event; a club kind (role given, verified, verify asked, new event, Board post, the two request kinds) its club; a repost its post (20261209120000, 20261211180000).';

-- 5. event_part_state: THE ONE RULE FOR TAKING PART ----------------------------------
-- RSVP (rsvps_insert_own / rsvps_update_own through event_audience_ok), Ask
-- to go, self check-in, reminders and approval all read this. Order matters:
-- outside (can't see it, or hidden after delete, or no such event), then
-- kept_out (call 13: removed from the club, or blocked by one of its current
-- owner or officers; never the club's own officers), then ask (By request and
-- neither a member of the club nor approved), else ok. A browser role asks
-- only about itself, so it learns nothing about anyone else. NO TRIGGER CALLS
-- IT: inside a trigger fired by a cookie-client write the role is still
-- 'authenticated', so it would answer outside for everyone but the writer.
-- No comments inside the body: production's connector has dropped them.
create or replace function public.event_part_state(p_event_id uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when current_setting('role', true) = 'anon' or p_user is null then 'outside'
    when current_setting('role', true) = 'authenticated'
         and p_user is distinct from (select auth.uid()) then 'outside'
    else coalesce((
      select case
        when e.deleted_at is not null then 'outside'
        when e.visibility = 'members'
             and not exists (select 1 from public.org_members m
                              where m.org_id = e.org_id and m.user_id = p_user) then 'outside'
        when e.visibility = 'invited'
             and not exists (select 1 from public.org_members m
                              where m.org_id = e.org_id and m.user_id = p_user)
             and not exists (select 1 from public.event_invited_clubs i
                               join public.org_members m on m.org_id = i.org_id
                              where i.event_id = e.id and m.user_id = p_user) then 'outside'
        when not exists (select 1 from public.org_members m
                          where m.org_id = e.org_id and m.user_id = p_user and m.role in ('owner', 'admin'))
             and (exists (select 1 from public.org_removals r
                           where r.org_id = e.org_id and r.user_id = p_user)
                  or exists (select 1 from public.blocks b
                              where b.blocked_id = p_user
                                and (b.blocker_id = o.owner_id
                                     or exists (select 1 from public.org_members m
                                                 where m.org_id = e.org_id and m.user_id = b.blocker_id
                                                   and m.role in ('owner', 'admin'))))) then 'kept_out'
        when e.admission = 'request'
             and not exists (select 1 from public.org_members m
                              where m.org_id = e.org_id and m.user_id = p_user)
             and not exists (select 1 from public.event_requests q
                              where q.event_id = e.id and q.user_id = p_user and q.status = 'approved') then 'ask'
        else 'ok'
      end
        from public.events e
        left join public.orgs o on o.id = e.org_id
       where e.id = p_event_id), 'outside')
  end;
$$;

comment on function public.event_part_state(uuid, uuid) is
  'May p_user take part in this event (RSVP, Ask to go, self check-in, reminders)? 20261211180000. ok | outside (members-only or invited and not in its audience, hidden after delete, or no such event) | kept_out (call 13: removed from the club, or blocked by its owner or a current owner/officer; never its own officers) | ask (By request, not a member of the club and not approved). anon: outside; authenticated: only about itself (else outside); service role: anyone. Never called by a trigger.';

revoke all on function public.event_part_state(uuid, uuid) from public;
grant execute on function public.event_part_state(uuid, uuid) to anon, authenticated, service_role;

-- 6. event_audience_ok: the same rule, as a boolean -----------------------------------
-- Restated whole, same signature: rsvps_insert_own, rsvps_update_own and
-- queue_event_reminders pick up By request, invited clubs, calls 13 and 14
-- at once (no ALTER POLICY). A missing event is now false (was true): the
-- foreign key refused such an RSVP anyway.
create or replace function public.event_audience_ok(p_event_id uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.event_part_state(p_event_id, p_user) = 'ok';
$$;

comment on function public.event_audience_ok(uuid, uuid) is
  'May p_user take part in this event? event_part_state(p_event_id, p_user) = ''ok'' (20261211180000; Members only since 20261025100000). anon: false; authenticated: only about itself. Used by rsvps_insert_own, rsvps_update_own and queue_event_reminders.';

revoke all on function public.event_audience_ok(uuid, uuid) from public;
grant execute on function public.event_audience_ok(uuid, uuid) to anon, authenticated, service_role;

-- 7. event_has_checkins, and a DELETE that can't erase who came -----------------------
create or replace function public.event_has_checkins(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when current_setting('role', true) = 'anon' then false
    when current_setting('role', true) = 'authenticated'
         and not public.can_manage_event(p_event_id) then false
    else exists (select 1 from public.event_checkins c where c.event_id = p_event_id)
  end;
$$;

comment on function public.event_has_checkins(uuid) is
  'Has anyone checked in at this event? (20261211180000, for events_delete_manager.) anon: false; authenticated: the answer only for someone who manages the event (can_manage_event), else false; service role: any event.';

revoke all on function public.event_has_checkins(uuid) from public;
grant execute on function public.event_has_checkins(uuid) to anon, authenticated, service_role;

-- The org-less arm word for word; the club arm gains three clauses. An
-- officer's direct DELETE (or the route's cookie-client cancel) now reaches
-- only an upcoming, unchecked, live event; an ended or checked-in one is
-- hidden by the route (service role UPDATE of deleted_at) instead.
alter policy events_delete_manager on public.events
  using (
    ((org_id is null) and (auth.uid() = creator_id))
    or ((org_id is not null)
        and (not public.is_restricted_now())
        and (public.org_member_role(org_id, auth.uid()) = any (array['owner'::text, 'admin'::text]))
        and (deleted_at is null)
        and (ends_at > now())
        and (not public.event_has_checkins(id)))
  );

-- 8. event_visible: hidden events and invited events --------------------------------
-- Restated whole. Two arms come BEFORE the members arm: a hidden (deleted)
-- event is its club's CURRENT owner and officers' only (no platform-admin
-- arm); an invited event is the host club's members' (any role), the invited
-- clubs' members' while the host club is not hidden, and platform admins'.
-- No RSVP arm and no follower arm for either. The members arm and the else
-- (Everyone) arm are 20261025100000's word for word. No call-13 arm:
-- removed or blocked people still see what any student sees.
create or replace function public.event_visible(p_org_id uuid, p_creator_id uuid, p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select current_setting('role', true) is distinct from 'anon' and (
    case
      when exists (select 1 from public.events v
                    where v.id = p_event_id and v.deleted_at is not null) then
           exists (select 1 from public.events v
                     join public.org_members m on m.org_id = v.org_id
                    where v.id = p_event_id and m.user_id = auth.uid() and m.role in ('owner', 'admin'))
      when exists (select 1 from public.events v
                    where v.id = p_event_id and v.visibility = 'invited') then (
           exists (select 1 from public.events v
                     join public.org_members m on m.org_id = v.org_id
                    where v.id = p_event_id and m.user_id = auth.uid())
        or exists (select 1 from public.events v
                     join public.orgs o on o.id = v.org_id
                     join public.event_invited_clubs i on i.event_id = v.id
                     join public.org_members m on m.org_id = i.org_id
                    where v.id = p_event_id and o.hidden_at is null and m.user_id = auth.uid())
        or exists (select 1 from public.users u
                    where u.id = auth.uid() and u.is_platform_admin))
      when exists (select 1 from public.events v
                    where v.id = p_event_id and v.visibility = 'members') then (
           exists (select 1 from public.events v
                     join public.org_members m on m.org_id = v.org_id
                    where v.id = p_event_id and m.user_id = auth.uid())
        or exists (select 1 from public.users u
                    where u.id = auth.uid() and u.is_platform_admin))
      else (
         (p_org_id is null and coalesce(p_creator_id = auth.uid(), false))
      or (p_org_id is not null and exists (
            select 1 from public.orgs o
             where o.id = p_org_id
               and (o.hidden_at is null
                    or exists (select 1 from public.org_members m
                                where m.org_id = o.id and m.user_id = auth.uid()))))
      or exists (select 1 from public.rsvps r
                  where r.event_id = p_event_id and r.user_id = auth.uid()))
    end);
$$;

comment on function public.event_visible(uuid, uuid, uuid) is
  'events_select_visible, event_rsvp_counts, event_checkin_state: not anon. A hidden (deleted) event (20261211180000): its club''s current owner and officers only. An invited event (20261211180000): a member of its club, a member of an invited club while its club is not hidden, or a platform admin. A members-only event (20261025100000): a member of its club or a platform admin. An Everyone event: an org-less event''s creator, or the club is not hidden, or the caller is a member, or the caller RSVP''d.';

grant execute on function public.event_visible(uuid, uuid, uuid) to anon, authenticated, service_role;

-- 9. event_checkin_self_as: who may check in at the door ------------------------------
-- Restated whole: 20261025100000's body with its event_audience_ok line
-- replaced by event_part_state's three answers: outside -> not_found (as
-- before; also a hidden event), kept_out -> unavailable (call 13, new),
-- ask -> ask_first (By request and not approved, new). Its inner comments
-- are left out (the connector drops them); the code is otherwise the same.
create or replace function public.event_checkin_self_as(p_user uuid, p_event_id uuid, p_code text, p_token text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_step    bigint := floor(extract(epoch from now()) / 30)::bigint;
  v_org     uuid;
  v_creator uuid;
  v_starts  timestamptz;
  v_ends    timestamptz;
  v_hidden  timestamptz;
  v_secret  bytea;
  v_hit     boolean := false;
  v_state   text;
  i         integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (p_code is null) = (p_token is null) then
    raise exception 'exactly one of p_code and p_token' using errcode = '22023';
  end if;
  if p_user is null then
    return 'not_found';
  end if;
  select e.org_id, e.creator_id, e.starts_at, e.ends_at, o.hidden_at
    into v_org, v_creator, v_starts, v_ends, v_hidden
    from public.events e
    left join public.orgs o on o.id = e.org_id
   where e.id = p_event_id;
  if not found then
    return 'not_found';
  end if;
  if v_org is not null and v_hidden is not null then
    return 'not_found';
  end if;
  v_state := public.event_part_state(p_event_id, p_user);
  if v_state = 'outside' then
    return 'not_found';
  end if;
  if v_state = 'kept_out' then
    return 'unavailable';
  end if;
  if v_state = 'ask' then
    return 'ask_first';
  end if;
  if v_org is null and v_creator is distinct from p_user
     and not exists (select 1 from public.rsvps r where r.event_id = p_event_id and r.user_id = p_user) then
    return 'not_found';
  end if;
  if exists (select 1 from public.account_restrictions r
              where r.user_id = p_user
                and r.lifted_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())) then
    return 'restricted';
  end if;
  if not exists (select 1 from public.users u
                  where u.id = p_user
                    and u.terms_accepted_at is not null
                    and u.age_attested_at is not null) then
    return 'terms_required';
  end if;
  if now() < v_starts - interval '1 hour' or now() > v_ends + interval '1 hour' then
    return 'outside_window';
  end if;
  select s.secret into v_secret from public.event_checkin_sessions s where s.event_id = p_event_id;
  if v_secret is null then
    return 'not_open';
  end if;
  if exists (select 1 from public.event_checkins c where c.event_id = p_event_id and c.user_id = p_user) then
    return 'already';
  end if;
  if p_code is not null then
    if p_code ~ '^[0-9]{4}$' then
      for i in 0..1 loop
        if exists (select 1 from public.event_checkin_derive(v_secret, p_event_id, v_step - i) d
                    where d.code = p_code) then
          v_hit := true;
          exit;
        end if;
      end loop;
    end if;
    if not v_hit then
      return 'wrong_code';
    end if;
  else
    if p_token ~ '^[A-Za-z0-9_-]{22}$' then
      for i in 0..3 loop
        if exists (select 1 from public.event_checkin_derive(v_secret, p_event_id, v_step - i) d
                    where d.token = p_token) then
          v_hit := true;
          exit;
        end if;
      end loop;
    end if;
    if not v_hit then
      return 'link_expired';
    end if;
  end if;
  insert into public.event_checkins (event_id, user_id)
  values (p_event_id, p_user)
  on conflict (event_id, user_id) do nothing;
  return 'checked_in';
end
$fn$;

comment on function public.event_checkin_self_as(uuid, uuid, text, text) is
  'Event check-in (20261019120000; members-only events 20261025100000; By request, invited clubs, calls 13 and 14: 20261211180000): SERVICE ROLE ONLY (anon and authenticated get 42501; the route''s eventCheckin limiter bounds guessing). Exactly one of p_code (4 digits, this step or the one before) or p_token (22 chars, this step or the three before), else 22023. event_part_state decides who: outside -> not_found, kept_out -> unavailable, ask -> ask_first. Answers checked_in | already | wrong_code | link_expired | not_open | outside_window | not_found | unavailable | ask_first | restricted | terms_required.';

-- 10. chat_create_event_card: only Everyone events on the Board, no hidden event -----
-- Restated whole: 20261025100000's body with two changes: P0C23 also when
-- the event is hidden (one hidden while under way still has ends_at > now()),
-- and P0C27 for any event that is not Everyone (invited events too).
create or replace function public.chat_create_event_card(
  p_channel uuid, p_user uuid, p_event uuid, p_note text, p_content text
) returns uuid
language plpgsql volatile security definer
set search_path to '' set timezone to 'UTC'
as $$
declare
  v_msg     uuid;
  v_org     uuid;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_content text := btrim(coalesce(p_content, ''));
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_channel is null or p_user is null or p_event is null
     or (v_note is not null and char_length(v_note) > 200)
     or char_length(v_content) not between 1 and 300 then
    raise exception 'chat-cards: bad shape' using errcode = 'P0C22';
  end if;
  if not coalesce(public.can_post_org_channel(p_channel, p_user, null), false) then
    raise exception 'chat-cards: not allowed to post here' using errcode = 'P0C21';
  end if;
  select c.org_id into v_org from public.channels c where c.id = p_channel;
  if v_org is null or not exists (
       select 1 from public.events e
        where e.id = p_event and e.org_id = v_org and e.ends_at > now() and e.deleted_at is null) then
    raise exception 'chat-cards: event not found' using errcode = 'P0C23';
  end if;
  if exists (select 1 from public.channels c, public.events e
              where c.id = p_channel and c.kind = 'board'
                and e.id = p_event and e.visibility <> 'everyone') then
    raise exception 'chat-cards: a members-only or invited event can''t go on the Board' using errcode = 'P0C27';
  end if;
  insert into public.messages (channel_id, user_id, content, kind, card_event_id)
  values (p_channel, p_user, v_content, 'event_card', p_event) returning id into v_msg;
  insert into public.chat_event_cards (message_id, note) values (v_msg, v_note);
  return v_msg;
end $$;

comment on function public.chat_create_event_card(uuid,uuid,uuid,text,text) is
  'Writes an Event card (wave-2 contract 3.4): the messages row (kind event_card, card_event_id = the event, content = the fallback text) and its chat_event_cards row with the note, as the table owner. Raises 42501 (anon or authenticated), P0C22 (a bad shape), P0C21 (cannot post here), P0C23 (the event is missing, belongs to another club, has no club, has ended, or was hidden after delete, 20261211180000), P0C27 (a members-only or invited event in a Board room, 20261025100000 / 20261211180000). Does not check consent, publish or restriction: the route does.';

-- 11. event_request_ask: SERVICE ROLE ONLY ----------------------------------------------
-- The PUT /api/events/[id]/request route's one call. Campus and the
-- unchecked-club line stay in the route (they need the viewer's session).
-- Two taps at once: the insert is ON CONFLICT DO NOTHING, then the row is read.
create or replace function public.event_request_ask(p_user uuid, p_event_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org    uuid;
  v_ends   timestamptz;
  v_hidden timestamptz;
  v_state  text;
  v_status text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_user is null or p_event_id is null then
    return 'not_found';
  end if;
  select e.org_id, e.ends_at, o.hidden_at into v_org, v_ends, v_hidden
    from public.events e
    left join public.orgs o on o.id = e.org_id
   where e.id = p_event_id;
  if not found or (v_org is not null and v_hidden is not null) then
    return 'not_found';
  end if;
  v_state := public.event_part_state(p_event_id, p_user);
  if v_state = 'outside' then
    return 'not_found';
  end if;
  if v_state = 'kept_out' then
    return 'unavailable';
  end if;
  select q.status into v_status from public.event_requests q
   where q.event_id = p_event_id and q.user_id = p_user;
  if v_state = 'ok' and v_status is null then
    return 'not_needed';
  end if;
  if v_ends <= now() then
    return 'ended';
  end if;
  if exists (select 1 from public.account_restrictions r
              where r.user_id = p_user
                and r.lifted_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())) then
    return 'restricted';
  end if;
  if not exists (select 1 from public.users u
                  where u.id = p_user
                    and u.terms_accepted_at is not null
                    and u.age_attested_at is not null) then
    return 'terms_required';
  end if;
  if v_status is null then
    insert into public.event_requests (event_id, user_id, status)
    values (p_event_id, p_user, 'pending')
    on conflict (event_id, user_id) do nothing
    returning status into v_status;
    if v_status is not null then
      return 'asked';
    end if;
    select q.status into v_status from public.event_requests q
     where q.event_id = p_event_id and q.user_id = p_user;
  end if;
  return case v_status when 'pending' then 'already' else coalesce(v_status, 'not_found') end;
end
$$;

comment on function public.event_request_ask(uuid, uuid) is
  'Ask to go to a By request event (20261211180000). SERVICE ROLE ONLY (anon and authenticated get 42501). Answers asked | already (a request waits) | approved | declined | not_needed (the event is open to p_user, e.g. an open event or a member of its club) | not_found (no such event, its club hidden, or p_user can''t see it) | unavailable (call 13) | ended | restricted | terms_required. Writes one pending row; never a notice (the route does).';

revoke all on function public.event_request_ask(uuid, uuid) from public;
grant execute on function public.event_request_ask(uuid, uuid) to anon, authenticated, service_role;

-- 12. event_request_resolve: SERVICE ROLE ONLY ----------------------------------------
-- POST /api/events/[id]/requests/[userId]. Each answer is ONE conditional
-- UPDATE, so two officers answering at once make one RSVP and one notice.
-- Approve: from pending or declined; it re-checks the officer, the club, the
-- pair, the event and the asker (read as if approved: ask is fine, outside
-- and kept_out are not), then writes Going. Decline: only from pending.
create or replace function public.event_request_resolve(p_officer uuid, p_event_id uuid, p_user uuid, p_action text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org     uuid;
  v_ends    timestamptz;
  v_deleted timestamptz;
  v_hidden  timestamptz;
  v_state   text;
  v_hit     integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('approve', 'decline') then
    raise exception 'p_action must be approve or decline' using errcode = '22023';
  end if;
  if p_officer is null or p_event_id is null or p_user is null then
    return 'not_found';
  end if;
  select e.org_id, e.ends_at, e.deleted_at, o.hidden_at into v_org, v_ends, v_deleted, v_hidden
    from public.events e
    left join public.orgs o on o.id = e.org_id
   where e.id = p_event_id;
  if not found then
    return 'not_found';
  end if;
  if v_org is null or not exists (select 1 from public.org_members m
                                   where m.org_id = v_org and m.user_id = p_officer
                                     and m.role in ('owner', 'admin')) then
    return 'forbidden';
  end if;
  if exists (select 1 from public.account_restrictions r
              where r.user_id = p_officer
                and r.lifted_at is null
                and r.starts_at <= now()
                and (r.ends_at is null or r.ends_at > now())) then
    return 'restricted';
  end if;
  if v_deleted is not null
     or exists (select 1 from public.blocks b
                 where (b.blocker_id = p_officer and b.blocked_id = p_user)
                    or (b.blocker_id = p_user and b.blocked_id = p_officer))
     or not exists (select 1 from public.event_requests q
                     where q.event_id = p_event_id and q.user_id = p_user) then
    return 'not_found';
  end if;
  if v_ends <= now() then
    return 'ended';
  end if;
  if p_action = 'decline' then
    update public.event_requests q
       set status = 'declined', resolved_at = now()
     where q.event_id = p_event_id and q.user_id = p_user and q.status = 'pending';
    get diagnostics v_hit = row_count;
    return case when v_hit = 0 then 'not_pending' else 'declined' end;
  end if;
  if not exists (select 1 from public.event_requests q
                  where q.event_id = p_event_id and q.user_id = p_user and q.status in ('pending', 'declined')) then
    return 'not_pending';
  end if;
  v_state := public.event_part_state(p_event_id, p_user);
  if v_hidden is not null or v_state in ('outside', 'kept_out') then
    return 'unavailable';
  end if;
  update public.event_requests q
     set status = 'approved', resolved_at = now()
   where q.event_id = p_event_id and q.user_id = p_user and q.status in ('pending', 'declined');
  get diagnostics v_hit = row_count;
  if v_hit = 0 then
    return 'not_pending';
  end if;
  insert into public.rsvps (event_id, user_id, status)
  values (p_event_id, p_user, 'going')
  on conflict (event_id, user_id) do update set status = 'going';
  return 'approved';
end
$$;

comment on function public.event_request_resolve(uuid, uuid, uuid, text) is
  'An officer answers a request to go (20261211180000). SERVICE ROLE ONLY (42501 otherwise); p_action approve | decline (else 22023). Answers approved (the row approved and a Going RSVP written) | declined | not_found (no row, the event missing or hidden, or a block either way between the officer and the asker) | not_pending (already answered; approve also takes a declined row) | ended | unavailable (the club hidden, or the asker can''t take part now: outside or kept out) | forbidden (p_officer is not a current owner or officer of the event''s club) | restricted (p_officer is restricted). Never a notice: the route writes event_request_approved.';

revoke all on function public.event_request_resolve(uuid, uuid, uuid, text) from public;
grant execute on function public.event_request_resolve(uuid, uuid, uuid, text) to anon, authenticated, service_role;

-- 13. event_prune_audience: SERVICE ROLE ONLY ----------------------------------------
-- PATCH /api/events/[id] after a narrowing (everyone -> members / invited,
-- an invite list that shrinks). For an event that has not ended and is not
-- hidden: RSVPs of people who can no longer take part, and requests of
-- people now outside or kept out. Never called by a trigger.
create or replace function public.event_prune_audience(p_event_id uuid, p_user uuid default null)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_rsvps    integer := 0;
  v_requests integer := 0;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_event_id is null or not exists (select 1 from public.events e
                                        where e.id = p_event_id and e.ends_at > now() and e.deleted_at is null) then
    return 0;
  end if;
  delete from public.rsvps r
   where r.event_id = p_event_id
     and (p_user is null or r.user_id = p_user)
     and public.event_part_state(p_event_id, r.user_id) <> 'ok';
  get diagnostics v_rsvps = row_count;
  delete from public.event_requests q
   where q.event_id = p_event_id
     and (p_user is null or q.user_id = p_user)
     and public.event_part_state(p_event_id, q.user_id) in ('outside', 'kept_out');
  get diagnostics v_requests = row_count;
  return v_rsvps + v_requests;
end
$$;

comment on function public.event_prune_audience(uuid, uuid) is
  'After an officer narrows who can see an event (20261211180000): for one event that has not ended and is not hidden, deletes the RSVPs of people (all, or only p_user) whose event_part_state is not ok, and the requests of people now outside or kept out. Returns how many rows went. SERVICE ROLE ONLY (42501 otherwise). Never called by a trigger.';

revoke all on function public.event_prune_audience(uuid, uuid) from public;
grant execute on function public.event_prune_audience(uuid, uuid) to anon, authenticated, service_role;

-- 14. TRIGGERS: inline SQL only (never event_part_state: the role trap above) -------
-- Hidden (deleted) events are left alone everywhere: their RSVPs stay (call 14).

-- 14a. A removal (recordOrgRemoval UPSERTs, so INSERT or UPDATE) drops the
-- person's requests for the club's upcoming events. Their RSVPs already go
-- in org_members_drop_club_access.
create or replace function public.org_removals_drop_event_requests()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.event_requests q
   using public.events e
   where e.id = q.event_id
     and e.org_id = new.org_id
     and e.ends_at > now()
     and e.deleted_at is null
     and q.user_id = new.user_id;
  return null;
end
$$;

comment on function public.org_removals_drop_event_requests() is
  'Call 13 (20261211180000): AFTER INSERT OR UPDATE on org_removals. Deletes the removed person''s requests to go to the club''s events that have not ended and are not hidden. SECURITY DEFINER; inline SQL only.';

drop trigger if exists org_removals_drop_event_requests on public.org_removals;
create trigger org_removals_drop_event_requests
  after insert or update on public.org_removals
  for each row execute function public.org_removals_drop_event_requests();

-- 14b. Leaving a club, or being taken out of one (fires after
-- org_members_drop_club_access: same event, name order).
--  (a) Invited events that have not ended: the ex-member's RSVPs and
--      requests go where they have no path left (not in the host club, not
--      in any invited club). Covers leaving the host, leaving or removal
--      from an invited club, and an invited club deleted (its members'
--      rows go here while the event_invited_clubs rows still name it).
--  (b) By request events of the club left: a Going or Interested holder who
--      left of their own accord (no org_removals row) keeps Going through a
--      stored approval. Skipped when the club or the account is being
--      deleted (an insert could fail its foreign key and block the delete).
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
  insert into public.event_requests as q (event_id, user_id, status, resolved_at)
  select r.event_id, old.user_id, 'approved', now()
    from public.rsvps r
    join public.events e on e.id = r.event_id
   where r.user_id = old.user_id
     and r.status in ('going', 'maybe')
     and e.org_id = old.org_id
     and e.admission = 'request'
     and e.ends_at > now()
     and e.deleted_at is null
  on conflict (event_id, user_id) do update
    set status = 'approved', resolved_at = coalesce(q.resolved_at, now());
  return null;
end
$$;

comment on function public.org_members_event_access_on_leave() is
  '20261211180000: AFTER DELETE on org_members. (a) Drops the ex-member''s RSVPs and requests on invited events that have not ended where they are no longer in the host club or any invited club. (b) On a voluntary leave, stores an approval for each By request event of that club they hold Going or Interested on, so they stay Going. Skips (b) while the club is being deleted; does nothing while the account is. SECURITY DEFINER; inline SQL only.';

drop trigger if exists org_members_event_access_on_leave on public.org_members;
create trigger org_members_event_access_on_leave
  after delete on public.org_members
  for each row execute function public.org_members_event_access_on_leave();

-- 14c. open -> By request: everyone already Going or Interested who is not a
-- member of the club gets a stored approval, inside the PATCH's own UPDATE
-- (one transaction: nobody going is dropped, and no RSVP slips in between).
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
  on conflict (event_id, user_id) do nothing;
  return null;
end
$$;

comment on function public.events_admission_grandfather() is
  '20261211180000: AFTER UPDATE OF admission on events, when it goes from open to request. Stores an approval for every Going or Interested holder who is not a member of the club, so they stay Going. SECURITY DEFINER; inline SQL only.';

drop trigger if exists events_admission_grandfather on public.events;
create trigger events_admission_grandfather
  after update of admission on public.events
  for each row
  when (old.admission = 'open' and new.admission = 'request')
  execute function public.events_admission_grandfather();

-- 14d. A block by a club's owner or one of its current officers (one-way,
-- the SQL twin of loadOrgBlocks().blockedByOfficer): the blocked person's
-- RSVPs and requests for that club's upcoming events go. Never when the
-- blocked person runs that club too. Unblocking brings nothing back.
create or replace function public.blocks_drop_club_event_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.rsvps r
   using public.events e, public.orgs o
   where e.id = r.event_id
     and o.id = e.org_id
     and r.user_id = new.blocked_id
     and e.ends_at > now()
     and e.deleted_at is null
     and (o.owner_id = new.blocker_id
          or exists (select 1 from public.org_members m
                      where m.org_id = o.id and m.user_id = new.blocker_id and m.role in ('owner', 'admin')))
     and not exists (select 1 from public.org_members m
                      where m.org_id = o.id and m.user_id = new.blocked_id and m.role in ('owner', 'admin'));
  delete from public.event_requests q
   using public.events e, public.orgs o
   where e.id = q.event_id
     and o.id = e.org_id
     and q.user_id = new.blocked_id
     and e.ends_at > now()
     and e.deleted_at is null
     and (o.owner_id = new.blocker_id
          or exists (select 1 from public.org_members m
                      where m.org_id = o.id and m.user_id = new.blocker_id and m.role in ('owner', 'admin')))
     and not exists (select 1 from public.org_members m
                      where m.org_id = o.id and m.user_id = new.blocked_id and m.role in ('owner', 'admin'));
  return null;
end
$$;

comment on function public.blocks_drop_club_event_access() is
  'Call 13 (20261211180000): AFTER INSERT on blocks. When the blocker owns a club or is one of its current owners or officers, and the blocked person runs no part of that club, deletes the blocked person''s RSVPs and requests for that club''s events that have not ended and are not hidden. Unblocking brings nothing back. SECURITY DEFINER (a block is written on the cookie client); inline SQL only.';

drop trigger if exists blocks_drop_club_event_access on public.blocks;
create trigger blocks_drop_club_event_access
  after insert on public.blocks
  for each row execute function public.blocks_drop_club_event_access();

-- 15. POST-CHECK inside the transaction: any miss aborts the whole file --------------
do $$
declare
  got text;
  bad text := '';
  r record;
  rsvp_check constant text := '((auth.uid() = user_id) AND (NOT is_restricted_now()) AND rsvp_on_home_campus(event_id) AND event_org_visible(event_id) AND event_audience_ok(event_id, auth.uid()))';
begin
  for r in
    select * from (values
      ('admission', 'text not null default ''open''::text'),
      ('deleted_at', 'timestamp with time zone')) as t (col, want)
  loop
    select format('%s%s%s', format_type(a.atttypid, a.atttypmod),
                  case when a.attnotnull then ' not null' else '' end,
                  coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''))
      into got
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = 'public.events'::regclass and a.attname = r.col and not a.attisdropped;
    if got is distinct from r.want then
      bad := bad || format(' events.%s reads "%s";', r.col, coalesce(got, '(missing)'));
    end if;
  end loop;

  for r in
    select * from (values
      ('public.events', 'events_admission_check', 'CHECK ((admission = ANY (ARRAY[''open''::text, ''request''::text])))'),
      ('public.events', 'events_visibility_check', 'CHECK ((visibility = ANY (ARRAY[''everyone''::text, ''members''::text, ''invited''::text])))'),
      ('public.events', 'events_modes_shape', 'CHECK ((((visibility <> ''members''::text) OR (admission = ''open''::text)) AND ((org_id IS NOT NULL) OR ((visibility = ''everyone''::text) AND (admission = ''open''::text)))))'),
      ('public.event_requests', 'event_requests_status_check', 'CHECK ((status = ANY (ARRAY[''pending''::text, ''approved''::text, ''declined''::text])))'),
      ('public.event_requests', 'event_requests_resolved_shape', 'CHECK (((status = ''pending''::text) = (resolved_at IS NULL)))'),
      ('public.notifications', 'notifications_type_check', 'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text, ''event_request''::text, ''event_request_approved''::text])))'),
      ('public.notifications', 'notifications_notice_kinds_shape', 'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''event_request''::text, ''event_request_approved''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text, ''event_request''::text, ''event_request_approved''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL))))')
    ) as t (tbl, con, want)
  loop
    select pg_get_constraintdef(c.oid) || case when c.convalidated then '' else ' (not validated)' end
      into got from pg_constraint c
     where c.conrelid = r.tbl::regclass and c.conname = r.con;
    if got is distinct from r.want then
      bad := bad || format(' %s reads "%s";', r.con, coalesce(got, '(missing)'));
    end if;
  end loop;

  -- Every body this file writes: its md5, SECURITY DEFINER, search_path '',
  -- its volatility; the callable ones revoke-public + the three API roles.
  for r in
    select * from (values
      ('public.event_part_state(uuid,uuid)',                      'b27fe01412efbed40bc4e9b07f07df04', 's', true),
      ('public.event_audience_ok(uuid,uuid)',                     'e99e18e6adfefbc6af4875d2fe1015a7', 's', true),
      ('public.event_has_checkins(uuid)',                         '097c413f4851b93bef56323d78b1b6fc', 's', true),
      ('public.event_visible(uuid,uuid,uuid)',                    'd217d53d845caa9bc909c89e54b49790', 's', false),
      ('public.event_checkin_self_as(uuid,uuid,text,text)',       'bc967dfed6e614d6c8173bd213bb709e', 'v', false),
      ('public.chat_create_event_card(uuid,uuid,uuid,text,text)', 'abbd7b905599163d32acdb3967c952ee', 'v', false),
      ('public.event_request_ask(uuid,uuid)',                     '51595c864fd7957cb182bfdc64e894e1', 'v', true),
      ('public.event_request_resolve(uuid,uuid,uuid,text)',       '0354124687a544480e938ba45220f3cf', 'v', true),
      ('public.event_prune_audience(uuid,uuid)',                  'e0317128c104890a7226e1c96bbebc4f', 'v', true),
      ('public.org_removals_drop_event_requests()',               'c8519594829ff22532cad0efb0a6b8df', 'v', false),
      ('public.org_members_event_access_on_leave()',              'b236be19a1a4e36de8036bb8c287a52a', 'v', false),
      ('public.events_admission_grandfather()',                   'd01efa727414cf3bb1a4b5b3ac5b66df', 'v', false),
      ('public.blocks_drop_club_event_access()',                  '666b05cbca591ab08831c7d82b788882', 'v', false)
    ) as t (sig, want_md5, want_vol, grants)
  loop
    select format('%s|%s|%s|%s', md5(p.prosrc), p.prosecdef, p.provolatile,
                  'search_path=""' = any (coalesce(p.proconfig, '{}'::text[])))
      into got
      from pg_proc p where p.oid = to_regprocedure(r.sig);
    if got is distinct from format('%s|t|%s|t', r.want_md5, r.want_vol) then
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

  -- The four triggers, enabled, on the right tables.
  if (select count(*) from pg_trigger t
       where not t.tgisinternal and t.tgenabled = 'O'
         and (t.tgrelid, t.tgname) in (('public.org_removals'::regclass, 'org_removals_drop_event_requests'),
                                       ('public.org_members'::regclass, 'org_members_event_access_on_leave'),
                                       ('public.events'::regclass, 'events_admission_grandfather'),
                                       ('public.blocks'::regclass, 'blocks_drop_club_event_access'))) <> 4 then
    bad := bad || ' a new trigger is missing or disabled;';
  end if;

  -- Grants are the boundary. event_requests: a signed-in person reads four
  -- columns of their own rows, writes nothing; event_invited_clubs: server only.
  if not (select relrowsecurity from pg_class where oid = 'public.event_requests'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.event_invited_clubs'::regclass) then
    bad := bad || ' row level security is off on a new table;';
  end if;
  if has_table_privilege('anon', 'public.event_requests', 'SELECT')
     or has_any_column_privilege('anon', 'public.event_requests', 'SELECT')
     or has_table_privilege('authenticated', 'public.event_requests', 'SELECT')
     or has_table_privilege('authenticated', 'public.event_requests', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.event_requests', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.event_requests', 'UPDATE')
     or has_table_privilege('authenticated', 'public.event_requests', 'DELETE')
     or has_column_privilege('authenticated', 'public.event_requests', 'resolved_at', 'SELECT')
     or not has_column_privilege('authenticated', 'public.event_requests', 'event_id', 'SELECT')
     or not has_column_privilege('authenticated', 'public.event_requests', 'user_id', 'SELECT')
     or not has_column_privilege('authenticated', 'public.event_requests', 'status', 'SELECT')
     or not has_column_privilege('authenticated', 'public.event_requests', 'asked_at', 'SELECT') then
    bad := bad || ' event_requests browser grants are not select (event_id, user_id, status, asked_at) only;';
  end if;
  if has_any_column_privilege('anon', 'public.event_invited_clubs', 'SELECT')
     or has_any_column_privilege('authenticated', 'public.event_invited_clubs', 'SELECT')
     or has_table_privilege('anon', 'public.event_invited_clubs', 'INSERT')
     or has_table_privilege('authenticated', 'public.event_invited_clubs', 'INSERT')
     or has_any_column_privilege('authenticated', 'public.event_invited_clubs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.event_invited_clubs', 'DELETE') then
    bad := bad || ' a browser role holds a grant on event_invited_clubs;';
  end if;
  if not has_table_privilege('service_role', 'public.event_requests', 'SELECT, INSERT, UPDATE, DELETE')
     or not has_table_privilege('service_role', 'public.event_invited_clubs', 'SELECT, INSERT, DELETE')
     or has_table_privilege('service_role', 'public.event_invited_clubs', 'UPDATE') then
    bad := bad || ' the service role grants on the new tables are not as written;';
  end if;
  select string_agg(policyname || ':' || cmd || ':' || array_to_string(roles, ',') || ':' || replace(coalesce(qual, ''), 'public.', ''), ' | ')
    into got from pg_policies where schemaname = 'public' and tablename in ('event_requests', 'event_invited_clubs');
  if got is distinct from 'event_requests_select_own:SELECT:authenticated:(user_id = ( SELECT auth.uid() AS uid))' then
    bad := bad || format(' the new tables'' policies read "%s";', coalesce(got, '(none)'));
  end if;
  if exists (select 1 from pg_publication_tables
              where schemaname = 'public' and tablename in ('event_requests', 'event_invited_clubs')) then
    bad := bad || ' a new table is in a publication (realtime);';
  end if;

  -- The policies: the DELETE one as written, the rsvps ones untouched.
  select replace(qual, 'public.', '') into got from pg_policies
   where schemaname = 'public' and tablename = 'events' and policyname = 'events_delete_manager' and cmd = 'DELETE';
  if got is distinct from '(((org_id IS NULL) AND (auth.uid() = creator_id)) OR ((org_id IS NOT NULL) AND (NOT is_restricted_now()) AND (org_member_role(org_id, auth.uid()) = ANY (ARRAY[''owner''::text, ''admin''::text])) AND (deleted_at IS NULL) AND (ends_at > now()) AND (NOT event_has_checkins(id))))' then
    bad := bad || format(' events_delete_manager reads "%s";', coalesce(got, '(missing)'));
  end if;
  for r in select policyname, with_check from pg_policies
            where schemaname = 'public' and tablename = 'rsvps' and policyname in ('rsvps_insert_own', 'rsvps_update_own')
  loop
    if replace(r.with_check, 'public.', '') is distinct from rsvp_check then
      bad := bad || format(' %s changed;', r.policyname);
    end if;
  end loop;
  if has_table_privilege('anon', 'public.events', 'INSERT')
     or has_table_privilege('authenticated', 'public.events', 'INSERT')
     or has_any_column_privilege('anon', 'public.events', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.events', 'UPDATE') then
    bad := bad || ' a browser role can write events;';
  end if;

  if bad <> '' then
    raise exception 'event-requests post-check failed:%', bad;
  end if;
  raise notice 'event-requests: post-check ok';
end $$;

-- 16. -------------------------------------------------------------------------------
notify pgrst, 'reload schema';

commit;

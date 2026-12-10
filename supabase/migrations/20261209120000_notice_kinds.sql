-- ---------------------------------------------------------------------------
-- 20261209120000_notice_kinds.sql
--
-- PLAIN ENGLISH
-- Notifications for "literally everything" (Franky, Dec 9, 2026). Nine new
-- kinds of notice, one new column and two indexes, all on notifications:
--   org_role_given      "<club> made you an officer"        (to the new officer)
--   org_verified        "Vibe verified <club>"              (to the owner and officers)
--   org_verify_asked    "<club> asked to be verified"       (to the founders)
--   event_changed       a new day, time or place            (to whoever RSVP'd; always on)
--   event_new           "<club> added <event>"              (to members, and followers for Everyone events)
--   board_post          "<club> posted on the Board"        (to members)
--   event_reminder_day  the day before an event you're going to
--   event_reminder_hour the hour before
--   repost              "<name> reposted your post"
-- Every kind but repost is FROM THE CLUB (or Vibe): actor_id stays NOT NULL
-- (the officer, the admin, or the event's creator for a reminder) and the
-- readers never show it (src/lib/push/event-notice.ts CLUB_NOTICE_TYPES).
-- The reminders' scheduler is NOT built yet: this file only lets the rows in.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT, catalog reads and one count: notifications and events
--      exist; the type CHECK reads EXACTLY as 20261024100000 left it, or as
--      this file makes it (a second run); event_id is absent or already this
--      file's; no row holds a type outside the new list; the browser roles
--      still can't INSERT or UPDATE a notification (T2, 20260922120000).
--   2. notifications.event_id uuid NULL, references events(id) ON DELETE
--      CASCADE (a deleted event takes its notices with it; a CANCELLED event
--      keeps using event_title / event_starts_at, as since 20260930100000),
--      and a partial index on it so that cascade never scans the table.
--   3. notifications_type_check: the 9 values of 20261024100000, same order,
--      + the 9 above. Dropped and added in one transaction.
--   4. notifications_notice_kinds_shape: an event kind names its event, a
--      club kind its club, a repost its post.
--   5. notifications_event_reminder_once: a UNIQUE partial index on
--      (user_id, event_id, type) for the two reminder kinds, so a scheduler
--      that runs twice can't remind anyone twice.
--   5b. moderation_actions_action_check gains 'org_handle_change' (a founder
--      renames a club's handle: src/app/api/admin/orgs/[slug]/handle). Only
--      when the CHECK reads EXACTLY as 20261003100000 left it (21 values),
--      or already as this file makes it; anything else stops the file.
--   6. POST-CHECK in the transaction: every definition reads as written, the
--      grants are as T2 left them, and BY BEHAVIOUR in a subtransaction that
--      rolls itself back: a reminder inserts once and is refused the second
--      time; one without event_id and a board_post without org_id are
--      refused; a follow still inserts.
--   7. notify pgrst (the new column is read over REST).
--
-- event_title / event_starts_at now also hold the event kinds' copy of the
-- event (an event_changed row: the NEW start), written by
-- src/lib/notify/insert-notice.ts. The 120-character CHECK still applies.
--
-- NO GRANT, NO REVOKE, NO POLICY. authenticated reads its own rows (event_id
-- included), deletes them and marks them read (UPDATE on read_at only); only
-- the service role writes. The PRE-FLIGHT refuses a database where that
-- isn't so.
--
-- PUSH. trg_push_on_notification (20260924120000) queues every type except
-- 'connection'. Before the new push code serves, those rows end as
-- "unknown_kind"; after, src/lib/push/dispatch.ts re-checks each at send time.
--
-- SAFE TO RUN AGAIN, inside a transaction or as plain statements (the
-- connector's apply_migration runs the body without begin/commit). LOCK:
-- ACCESS EXCLUSIVE on notifications while the CHECKs scan every row and the
-- indexes build (milliseconds at today's size), SHARE ROW EXCLUSIVE on events
-- for the foreign key. lock_timeout 5s fails the file whole instead of
-- queueing behind a long read. Run it again.
--
-- LIVE STATE: local stack only (supabase_db_vibe, Dec 9, 2026). Production
-- was NOT read or touched. The PRE-FLIGHT refuses a drifted catalog.
--
-- PRE-FLIGHT (read-only, on production, before applying; catalog and counts
-- only, never a person's row). Expected answers in brackets.
--   1. The CHECK today [the 9-value list, ending 'org_join_request'::text]:
--     select pg_get_constraintdef(oid) from pg_constraint
--      where conrelid = 'public.notifications'::regclass
--        and conname = 'notifications_type_check';
--   2. Rows by type (a count per type) [only the 9 known types]:
--     select type, count(*) from public.notifications group by type order by type;
--   3. Who may write notifications [anon f|f, authenticated f|f]:
--     select r, has_table_privilege(r, 'public.notifications', 'insert'),
--            has_table_privilege(r, 'public.notifications', 'update')
--       from (values ('anon'), ('authenticated')) as v (r);
--   4. No event_id yet [0 rows]:
--     select 1 from information_schema.columns
--      where table_schema = 'public' and table_name = 'notifications' and column_name = 'event_id';
--
-- HOW TO APPLY. Locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261209120000_notice_kinds.sql
-- On production only the main session applies it, after Franky says yes,
-- with the connector's apply_migration (the body between begin and commit),
-- then renames the connector's auto-timestamp row in
-- supabase_migrations.schema_migrations to '20261209120000' / 'notice_kinds'.
-- Never `supabase db push`.
--
-- DEPLOY ORDER: MIGRATE, CHECK, THEN MERGE. Code before this file: every new
-- insert is refused (23514 on the type CHECK); insert-notice.ts logs it and
-- answers { ok: false, reason: "schema_behind" }, and the action that caused
-- it still succeeds. Old code never writes or reads the new kinds or column.
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. The CHECK [the 18-value list, ending 'repost'::text]: PRE-FLIGHT 1.
--   2. The column [event_id | uuid | YES]:
--     select column_name, data_type, is_nullable from information_schema.columns
--      where table_schema = 'public' and table_name = 'notifications' and column_name = 'event_id';
--   3. The indexes [both, the second UNIQUE]:
--     select indexname, indexdef from pg_indexes
--      where tablename = 'notifications'
--        and indexname in ('idx_notifications_event', 'notifications_event_reminder_once');
--   4. Grants unchanged: PRE-FLIGHT 3.
--   5. The moderation CHECK [the 22-value list, ending 'org_handle_change'::text]:
--     select pg_get_constraintdef(oid) from pg_constraint
--      where conname = 'moderation_actions_action_check';
--
-- ROLLBACK (deletes every notice of the nine new kinds; nothing else):
--   begin;
--   delete from public.notifications
--    where type in ('org_role_given', 'org_verified', 'org_verify_asked', 'event_changed',
--                   'event_new', 'board_post', 'event_reminder_day', 'event_reminder_hour', 'repost');
--   drop index if exists public.notifications_event_reminder_once;
--   alter table public.notifications drop constraint if exists notifications_notice_kinds_shape;
--   alter table public.notifications drop constraint notifications_type_check;
--   alter table public.notifications add constraint notifications_type_check
--     check (type in ('follow', 'connection', 'like', 'comment', 'mention', 'org_invite',
--                     'org_request_approved', 'event_cancelled', 'org_join_request'));
--   drop index if exists public.idx_notifications_event;
--   delete from public.moderation_actions where action = 'org_handle_change';
--   alter table public.moderation_actions drop constraint moderation_actions_action_check;
--   alter table public.moderation_actions add constraint moderation_actions_action_check
--     check (action = any (array['report_dismiss', 'report_action', 'post_remove', 'post_restore',
--       'comment_remove', 'comment_restore', 'message_remove', 'message_restore', 'org_hide',
--       'org_unhide', 'org_verify', 'org_unverify', 'user_suspend', 'user_ban', 'user_lift',
--       'image_remove', 'image_restore',
--       'waitlist_invite', 'waitlist_add', 'waitlist_remove', 'waitlist_reveal']));
--   alter table public.notifications drop column if exists event_id;
--   delete from supabase_migrations.schema_migrations where version = '20261209120000';
--   notify pgrst, 'reload schema';
--   commit;
--   With the new code live, inserts are refused again and logged; the actions
--   that cause them carry on.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  got text;
  bad text;
  col record;
begin
  if to_regclass('public.notifications') is null or to_regclass('public.events') is null then
    raise exception 'notice-kinds: public.notifications or public.events is missing';
  end if;

  select pg_get_constraintdef(oid) into got
    from pg_constraint
   where conrelid = 'public.notifications'::regclass
     and conname = 'notifications_type_check';
  if got is distinct from
       'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text])))'
     and got is distinct from
       'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text])))'
  then
    raise exception 'notice-kinds: notifications_type_check drifted: %; re-read it first',
      coalesce(got, '(missing)');
  end if;

  select data_type, is_nullable into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'notifications' and column_name = 'event_id';
  if found and (col.data_type <> 'uuid' or col.is_nullable <> 'YES') then
    raise exception 'notice-kinds: notifications.event_id exists as % (nullable %), not this file''s',
      col.data_type, col.is_nullable;
  end if;

  select string_agg(distinct type, ', ') into bad
    from public.notifications
   where type not in ('follow', 'connection', 'like', 'comment', 'mention',
                      'org_invite', 'org_request_approved', 'event_cancelled',
                      'org_join_request', 'org_role_given', 'org_verified',
                      'org_verify_asked', 'event_changed', 'event_new', 'board_post',
                      'event_reminder_day', 'event_reminder_hour', 'repost');
  if bad is not null then
    raise exception 'notice-kinds: rows hold types outside the new list: %', bad;
  end if;

  if has_table_privilege('authenticated', 'public.notifications', 'INSERT')
     or has_table_privilege('authenticated', 'public.notifications', 'UPDATE')
     or has_table_privilege('anon', 'public.notifications', 'INSERT')
     or has_table_privilege('anon', 'public.notifications', 'UPDATE') then
    raise exception 'notice-kinds: a browser role can write notifications; ask why before widening the type list';
  end if;

  raise notice 'notice-kinds: pre-flight ok (%)',
    case when got like '%''repost''%' then 'already applied' else 'CHECK as 20261024100000 left it' end;
end $$;

-- 2. event_id and its index ---------------------------------------------------
alter table public.notifications
  add column if not exists event_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.notifications'::regclass
                    and conname = 'notifications_event_id_fkey') then
    alter table public.notifications
      add constraint notifications_event_id_fkey
      foreign key (event_id) references public.events (id) on delete cascade;
  end if;
end $$;

create index if not exists idx_notifications_event
  on public.notifications (event_id)
  where event_id is not null;

comment on column public.notifications.event_id is
  'The event an event_changed, event_new, event_reminder_day or event_reminder_hour notice is about (20261209120000). ON DELETE CASCADE. NULL for every other type, including event_cancelled (its event is gone; it keeps event_title and event_starts_at). Written by the service role only.';
comment on column public.notifications.event_title is
  'A copy of the event''s title, made when the notice was written: event_cancelled (20260930100000) and, since 20261209120000, event_changed, event_new and the two reminders. 1..120 characters, like events.title. NULL for every other type. Written by the service role only.';
comment on column public.notifications.event_starts_at is
  'A copy of when the event starts, made when the notice was written: event_cancelled, and since 20261209120000 the event kinds (event_changed: the NEW start). NULL for every other type. Written by the service role only.';

-- 3. THE WIDER TYPE CHECK: 20261024100000's 9 values, same order, + 9 --------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.notifications'::regclass
       and conname = 'notifications_type_check'
       and pg_get_constraintdef(oid) like '%''repost''::text%'
  ) then
    alter table public.notifications drop constraint notifications_type_check;
    alter table public.notifications
      add constraint notifications_type_check
      check (type in ('follow', 'connection', 'like', 'comment', 'mention',
                      'org_invite', 'org_request_approved', 'event_cancelled',
                      'org_join_request', 'org_role_given', 'org_verified',
                      'org_verify_asked', 'event_changed', 'event_new', 'board_post',
                      'event_reminder_day', 'event_reminder_hour', 'repost'));
  end if;
end $$;

comment on constraint notifications_type_check on public.notifications is
  'The notification types. 20261209120000 added org_role_given, org_verified, org_verify_asked, event_changed, event_new, board_post, event_reminder_day, event_reminder_hour and repost; all but repost are from a club (or Vibe) and never show their actor. Written by the service role only (src/lib/notify/insert-notice.ts).';

-- 4. WHAT EACH NEW KIND MUST NAME ---------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.notifications'::regclass
                    and conname = 'notifications_notice_kinds_shape') then
    alter table public.notifications
      add constraint notifications_notice_kinds_shape
      check (
        (type not in ('event_changed', 'event_new', 'event_reminder_day', 'event_reminder_hour')
           or event_id is not null)
        and (type not in ('org_role_given', 'org_verified', 'org_verify_asked', 'event_new', 'board_post')
           or org_id is not null)
        and (type <> 'repost' or post_id is not null)
      );
  end if;
end $$;

comment on constraint notifications_notice_kinds_shape on public.notifications is
  'An event kind (changed, new, the two reminders) names its event; a club kind (role given, verified, verify asked, new event, Board post) its club; a repost its post (20261209120000).';

-- 5. ONE REMINDER OF EACH KIND PER STUDENT PER EVENT --------------------------
create unique index if not exists notifications_event_reminder_once
  on public.notifications (user_id, event_id, type)
  where type in ('event_reminder_day', 'event_reminder_hour');

comment on index public.notifications_event_reminder_once is
  'One event_reminder_day and one event_reminder_hour per student per event, however often the scheduler runs (20261209120000).';

-- 5b. A FOUNDER'S HANDLE RENAME IS LOGGED -------------------------------------
-- moderation_actions_action_check: 20261003100000's 21 values + one. Any other
-- reading stops the file (someone widened it since; re-read it first).
do $$
declare
  got text;
begin
  select pg_get_constraintdef(c.oid) into got from pg_constraint c
   where c.conrelid = 'public.moderation_actions'::regclass
     and c.conname = 'moderation_actions_action_check';
  if got = 'CHECK ((action = ANY (ARRAY[''report_dismiss''::text, ''report_action''::text, ''post_remove''::text, ''post_restore''::text, ''comment_remove''::text, ''comment_restore''::text, ''message_remove''::text, ''message_restore''::text, ''org_hide''::text, ''org_unhide''::text, ''org_verify''::text, ''org_unverify''::text, ''user_suspend''::text, ''user_ban''::text, ''user_lift''::text, ''image_remove''::text, ''image_restore''::text, ''waitlist_invite''::text, ''waitlist_add''::text, ''waitlist_remove''::text, ''waitlist_reveal''::text, ''org_handle_change''::text])))' then
    return;
  end if;
  if got is distinct from 'CHECK ((action = ANY (ARRAY[''report_dismiss''::text, ''report_action''::text, ''post_remove''::text, ''post_restore''::text, ''comment_remove''::text, ''comment_restore''::text, ''message_remove''::text, ''message_restore''::text, ''org_hide''::text, ''org_unhide''::text, ''org_verify''::text, ''org_unverify''::text, ''user_suspend''::text, ''user_ban''::text, ''user_lift''::text, ''image_remove''::text, ''image_restore''::text, ''waitlist_invite''::text, ''waitlist_add''::text, ''waitlist_remove''::text, ''waitlist_reveal''::text])))' then
    raise exception 'notice-kinds: moderation_actions_action_check drifted: %; re-read it first',
      coalesce(got, '(missing)');
  end if;
  alter table public.moderation_actions drop constraint moderation_actions_action_check;
  alter table public.moderation_actions add constraint moderation_actions_action_check
    check (action = any (array['report_dismiss', 'report_action', 'post_remove', 'post_restore',
      'comment_remove', 'comment_restore', 'message_remove', 'message_restore', 'org_hide',
      'org_unhide', 'org_verify', 'org_unverify', 'user_suspend', 'user_ban', 'user_lift',
      'image_remove', 'image_restore',
      'waitlist_invite', 'waitlist_add', 'waitlist_remove', 'waitlist_reveal',
      'org_handle_change']));
end $$;

-- 6. POST-CHECK inside the transaction: any miss aborts the whole file --------
do $$
declare
  got   text;
  bad   text := '';
  uid   uuid;
  oid_  uuid;
  eid   uuid;
  state text;
begin
  select pg_get_constraintdef(c.oid) || case when c.convalidated then '' else ' (not validated)' end
    into got from pg_constraint c
   where c.conrelid = 'public.notifications'::regclass and c.conname = 'notifications_type_check';
  if got is distinct from
     'CHECK ((type = ANY (ARRAY[''follow''::text, ''connection''::text, ''like''::text, ''comment''::text, ''mention''::text, ''org_invite''::text, ''org_request_approved''::text, ''event_cancelled''::text, ''org_join_request''::text, ''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_changed''::text, ''event_new''::text, ''board_post''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text, ''repost''::text])))'
  then
    bad := bad || format(' notifications_type_check reads "%s";', coalesce(got, '(missing)'));
  end if;

  select pg_get_constraintdef(c.oid) || case when c.convalidated then '' else ' (not validated)' end
    into got from pg_constraint c
   where c.conrelid = 'public.notifications'::regclass and c.conname = 'notifications_notice_kinds_shape';
  if got is distinct from
     'CHECK ((((type <> ALL (ARRAY[''event_changed''::text, ''event_new''::text, ''event_reminder_day''::text, ''event_reminder_hour''::text])) OR (event_id IS NOT NULL)) AND ((type <> ALL (ARRAY[''org_role_given''::text, ''org_verified''::text, ''org_verify_asked''::text, ''event_new''::text, ''board_post''::text])) OR (org_id IS NOT NULL)) AND ((type <> ''repost''::text) OR (post_id IS NOT NULL))))'
  then
    bad := bad || format(' notifications_notice_kinds_shape reads "%s";', coalesce(got, '(missing)'));
  end if;

  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_event_id_fkey';
  if got is distinct from 'FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE' then
    bad := bad || format(' notifications_event_id_fkey reads "%s";', coalesce(got, '(missing)'));
  end if;

  select indexdef into got from pg_indexes
   where schemaname = 'public' and indexname = 'notifications_event_reminder_once';
  if got is distinct from
     'CREATE UNIQUE INDEX notifications_event_reminder_once ON public.notifications USING btree (user_id, event_id, type) WHERE (type = ANY (ARRAY[''event_reminder_day''::text, ''event_reminder_hour''::text]))'
  then
    bad := bad || format(' notifications_event_reminder_once reads "%s";', coalesce(got, '(missing)'));
  end if;

  select indexdef into got from pg_indexes
   where schemaname = 'public' and indexname = 'idx_notifications_event';
  if got is distinct from
     'CREATE INDEX idx_notifications_event ON public.notifications USING btree (event_id) WHERE (event_id IS NOT NULL)'
  then
    bad := bad || format(' idx_notifications_event reads "%s";', coalesce(got, '(missing)'));
  end if;

  if has_table_privilege('authenticated', 'public.notifications', 'INSERT')
     or has_table_privilege('authenticated', 'public.notifications', 'UPDATE')
     or has_column_privilege('authenticated', 'public.notifications', 'event_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.notifications', 'event_id', 'INSERT')
     or has_table_privilege('anon', 'public.notifications', 'INSERT')
     or has_table_privilege('anon', 'public.notifications', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.notifications', 'read_at', 'UPDATE') then
    bad := bad || ' notifications grants are not as T2 left them;';
  end if;

  select pg_get_constraintdef(c.oid) || case when c.convalidated then '' else ' (not validated)' end
    into got from pg_constraint c
   where c.conrelid = 'public.moderation_actions'::regclass
     and c.conname = 'moderation_actions_action_check';
  if got is distinct from 'CHECK ((action = ANY (ARRAY[''report_dismiss''::text, ''report_action''::text, ''post_remove''::text, ''post_restore''::text, ''comment_remove''::text, ''comment_restore''::text, ''message_remove''::text, ''message_restore''::text, ''org_hide''::text, ''org_unhide''::text, ''org_verify''::text, ''org_unverify''::text, ''user_suspend''::text, ''user_ban''::text, ''user_lift''::text, ''image_remove''::text, ''image_restore''::text, ''waitlist_invite''::text, ''waitlist_add''::text, ''waitlist_remove''::text, ''waitlist_reveal''::text, ''org_handle_change''::text])))' then
    bad := bad || format(' moderation_actions_action_check reads "%s";', coalesce(got, '(missing)'));
  end if;

  if bad <> '' then
    raise exception 'notice-kinds post-check failed:%', bad;
  end if;

  -- BY BEHAVIOUR, against any real student, club and event (the foreign keys
  -- need real ids). The probes are undone by raising a private SQLSTATE at
  -- the end of the inner block, which rolls the subtransaction back: the rows
  -- and any push_outbox row the trigger queued. A database with nothing to
  -- point at (a fresh local stack) skips the probe and says so.
  select id into uid from public.users order by created_at limit 1;
  select id into oid_ from public.orgs order by created_at limit 1;
  select id into eid from public.events order by created_at limit 1;
  if uid is null or oid_ is null or eid is null then
    raise notice 'notice-kinds: no user, club or event to probe with; behaviour check skipped';
  else
    begin
      state := '';
      insert into public.notifications (user_id, actor_id, type, event_id, org_id, event_title, event_starts_at)
      values (uid, uid, 'event_reminder_hour', eid, oid_, 'Probe event', now() + interval '1 hour');
      insert into public.notifications (user_id, actor_id, type) values (uid, uid, 'follow');
      insert into public.notifications (user_id, actor_id, type, org_id) values (uid, uid, 'org_verified', oid_);
      begin
        insert into public.notifications (user_id, actor_id, type, event_id)
        values (uid, uid, 'event_reminder_hour', eid);
        state := state || ' second-reminder-accepted';
      exception when unique_violation then null;
      end;
      begin
        insert into public.notifications (user_id, actor_id, type) values (uid, uid, 'event_reminder_day');
        state := state || ' reminder-without-event-accepted';
      exception when check_violation then null;
      end;
      begin
        insert into public.notifications (user_id, actor_id, type) values (uid, uid, 'board_post');
        state := state || ' board-post-without-club-accepted';
      exception when check_violation then null;
      end;
      begin
        insert into public.notifications (user_id, actor_id, type) values (uid, uid, 'repost');
        state := state || ' repost-without-post-accepted';
      exception when check_violation then null;
      end;
      raise exception using errcode = 'P0C12', message = coalesce(nullif(state, ''), 'ok');
    exception when sqlstate 'P0C12' then
      state := sqlerrm;
    end;
    if state is distinct from 'ok' then
      raise exception 'notice-kinds: behaviour check failed:%', state;
    end if;
    if exists (select 1 from public.notifications where event_title = 'Probe event') then
      raise exception 'notice-kinds: a probe row survived the post-check';
    end if;
  end if;

  raise notice 'notice-kinds: post-check ok';
end $$;

-- 7. tell PostgREST about the new column (delivered at commit) ----------------
notify pgrst, 'reload schema';

commit;

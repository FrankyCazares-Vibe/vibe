-- The Club log (decided by Franky, Dec 7, 2026; design in
-- vibe-marketing/design-boards/2026-12-06-posting/ROUND4.md and
-- shots/L_Club_Log.png).
--
-- WHAT IT IS. A club's posts, events and Board posts show the club alone. The
-- Club log is the one place where the club's CURRENT owner and officers
-- (org_members role owner/admin) see which officer did what with the club's
-- voice and controls. Nobody else reads it: not members, not followers, not
-- ex-officers. Nobody edits or deletes a line; the only delete is the purge
-- one year on (and the club itself being deleted).
--
-- WHAT A LINE HOLDS, AND WHAT IT NEVER HOLDS.
--   * who did it (actor_id), which club (org_id), what kind (kind), the post,
--     event or message it was about (subject_id), the person it was done to
--     (target_user_id), how many (count) and a small detail object.
--   * NEVER the words of a post or a Board message. Those are read live from
--     the post or message by subject_id when the log is shown, so a deleted
--     post's line stays ("deleted a post") and its words go with it.
--   * detail may keep only club content: an event's title (so "cancelled
--     'Thursday night run'" still reads after the event is erased), the
--     was/now of an event's time or place, which parts of the club's page
--     changed, and the title string an officer gave a member. The CHECK below
--     refuses any other key.
--   * NEVER what members or followers read, open, tap or RSVP to. The kinds
--     list is the whole list, and none of it is a member action.
--
-- THE TWO PERSON REFERENCES ARE FOREIGN KEYS, ON DELETE SET NULL, ON PURPOSE.
-- When an officer deletes their account their lines must read "A former
-- officer", and a deleted person's id should not stay behind in a club's log.
-- moderation_actions chose the opposite (no FK, 20260923090000 section 13)
-- because its trigger refuses EVERY UPDATE, and SET NULL is an UPDATE: an
-- admin who had moderated anything could not delete their account. This table
-- keeps the FK and narrows the trigger instead: the one UPDATE it lets through
-- is a referential SET NULL, i.e. actor_id and/or target_user_id going to null
-- with every other column unchanged. Nothing else can change a line, for any
-- role, the owner included. No role but the owner holds UPDATE anyway.
--
-- DELETE. service_role holds DELETE for the daily purge only, and the trigger
-- holds it to that: a line can be deleted when it is over 365 days old, or
-- when its club is gone (the ON DELETE CASCADE from orgs runs after the orgs
-- row is deleted, so the club no longer exists when the trigger looks).
--
-- GRANTS: the moderation_actions pattern. RLS on and NO policies; everything
-- revoked from public, anon, authenticated and service_role (pg_default_acl
-- hands all three arwdDxtm on every new table in public), then SELECT, INSERT
-- and DELETE back to service_role only. The app writes and reads it through
-- the service client (src/lib/club-log/record.ts and read.ts).
--
-- Kept a year: the Privacy Policy needs a line for it the same day this ships.
--
-- RE-RUNNABLE, in one transaction (the repo's migration style): if not
-- exists / or replace / drop trigger if exists, so a second apply is a no-op
-- and a failure part-way leaves nothing behind.

begin;

set local lock_timeout = '5s';

create table if not exists public.club_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  -- The officer who did it. Null = their account was deleted ("A former officer").
  actor_id uuid references public.users (id) on delete set null,
  kind text not null check (kind in (
    'post_posted', 'post_edited', 'post_deleted',
    'event_posted', 'event_changed', 'event_cancelled',
    'checkin_started', 'checkin_marked',
    'board_posted', 'board_removed',
    'people_let_in', 'officer_made', 'title_changed',
    'member_removed', 'follower_removed',
    'page_changed')),
  -- The post, event or message. A plain uuid, NOT a foreign key: the thing
  -- may be erased and the line still has to say it happened.
  subject_id uuid,
  -- The person it was done to (made an officer, removed, retitled). Read live.
  target_user_id uuid references public.users (id) on delete set null,
  count integer check (count is null or count > 0),
  detail jsonb not null default '{}'::jsonb
    check (jsonb_typeof(detail) = 'object')
    check (octet_length(detail::text) <= 2000)
    -- Only these keys, ever. No key can carry a post's or message's words.
    check (detail - array['title', 'time', 'place', 'fields', 'ended'] = '{}'::jsonb),
  created_at timestamptz not null default now()
);

create index if not exists club_log_org_created on public.club_log (org_id, created_at desc, id desc);
create index if not exists club_log_created on public.club_log (created_at);
create index if not exists club_log_actor on public.club_log (actor_id) where actor_id is not null;
create index if not exists club_log_target on public.club_log (target_user_id) where target_user_id is not null;

alter table public.club_log enable row level security;
-- No policies. Revoke from service_role too, so the grant below says
-- something true instead of restating the default (no UPDATE, no TRUNCATE).
revoke all on table public.club_log from public, anon, authenticated, service_role;
grant select, insert, delete on table public.club_log to service_role;

-- Append-only, for every role, the owner included. To correct a genuine
-- mistake by hand:
--   ALTER TABLE public.club_log DISABLE TRIGGER club_log_no_change;
--   ... the fix ...
--   ALTER TABLE public.club_log ENABLE TRIGGER club_log_no_change;
-- A trigger function returns trigger, so the EXECUTE-grant rule does not apply.
create or replace function public.club_log_append_only()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if tg_op = 'UPDATE' then
    -- The one UPDATE allowed: a person reference going to null (ON DELETE
    -- SET NULL when an account is deleted), and nothing else moving.
    if new.id = old.id
       and new.org_id = old.org_id
       and new.kind = old.kind
       and new.subject_id is not distinct from old.subject_id
       and new.count is not distinct from old.count
       and new.detail = old.detail
       and new.created_at = old.created_at
       and (new.actor_id is not distinct from old.actor_id or new.actor_id is null)
       and (new.target_user_id is not distinct from old.target_user_id or new.target_user_id is null)
    then
      return new;
    end if;
    raise exception 'club_log is append-only; UPDATE is refused' using errcode = '42501';
  end if;
  -- DELETE: the year-old purge, or the club itself being deleted.
  if old.created_at < now() - interval '365 days'
     or not exists (select 1 from public.orgs o where o.id = old.org_id)
  then
    return old;
  end if;
  raise exception 'club_log is append-only; DELETE is refused until a line is a year old'
    using errcode = '42501';
end;
$$;

drop trigger if exists club_log_no_change on public.club_log;
create trigger club_log_no_change
  before update or delete on public.club_log
  for each row execute function public.club_log_append_only();

comment on table public.club_log is
  'Club log (Dec 7, 2026): one row per thing a club officer did with the club''s voice or controls. Read only by the club''s current owner/admins, through the service role. RLS on with no policies, no client grants. Append-only: the trigger lets through only a referential SET NULL of actor_id/target_user_id, and deletes of lines over 365 days old or of a deleted club. Never holds the words of a post or message (read live by subject_id); detail keys are limited by CHECK.';

-- ---------------------------------------------------------------------------
-- THE LINES THE DATABASE WRITES ITSELF.
--
-- A signed-in session can do some of the logged things straight through the
-- API, without the app's routes: edit or delete its club post (posts_update_own,
-- posts_delete_own, posts_delete_club_officer), delete a club event
-- (events_delete_manager), post on the Board (messages_insert_org_member, or
-- the card RPCs chat_create_event_card / chat_create_poll), and start check-in
-- or mark someone as here (event_checkin_open / event_checkin_mark). So those
-- lines are written HERE, by AFTER triggers, and the routes no longer write
-- them (one writer, never two lines for one act).
--
-- WHO. The actor is the session's own user, auth.uid(). A trigger writes only
-- when auth.uid() is set: a write made with the service role (auth.uid() is
-- null) is the app's own, and the route that made it writes its own line
-- (orgs/[slug]/posts, events POST/PATCH, the cards route).
--
-- NEVER IN THE WAY. club_log_by_session swallows its own failure (a warning,
-- no line) so the act itself always goes through, like recordClubLog. It also
-- skips a club or a person that is being deleted in the same statement (an
-- org delete cascading to its events and posts, an account delete cascading
-- to its posts): that is not an officer acting on a club.
--
-- Not callable from outside: EXECUTE is revoked from every API role. Trigger
-- functions return trigger, so they can't be called at all.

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
end
$$;

revoke all on function public.club_log_by_session(uuid, text, uuid, jsonb)
  from public, anon, authenticated, service_role;

-- An event's title as the line keeps it: trimmed, at most 140 characters.
create or replace function public.club_log_event_title(p_title text)
returns text
language sql
immutable
set search_path to ''
as $$ select nullif(btrim(left(btrim(coalesce(p_title, '')), 140)), '') $$;

revoke all on function public.club_log_event_title(text)
  from public, anon, authenticated, service_role;

create or replace function public.club_log_on_db_write()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_org   uuid;
  v_title text;
begin
  if v_uid is null then
    return null;
  end if;

  if tg_table_name = 'posts' and tg_op = 'UPDATE' then
    -- "edited a post": the words changed (never kept here; read live).
    perform public.club_log_by_session(new.org_id, 'post_edited', new.id, '{}'::jsonb);

  elsif tg_table_name = 'posts' and tg_op = 'DELETE' then
    -- "deleted a post", by its author (an officer, or one who was) or by a
    -- current officer. The line stays; the words went with the row.
    perform public.club_log_by_session(old.org_id, 'post_deleted', old.id, '{}'::jsonb);

  elsif tg_table_name = 'events' and tg_op = 'DELETE' then
    -- "cancelled an event", or "deleted a past event" once it had ended.
    perform public.club_log_by_session(old.org_id, 'event_cancelled', old.id,
      jsonb_build_object('title', public.club_log_event_title(old.title))
        || case when coalesce(old.ends_at, old.starts_at) <= now()
                then '{"ended": true}'::jsonb else '{}'::jsonb end);

  elsif tg_table_name = 'messages' then
    -- "posted to the Board": a top-level message in a club's Board, sent by
    -- the session's own user while an owner/officer. Replies are people.
    if new.user_id is distinct from v_uid then
      return null;
    end if;
    select c.org_id into v_org
      from public.channels c
     where c.id = new.channel_id and c.kind = 'board';
    if v_org is not null
       and public.org_member_role(v_org, v_uid) in ('owner', 'admin') then
      perform public.club_log_by_session(v_org, 'board_posted', new.id, '{}'::jsonb);
    end if;

  elsif tg_table_name in ('event_checkin_sessions', 'event_checkins') then
    -- Check-in only opens through event_checkin_open (officers); a mark by
    -- someone else is event_checkin_mark (officers). Checking yourself in
    -- with the door code is a member's act and is never listed.
    -- (Nested, not "and": PL/pgSQL may read new.user_id on a sessions row.)
    if tg_table_name = 'event_checkins' then
      if new.user_id = v_uid then
        return null;
      end if;
    end if;
    select e.org_id, public.club_log_event_title(e.title) into v_org, v_title
      from public.events e
     where e.id = new.event_id;
    if v_org is not null
       and public.org_member_role(v_org, v_uid) in ('owner', 'admin') then
      perform public.club_log_by_session(v_org,
        case when tg_table_name = 'event_checkins' then 'checkin_marked' else 'checkin_started' end,
        new.event_id, jsonb_build_object('title', v_title));
    end if;
  end if;
  return null;
exception when others then
  -- Never in the way of the act itself (see above).
  raise warning 'club_log: % on % not written (%)', tg_op, tg_table_name, sqlstate;
  return null;
end
$$;

drop trigger if exists club_log_post_edited on public.posts;
create trigger club_log_post_edited
  after update of content on public.posts
  for each row
  when (new.org_id is not null and old.content is distinct from new.content)
  execute function public.club_log_on_db_write();

drop trigger if exists club_log_post_deleted on public.posts;
create trigger club_log_post_deleted
  after delete on public.posts
  for each row when (old.org_id is not null)
  execute function public.club_log_on_db_write();

drop trigger if exists club_log_event_deleted on public.events;
create trigger club_log_event_deleted
  after delete on public.events
  for each row when (old.org_id is not null)
  execute function public.club_log_on_db_write();

drop trigger if exists club_log_board_posted on public.messages;
create trigger club_log_board_posted
  after insert on public.messages
  for each row when (new.thread_root_id is null)
  execute function public.club_log_on_db_write();

drop trigger if exists club_log_checkin_started on public.event_checkin_sessions;
create trigger club_log_checkin_started
  after insert on public.event_checkin_sessions
  for each row execute function public.club_log_on_db_write();

drop trigger if exists club_log_checkin_marked on public.event_checkins;
create trigger club_log_checkin_marked
  after insert on public.event_checkins
  for each row execute function public.club_log_on_db_write();

notify pgrst, 'reload schema';

commit;

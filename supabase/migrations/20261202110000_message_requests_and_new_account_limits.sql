-- ---------------------------------------------------------------------------
-- 20261202110000_message_requests_and_new_account_limits.sql
--
-- PLAIN ENGLISH
-- The same rules for every account, with or without the school email check.
--
-- Today: two people are "connected" when each follows the other. A one-to-one
-- chat with someone you're not connected with starts as a message request:
-- their row in channel_members has accepted_at = null until they accept or
-- reply, and Decline removes their row.
--
--   1. MESSAGE REQUESTS (public.dm_requests, private). One row per sender and
--      person asked (the primary key is the unique rule): one open request per
--      person. Until the other person accepts or replies, the sender can send
--      one text, with no files. A decline is kept for 30 days: the sender can't
--      ask again until then, even if the two follow each other since, and
--      can't write more in any chat of theirs that is still a request, but the
--      person who declined can still start a chat. Accepting or replying ends
--      the request. People who follow each other have no limit. Club rooms
--      and group chats keep their own rules; the app's group routes also
--      read a live decline before they put someone in a group.
--   2. NEW MESSAGE REQUESTS SWITCH (public.message_request_prefs, private). On
--      unless the person turns it off. Off: people they're not connected with
--      can't start a chat with them, and a chat one of them opened earlier
--      but never wrote in can't get its first text. Chats and requests they
--      have stay.
--   3. public.dm_start(actor, target): starts or finds a one-to-one chat for
--      the server. A lock on the pair means two tries at once make one chat.
--      An existing chat is always returned, as today. A block either way or a
--      decline (rule 1) stops a new chat. A new chat with someone you're not
--      connected with also follows rule 2. Server only: browser roles are
--      refused inside.
--   4. public.dm_request_state(channel): 'first', 'waiting', 'unavailable' or
--      'none' for the signed-in sender, so the screens can show the one-text
--      line. A declined request reads 'waiting', the same as one still open.
--      'unavailable': the first text can't go, because the person asked has
--      turned off the switch (rule 2) since the chat was opened.
--   5. FOLLOWS: the insert rule on connections also needs no block either way,
--      so a follow made by a direct call is refused and sends no notification.
--   6. NEW ACCOUNTS, first 7 days, the same for everyone: 60 follows a day and
--      10 new chats a day with people they're not connected to. Following back
--      someone who follows you doesn't count. A chat counts when its first
--      text sends. Days end at midnight UTC. The counts live in
--      public.rate_limits under new-follows:<id> and new-chats:<id>, and the
--      daily purge deletes them.
--   7. public.rate_limits_purge() also deletes declines older than 30 days.
--      Its md5 is checked first.
--   8. Old open requests get a row now (one per pair), so they keep working:
--      no more texts after the first until the other person accepts or replies.
--      Another old chat of the same pair follows that row until the other
--      person accepts or writes there.
--
-- WHO MAY CALL WHAT. dm_start is for the server: every API role keeps
-- EXECUTE (the standing rule of 20260922090000) and browser roles are refused
-- inside. dm_request_state is for signed-in members. The five trigger
-- functions are for no API role at all: EXECUTE is revoked from public, anon
-- and authenticated (they only run as triggers).
--
-- ADD-ONLY. Nothing is dropped. One policy (connections_insert_follower) and
-- one function (rate_limits_purge) are replaced, each after its md5 check.
-- The app from before this file keeps working: it starts chats itself, the
-- triggers apply the same rules, and a refused send or start reads as a
-- failed request there. The new app uses dm_start and shows each refusal in
-- plain words, and works without this file too (it then starts chats the old
-- way).
--
-- ORDER: this file first, then the app.
-- SAFE TO APPLY TWICE: every step checks what is there first.
--
-- ROLLBACK (one transaction):
--   begin;
--   drop trigger if exists dm_requests_message_sent on public.messages;
--   drop trigger if exists dm_requests_member_added on public.channel_members;
--   drop trigger if exists dm_requests_member_accepted on public.channel_members;
--   drop trigger if exists dm_requests_member_left on public.channel_members;
--   drop trigger if exists connections_new_account_limit on public.connections;
--   alter policy connections_insert_follower on public.connections
--     with check ((auth.uid() = follower_id) and (not public.is_restricted_now()));
--   -- rate_limits_purge: put back the body from 20261015120000 (md5
--   -- b560409b4ae0f0f1ef5505c7f6338b6e with its comments, or
--   -- 0d7789c8da0636f7edb14816bdd44160 without them, as production holds
--   -- it) before dropping dm_requests.
--   drop function if exists public.dm_start(uuid, uuid);
--   drop function if exists public.dm_request_state(uuid);
--   drop table if exists public.dm_requests;
--   drop table if exists public.message_request_prefs;
--   notify pgrst, 'reload schema';
--   commit;
-- What happens after this rollback while the new app is still deployed:
--   - Chats still start and send. The app starts them the old way when
--     dm_start is missing, and reads a missing dm_request_state as no limit.
--   - The Messages card in Settings can't load or save. GET and PUT
--     /api/me/message-requests answer 500, and the card shows "Couldn't load
--     your message settings." with Try again. That is honest: with dm_start
--     and the triggers gone, the switch controls nothing.
--   - Everyone's switch choice is gone. If this file is applied again, every
--     switch starts on.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 0. PRE-FLIGHT -------------------------------------------------------------
-- What this file replaces must be what it was written against, or what this
-- file already made (a second run).
do $$
declare
  got text;
begin
  select md5(coalesce(qual, '') || '|' || coalesce(with_check, '')) into got
    from pg_policies
   where schemaname = 'public' and tablename = 'connections'
     and policyname = 'connections_insert_follower';
  if got is null then
    raise exception 'message-requests: policy connections_insert_follower is missing';
  end if;
  if got <> 'b5cd9909246c7c4506a62f914926a3dc'
     and position('is_blocked_either_way' in
           (select with_check from pg_policies
             where schemaname = 'public' and tablename = 'connections'
               and policyname = 'connections_insert_follower')) = 0 then
    raise exception 'message-requests: connections_insert_follower drifted (md5 %)', got;
  end if;

  -- The same body as 20261015120000, either with its comments (a database
  -- built from this repo) or without them (the copy production holds).
  got := md5(pg_get_functiondef('public.rate_limits_purge()'::regprocedure));
  if got not in ('b560409b4ae0f0f1ef5505c7f6338b6e', '0d7789c8da0636f7edb14816bdd44160')
     and position('dm_requests' in pg_get_functiondef('public.rate_limits_purge()'::regprocedure)) = 0 then
    raise exception 'message-requests: rate_limits_purge drifted (md5 %)', got;
  end if;

  -- The block helper the follow rule uses, as 20260928120000 read it.
  if md5((select prosrc from pg_proc where oid = 'public.is_blocked_either_way(uuid, uuid)'::regprocedure))
     <> '11a5c6dc6e744b30bf18ecc5c515716e' then
    raise exception 'message-requests: is_blocked_either_way is not the one this file was written against';
  end if;

  if to_regclass('public.rate_limits') is null or to_regclass('public.channel_members') is null
     or to_regclass('public.messages') is null or to_regclass('public.connections') is null then
    raise exception 'message-requests: a table this file needs is missing';
  end if;
end $$;

-- 1. Private tables ---------------------------------------------------------

create table if not exists public.dm_requests (
  sender_id    uuid not null references public.users(id) on delete cascade,
  recipient_id uuid not null references public.users(id) on delete cascade,
  channel_id   uuid not null references public.channels(id) on delete cascade,
  state        text not null default 'open' check (state in ('open', 'declined')),
  text_sent_at timestamptz,
  closed_at    timestamptz,
  created_at   timestamptz not null default now(),
  primary key (sender_id, recipient_id),
  check (sender_id <> recipient_id),
  check ((state = 'declined') = (closed_at is not null))
);
create index if not exists dm_requests_channel on public.dm_requests (channel_id);
create index if not exists dm_requests_recipient on public.dm_requests (recipient_id);
create index if not exists dm_requests_declined on public.dm_requests (closed_at) where state = 'declined';
alter table public.dm_requests enable row level security;
revoke all on public.dm_requests from public, anon, authenticated;
grant select on public.dm_requests to service_role;
comment on table public.dm_requests is
  'Message requests (20261202110000): one row per sender and person asked. Open until accepted or replied to; a decline is kept 30 days. Private: written only by its triggers and dm_start.';

create table if not exists public.message_request_prefs (
  user_id     uuid primary key references public.users(id) on delete cascade,
  requests_on boolean not null default true,
  updated_at  timestamptz not null default now()
);
alter table public.message_request_prefs enable row level security;
revoke all on public.message_request_prefs from public, anon, authenticated;
grant select, insert, update, delete on public.message_request_prefs to service_role;
comment on table public.message_request_prefs is
  'The New message requests switch (20261202110000). No row means on. Private: the server reads and writes it for the signed-in person.';

-- 2. A new one-to-one chat with someone you're not connected with ------------
-- Runs at the end of the insert, so it sees both people's rows. The person
-- asked has accepted_at = null. Any way a chat is made goes through here.
create or replace function public.dm_requests_member_added()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender uuid;
begin
  if not exists (select 1 from public.channels c
                  where c.id = new.channel_id and c.type = 'dm' and c.org_id is null) then
    return null;
  end if;
  select m.user_id into v_sender
    from public.channel_members m
   where m.channel_id = new.channel_id and m.user_id <> new.user_id and m.accepted_at is not null
   order by m.created_at
   limit 1;
  if v_sender is null then
    return null;
  end if;

  if exists (select 1 from public.blocks b
              where (b.blocker_id = v_sender and b.blocked_id = new.user_id)
                 or (b.blocker_id = new.user_id and b.blocked_id = v_sender)) then
    raise exception using errcode = 'P0001', message = 'chat_unavailable';
  end if;

  -- A decline lasts 30 days.
  delete from public.dm_requests q
   where q.sender_id = v_sender and q.recipient_id = new.user_id
     and q.state = 'declined' and q.closed_at <= now() - interval '30 days';
  -- One open request per person, and none during a decline.
  if exists (select 1 from public.dm_requests q
              where q.sender_id = v_sender and q.recipient_id = new.user_id) then
    raise exception using errcode = 'P0001', message = 'chat_unavailable';
  end if;
  -- The person's switch. People who follow each other can always start a chat.
  if exists (select 1 from public.message_request_prefs p
              where p.user_id = new.user_id and not p.requests_on)
     and not (exists (select 1 from public.connections a
                       where a.follower_id = v_sender and a.following_id = new.user_id)
              and exists (select 1 from public.connections b
                           where b.follower_id = new.user_id and b.following_id = v_sender)) then
    raise exception using errcode = 'P0001', message = 'chat_unavailable';
  end if;

  insert into public.dm_requests (sender_id, recipient_id, channel_id)
  values (v_sender, new.user_id, new.channel_id);
  return null;
end;
$$;

-- 3. Accepting ends the request ----------------------------------------------
create or replace function public.dm_requests_member_accepted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.dm_requests q
   where q.recipient_id = new.user_id
     and (q.channel_id = new.channel_id
          or q.sender_id in (select m.user_id from public.channel_members m
                              where m.channel_id = new.channel_id and m.user_id <> new.user_id));
  return null;
end;
$$;

-- 4. Declining keeps the request for 30 days ---------------------------------
-- Decline removes the person's own pending row (the app route or a direct
-- call). Account and chat deletion also remove rows: then the person or the
-- chat is already gone and nothing is written.
create or replace function public.dm_requests_member_left()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sender uuid;
begin
  if not exists (select 1 from public.channels c
                  where c.id = old.channel_id and c.type = 'dm' and c.org_id is null) then
    return null;
  end if;
  if not exists (select 1 from public.users u where u.id = old.user_id) then
    return null;
  end if;

  update public.dm_requests q
     set state = 'declined', closed_at = now()
   where q.recipient_id = old.user_id and q.channel_id = old.channel_id;
  if found then
    return null;
  end if;

  -- A request from before this file: the other person is in, has written,
  -- and the person leaving never replied.
  if exists (select 1 from public.messages x
              where x.channel_id = old.channel_id and x.user_id = old.user_id) then
    return null;
  end if;
  select m.user_id into v_sender
    from public.channel_members m
   where m.channel_id = old.channel_id and m.user_id <> old.user_id and m.accepted_at is not null
     and exists (select 1 from public.messages x
                  where x.channel_id = old.channel_id and x.user_id = m.user_id)
   limit 1;
  if v_sender is null then
    return null;
  end if;
  insert into public.dm_requests (sender_id, recipient_id, channel_id, state, text_sent_at, closed_at)
  values (v_sender, old.user_id, old.channel_id, 'declined', now(), now())
  on conflict (sender_id, recipient_id)
  do update set state = 'declined', closed_at = now(),
                text_sent_at = coalesce(public.dm_requests.text_sent_at, now());
  return null;
end;
$$;

-- 5. One text until they accept or reply --------------------------------------
-- Runs after the insert rules, so it only sees sends from the chat's own
-- members. A refusal undoes the whole insert. The request row is locked, so two sends at once
-- take turns and only one gets through.
create or replace function public.dm_requests_message_sent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.dm_requests%rowtype;
  v_other uuid;
  n integer;
begin
  if not exists (select 1 from public.channels c
                  where c.id = new.channel_id and c.type = 'dm' and c.org_id is null) then
    return null;
  end if;

  select * into r from public.dm_requests q where q.channel_id = new.channel_id for update;

  if not found then
    -- A chat from before this file. Decided by the other person: if they
    -- have accepted or written here, there is no limit. Otherwise the
    -- writer is asking, whatever their own accepted_at says, and the pair's
    -- request decides (a decline, follows, the one text, the switch).
    select m.user_id into v_other
      from public.channel_members m
     where m.channel_id = new.channel_id and m.user_id <> new.user_id and m.accepted_at is null
       and not exists (select 1 from public.messages x
                        where x.channel_id = new.channel_id and x.user_id = m.user_id)
     limit 1;
    if v_other is null then
      return null;
    end if;
    insert into public.dm_requests (sender_id, recipient_id, channel_id, text_sent_at)
    values (new.user_id, v_other, new.channel_id,
            (select min(x.created_at) from public.messages x
              where x.channel_id = new.channel_id and x.user_id = new.user_id and x.id <> new.id))
    on conflict (sender_id, recipient_id) do nothing;
    select * into r from public.dm_requests q
     where q.sender_id = new.user_id and q.recipient_id = v_other
       for update;
  end if;

  -- The person asked wrote back: the request is over.
  if new.user_id = r.recipient_id then
    delete from public.dm_requests q
     where q.sender_id = r.sender_id and q.recipient_id = r.recipient_id;
    update public.channel_members m
       set accepted_at = now()
     where m.channel_id = new.channel_id and m.user_id = new.user_id and m.accepted_at is null;
    return null;
  end if;
  if new.user_id is distinct from r.sender_id then
    return null;
  end if;

  -- A decline lasts 30 days, even if the two follow each other since (in
  -- any chat of theirs, an older one too): the same answer as before.
  if r.state = 'declined' and r.closed_at > now() - interval '30 days' then
    raise exception using errcode = 'P0001', message = 'request_one_text';
  end if;

  -- People who follow each other: no limit.
  if exists (select 1 from public.connections a
              where a.follower_id = r.sender_id and a.following_id = r.recipient_id)
     and exists (select 1 from public.connections b
                  where b.follower_id = r.recipient_id and b.following_id = r.sender_id) then
    return null;
  end if;

  if r.state = 'declined' or r.text_sent_at is not null or r.channel_id <> new.channel_id then
    raise exception using errcode = 'P0001', message = 'request_one_text';
  end if;
  -- The first text of a request: the person's switch, as it is now. A chat
  -- opened before they turned it off stays empty.
  if exists (select 1 from public.message_request_prefs p
              where p.user_id = r.recipient_id and not p.requests_on) then
    raise exception using errcode = 'P0001', message = 'chat_unavailable';
  end if;
  if new.media_url is not null or new.media_kind is not null
     or new.attachment_id is not null or new.attachment_kind is not null
     or btrim(coalesce(new.content, '')) = '' then
    raise exception using errcode = 'P0001', message = 'request_text_only';
  end if;

  -- New accounts: 10 new chats a day. This is the chat's first text.
  if exists (select 1 from public.users u
              where u.id = new.user_id and u.created_at > now() - interval '7 days') then
    insert into public.rate_limits as l (key, window_start, count)
    values ('new-chats:' || new.user_id::text, date_trunc('day', now(), 'UTC'), 1)
    on conflict (key, window_start) do update set count = l.count + 1
    returning l.count into n;
    if n > 10 then
      raise exception using errcode = 'P0001', message = 'new_chat_limit';
    end if;
  end if;

  update public.dm_requests q
     set text_sent_at = now()
   where q.sender_id = r.sender_id and q.recipient_id = r.recipient_id;
  return null;
end;
$$;

-- 6. New accounts: 60 follows a day ------------------------------------------
-- Each row counts, so one call with many rows can't get past it. Following
-- back someone who follows you doesn't count. A refusal undoes the follow,
-- the count and the notification.
create or replace function public.connections_new_account_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not exists (select 1 from public.users u
                  where u.id = new.follower_id and u.created_at > now() - interval '7 days') then
    return null;
  end if;
  if exists (select 1 from public.connections c
              where c.follower_id = new.following_id and c.following_id = new.follower_id) then
    return null;
  end if;
  insert into public.rate_limits as l (key, window_start, count)
  values ('new-follows:' || new.follower_id::text, date_trunc('day', now(), 'UTC'), 1)
  on conflict (key, window_start) do update set count = l.count + 1
  returning l.count into n;
  if n > 60 then
    raise exception using errcode = 'P0001', message = 'new_follow_limit';
  end if;
  return null;
end;
$$;

-- 7. Start or find a one-to-one chat (the server's chat start) ----------------
create or replace function public.dm_start(p_actor uuid, p_target uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_channel uuid;
  v_connected boolean;
  v_now timestamptz := now();
  n integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_actor is null or p_target is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p_actor = p_target then
    return jsonb_build_object('ok', false, 'reason', 'self');
  end if;
  if not exists (select 1 from public.users u where u.id = p_target)
     or not exists (select 1 from public.users u where u.id = p_actor) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;

  -- One start at a time for this pair, whichever way round.
  perform pg_advisory_xact_lock(hashtextextended(
    'dm:' || least(p_actor, p_target)::text || ':' || greatest(p_actor, p_target)::text, 0));

  -- A chat they're both in always wins, as before.
  select c.id into v_channel
    from public.channels c
   where c.type = 'dm' and c.org_id is null
     and exists (select 1 from public.channel_members m where m.channel_id = c.id and m.user_id = p_actor)
     and exists (select 1 from public.channel_members m where m.channel_id = c.id and m.user_id = p_target)
   order by (select max(x.created_at) from public.messages x where x.channel_id = c.id) desc nulls last,
            c.created_at desc, c.id desc
   limit 1;
  if v_channel is not null then
    update public.channel_members m set hidden_at = null
     where m.channel_id = v_channel and m.user_id = p_actor and m.hidden_at is not null;
    return jsonb_build_object('ok', true, 'channel_id', v_channel, 'created', false);
  end if;

  if exists (select 1 from public.blocks b
              where (b.blocker_id = p_actor and b.blocked_id = p_target)
                 or (b.blocker_id = p_target and b.blocked_id = p_actor)) then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  -- A decline lasts 30 days, even if the two follow each other since.
  delete from public.dm_requests q
   where q.sender_id = p_actor and q.recipient_id = p_target
     and q.state = 'declined' and q.closed_at <= v_now - interval '30 days';
  if exists (select 1 from public.dm_requests q
              where q.sender_id = p_actor and q.recipient_id = p_target
                and q.state = 'declined') then
    return jsonb_build_object('ok', false, 'reason', 'unavailable');
  end if;

  v_connected := exists (select 1 from public.connections a
                          where a.follower_id = p_actor and a.following_id = p_target)
             and exists (select 1 from public.connections b
                          where b.follower_id = p_target and b.following_id = p_actor);

  if v_connected then
    -- An open request from before they followed each other is over.
    delete from public.dm_requests q
     where q.sender_id = p_actor and q.recipient_id = p_target and q.state = 'open';
  else
    if exists (select 1 from public.dm_requests q
                where q.sender_id = p_actor and q.recipient_id = p_target)
       or exists (select 1 from public.message_request_prefs p
                   where p.user_id = p_target and not p.requests_on) then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
    -- New accounts: already at 10 new chats today, so say so before they type.
    if exists (select 1 from public.users u
                where u.id = p_actor and u.created_at > v_now - interval '7 days') then
      select l.count into n from public.rate_limits l
       where l.key = 'new-chats:' || p_actor::text and l.window_start = date_trunc('day', v_now, 'UTC');
      if coalesce(n, 0) >= 10 then
        return jsonb_build_object('ok', false, 'reason', 'new_chat_limit');
      end if;
    end if;
  end if;

  begin
    insert into public.channels (type, name) values ('dm', '') returning id into v_channel;
    insert into public.channel_members (channel_id, user_id, role, accepted_at)
    values (v_channel, p_actor, 'admin', v_now),
           (v_channel, p_target, 'member', case when v_connected then v_now end);
  exception when raise_exception then
    if sqlerrm = 'chat_unavailable' then
      return jsonb_build_object('ok', false, 'reason', 'unavailable');
    end if;
    raise;
  end;

  -- The person who declined is starting this chat: their decline ends.
  delete from public.dm_requests q where q.sender_id = p_target and q.recipient_id = p_actor;

  return jsonb_build_object('ok', true, 'channel_id', v_channel, 'created', true);
end;
$$;

revoke all on function public.dm_start(uuid, uuid) from public;
grant execute on function public.dm_start(uuid, uuid) to anon, authenticated, service_role;
comment on function public.dm_start(uuid, uuid) is
  'Starts or finds a one-to-one chat for the server (20261202110000). Browser roles are refused inside. Answers {ok, channel_id, created} or {ok:false, reason: self | not_found | unavailable | new_chat_limit}.';

-- 8. Where the signed-in sender stands in a chat -----------------------------
-- 'first': they can send one text. 'waiting': it's been sent (or declined).
-- 'unavailable': it hasn't been sent, and the person asked has turned off
-- New message requests since. 'none': no limit here (an accepted chat,
-- people who follow each other, the person asked, a group or a club room, or
-- not a member). The same order as the message trigger (5), so the screens
-- say what a send would answer.
create or replace function public.dm_request_state(p_channel uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_other uuid;
  r public.dm_requests%rowtype;
begin
  if v_me is null or p_channel is null then
    return 'none';
  end if;
  if not exists (select 1 from public.channels c
                  where c.id = p_channel and c.type = 'dm' and c.org_id is null) then
    return 'none';
  end if;
  if not exists (select 1 from public.channel_members m
                  where m.channel_id = p_channel and m.user_id = v_me) then
    return 'none';
  end if;

  select * into r from public.dm_requests q where q.channel_id = p_channel;
  if found then
    if r.sender_id <> v_me then
      return 'none';
    end if;
    if r.state = 'declined' and r.closed_at > now() - interval '30 days' then
      return 'waiting';
    end if;
    if exists (select 1 from public.connections a
                where a.follower_id = r.sender_id and a.following_id = r.recipient_id)
       and exists (select 1 from public.connections b
                    where b.follower_id = r.recipient_id and b.following_id = r.sender_id) then
      return 'none';
    end if;
    if r.state = 'declined' or r.text_sent_at is not null then
      return 'waiting';
    end if;
    if exists (select 1 from public.message_request_prefs p
                where p.user_id = r.recipient_id and not p.requests_on) then
      return 'unavailable';
    end if;
    return 'first';
  end if;

  -- A chat from before this file: decided by the other person, as in the
  -- message trigger (5), whatever the caller's own accepted_at says.
  select m.user_id into v_other
    from public.channel_members m
   where m.channel_id = p_channel and m.user_id <> v_me and m.accepted_at is null
     and not exists (select 1 from public.messages x
                      where x.channel_id = p_channel and x.user_id = m.user_id)
   limit 1;
  if v_other is null then
    return 'none';
  end if;
  if exists (select 1 from public.dm_requests q
              where q.sender_id = v_me and q.recipient_id = v_other
                and q.state = 'declined' and q.closed_at > now() - interval '30 days') then
    return 'waiting';
  end if;
  if exists (select 1 from public.connections a
              where a.follower_id = v_me and a.following_id = v_other)
     and exists (select 1 from public.connections b
                  where b.follower_id = v_other and b.following_id = v_me) then
    return 'none';
  end if;
  if exists (select 1 from public.dm_requests q where q.sender_id = v_me and q.recipient_id = v_other)
     or exists (select 1 from public.messages x where x.channel_id = p_channel and x.user_id = v_me) then
    return 'waiting';
  end if;
  if exists (select 1 from public.message_request_prefs p
              where p.user_id = v_other and not p.requests_on) then
    return 'unavailable';
  end if;
  return 'first';
end;
$$;

revoke all on function public.dm_request_state(uuid) from public;
grant execute on function public.dm_request_state(uuid) to anon, authenticated, service_role;
comment on function public.dm_request_state(uuid) is
  'The signed-in sender''s place in a message request (20261202110000): first, waiting, unavailable or none. Only about the caller''s own chat; anon and the service role get none.';

-- Trigger functions only ever run as triggers, so no API role may call
-- them (as 20261028100000 does for events_check_cover_key). This is safe
-- under the standing rule: REST can't reach a trigger function, and
-- Postgres checks EXECUTE on one only when a trigger is made, never when it
-- fires for a member's write.
revoke all on function public.dm_requests_member_added() from public, anon, authenticated;
revoke all on function public.dm_requests_member_accepted() from public, anon, authenticated;
revoke all on function public.dm_requests_member_left() from public, anon, authenticated;
revoke all on function public.dm_requests_message_sent() from public, anon, authenticated;
revoke all on function public.connections_new_account_limit() from public, anon, authenticated;

-- 9. Triggers (dropped first, so a second run makes the same ones) ------------
drop trigger if exists dm_requests_member_added on public.channel_members;
create trigger dm_requests_member_added
  after insert on public.channel_members
  for each row when (new.accepted_at is null)
  execute function public.dm_requests_member_added();

drop trigger if exists dm_requests_member_accepted on public.channel_members;
create trigger dm_requests_member_accepted
  after update of accepted_at on public.channel_members
  for each row when (old.accepted_at is null and new.accepted_at is not null)
  execute function public.dm_requests_member_accepted();

drop trigger if exists dm_requests_member_left on public.channel_members;
create trigger dm_requests_member_left
  after delete on public.channel_members
  for each row when (old.accepted_at is null)
  execute function public.dm_requests_member_left();

drop trigger if exists dm_requests_message_sent on public.messages;
create trigger dm_requests_message_sent
  after insert on public.messages
  for each row execute function public.dm_requests_message_sent();

-- Its name sorts before trg_notify_on_connection, so it runs first.
drop trigger if exists connections_new_account_limit on public.connections;
create trigger connections_new_account_limit
  after insert on public.connections
  for each row execute function public.connections_new_account_limit();

-- 10. Follows need no block either way ---------------------------------------
-- Today's rule word for word, plus the block check.
do $$
begin
  if position('is_blocked_either_way' in
       (select with_check from pg_policies
         where schemaname = 'public' and tablename = 'connections'
           and policyname = 'connections_insert_follower')) = 0 then
    execute $p$
      alter policy connections_insert_follower on public.connections
        with check (((auth.uid() = follower_id) and (not public.is_restricted_now()))
                    and (not public.is_blocked_either_way(follower_id, following_id)))
    $p$;
  end if;
end $$;

-- 11. The daily purge also deletes declines older than 30 days ---------------
do $$
begin
  if position('dm_requests' in pg_get_functiondef('public.rate_limits_purge()'::regprocedure)) = 0 then
    execute $f$
      create or replace function public.rate_limits_purge()
      returns integer
      language plpgsql
      security definer
      set search_path = ''
      as $purge$
      declare
        v_deleted integer;
      begin
        -- The standing rule: every API role may call this, and the two a
        -- browser can be are refused here.
        if current_setting('role', true) in ('anon', 'authenticated') then
          raise exception 'not allowed' using errcode = '42501';
        end if;

        -- Every window is a day at most and divides the day, so one that
        -- started over a day ago has ended.
        delete from public.rate_limits
         where window_start < now() - interval '1 day';
        get diagnostics v_deleted = row_count;

        -- A declined message request is kept 30 days (20261202110000).
        delete from public.dm_requests
         where state = 'declined' and closed_at < now() - interval '30 days';

        return v_deleted;
      end;
      $purge$
    $f$;
  end if;
end $$;

-- 12. Old open requests get a row, newest chat first (one per pair) ----------
insert into public.dm_requests (sender_id, recipient_id, channel_id, state, text_sent_at, created_at)
select s.user_id, r.user_id, c.id, 'open',
       (select min(x.created_at) from public.messages x
         where x.channel_id = c.id and x.user_id = s.user_id),
       c.created_at
  from public.channels c
  join public.channel_members r on r.channel_id = c.id and r.accepted_at is null
  join public.channel_members s on s.channel_id = c.id and s.user_id <> r.user_id
                               and s.accepted_at is not null
 where c.type = 'dm' and c.org_id is null
   and (select count(*) from public.channel_members m where m.channel_id = c.id) = 2
   and not exists (select 1 from public.messages x where x.channel_id = c.id and x.user_id = r.user_id)
 order by (select max(x.created_at) from public.messages x where x.channel_id = c.id) desc nulls last,
          c.created_at desc
on conflict (sender_id, recipient_id) do nothing;

-- 13. POST-CHECK: any miss undoes the whole file -----------------------------
do $$
declare
  fn text;
  f record;
begin
  -- The private tables: row security on, nothing for browser roles.
  if not (select relrowsecurity from pg_class where oid = 'public.dm_requests'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.message_request_prefs'::regclass) then
    raise exception 'message-requests: row level security is off on a private table';
  end if;
  if has_table_privilege('authenticated', 'public.dm_requests', 'select')
     or has_table_privilege('anon', 'public.dm_requests', 'select')
     or has_table_privilege('authenticated', 'public.dm_requests', 'insert')
     or has_table_privilege('authenticated', 'public.dm_requests', 'update')
     or has_table_privilege('authenticated', 'public.dm_requests', 'delete')
     or has_table_privilege('authenticated', 'public.message_request_prefs', 'select')
     or has_table_privilege('anon', 'public.message_request_prefs', 'select')
     or has_table_privilege('authenticated', 'public.message_request_prefs', 'insert')
     or has_table_privilege('authenticated', 'public.message_request_prefs', 'update') then
    raise exception 'message-requests: a browser role can reach a private table';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public'
              and tablename in ('dm_requests', 'message_request_prefs')) then
    raise exception 'message-requests: a private table has a policy';
  end if;

  -- Every new function: definer rights on an empty search_path.
  foreach fn in array array[
    'public.dm_requests_member_added()', 'public.dm_requests_member_accepted()',
    'public.dm_requests_member_left()', 'public.dm_requests_message_sent()',
    'public.connections_new_account_limit()', 'public.dm_start(uuid,uuid)',
    'public.dm_request_state(uuid)', 'public.rate_limits_purge()'] loop
    select p.prosecdef, p.proconfig into f from pg_proc p where p.oid = fn::regprocedure;
    if not f.prosecdef or f.proconfig is distinct from array['search_path=""'] then
      raise exception 'message-requests: % must be security definer with an empty search_path', fn;
    end if;
  end loop;
  if has_function_privilege('public', 'public.dm_start(uuid,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.dm_start(uuid,uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.dm_start(uuid,uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.dm_request_state(uuid)', 'execute') then
    raise exception 'message-requests: function grants are not the standing rule';
  end if;
  -- The trigger functions: no API role may call them.
  foreach fn in array array[
    'public.dm_requests_member_added()', 'public.dm_requests_member_accepted()',
    'public.dm_requests_member_left()', 'public.dm_requests_message_sent()',
    'public.connections_new_account_limit()'] loop
    if has_function_privilege('anon', fn, 'execute')
       or has_function_privilege('authenticated', fn, 'execute')
       or exists (select 1 from pg_proc p, aclexplode(p.proacl) x
                   where p.oid = fn::regprocedure and x.grantee = 0) then
      raise exception 'message-requests: an API role can call trigger function %', fn;
    end if;
  end loop;

  -- The five triggers, switched on.
  if (select count(*) from pg_trigger t
       where not t.tgisinternal and t.tgenabled = 'O'
         and t.tgname in ('dm_requests_member_added', 'dm_requests_member_accepted',
                          'dm_requests_member_left', 'dm_requests_message_sent',
                          'connections_new_account_limit')) <> 5 then
    raise exception 'message-requests: a trigger is missing or switched off';
  end if;

  -- The follow rule and the purge.
  if (select with_check from pg_policies
       where schemaname = 'public' and tablename = 'connections'
         and policyname = 'connections_insert_follower')
     not like '%is_blocked_either_way(follower_id, following_id)%'
     or (select with_check from pg_policies
          where schemaname = 'public' and tablename = 'connections'
            and policyname = 'connections_insert_follower')
     not like '%is_restricted_now()%' then
    raise exception 'message-requests: the follow rule was not updated';
  end if;
  if position('dm_requests' in pg_get_functiondef('public.rate_limits_purge()'::regprocedure)) = 0
     or position('rate_limits' in pg_get_functiondef('public.rate_limits_purge()'::regprocedure)) = 0 then
    raise exception 'message-requests: the purge was not updated';
  end if;

  -- Browser roles are refused inside dm_start, and the connection stays up.
  begin
    perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);
    execute 'set local role authenticated';
    perform public.dm_start(gen_random_uuid(), gen_random_uuid());
    raise exception 'message-requests: dm_start let a browser role in';
  exception when insufficient_privilege then
    null;
  end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;

notify pgrst, 'reload schema';

commit;

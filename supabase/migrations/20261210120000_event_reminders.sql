-- ---------------------------------------------------------------------------
-- 20261210120000_event_reminders.sql
--
-- PLAIN ENGLISH
-- Event reminders, on a schedule (Franky's yes, Dec 10, 2026; plan Wave 5A,
-- reminder part only). Every 5 minutes the database itself:
--   1. writes the reminders that are due: one the day before (about 24 h
--      ahead) and one the hour before, to everyone going;
--   2. then, only when pushes are waiting, calls /api/cron/push-drain so they
--      reach the lock screen (that also closes notifications gap 1: rows a
--      dead request left behind are drained within 5 minutes).
-- The rows and their copy were let in by 20261209120000_notice_kinds.sql
-- (types, notifications.event_id, the once-only index). Whether a push goes
-- out (the "Event reminders" switch, mutes, previews, still going) is decided
-- at send time by src/lib/push/dispatch.ts, as for every other notice.
--
-- WHAT IT DOES
--   0. PRE-FLIGHT inside the transaction: the tables, the once-only index,
--      the reminder types, the push trigger and event_audience_ok are as
--      20261209120000 and earlier left them; pg_cron and pg_net are available;
--      Vault and pgcrypto (schema extensions) are installed; nothing else sits
--      under the four function names.
--   1. create extension pg_cron (schema pg_catalog) and pg_net (schema
--      extensions; its functions live in schema net). Supabase's own event
--      triggers grant their schemas as usual.
--   2. Two Vault secrets, each made only if absent, never read out:
--        push_drain_token  32 random bytes as 64 lowercase hex, MADE HERE by
--                          extensions.gen_random_bytes. No person, agent,
--                          file, commit or Vercel variable ever holds it.
--        push_drain_url    https://www.connectvibe.app/api/cron/push-drain
--                          (a local stack points it at its own dev server).
--   3. public.push_drain_token_ok(p_token text) -> boolean. True only when
--      p_token is exactly 64 lowercase hex AND equals push_drain_token
--      (compared as SHA-256 digests). False for null, empty, a bad shape, a
--      wrong token or a missing secret. Called by the drain route through the
--      service client's rpc (src/app/api/cron/push-drain/route.ts).
--   4. public.queue_event_reminders(p_now timestamptz default now()) ->
--      integer, the rows written:
--        event_reminder_day   events starting in (p_now + 23 h, p_now + 24 h]
--                             that were posted at least 24 h before they start;
--        event_reminder_hour  events starting in (p_now, p_now + 1 h] that
--                             were posted at least 1 h before they start;
--      to everyone whose RSVP is 'going' (not 'maybe', shown as
--      "Interested": the plan reminds people going), who may still see the
--      event (event_audience_ok: a Members only event only to its club's
--      current members), for events whose club is not hidden. A cancelled
--      event is a deleted one (its RSVPs went with it), so it gets nothing.
--      actor_id = the event's creator (the NOT NULL column; never shown),
--      org_id = the club, event_id, and a copy of the title and start.
--      ON CONFLICT DO NOTHING on notifications_event_reminder_once: running
--      it twice, or a 1 h window seen by 12 runs, still reminds once.
--   5. public.kick_push_drain() -> bigint, the pg_net request id, or null
--      when no push is waiting (the same rows claim_push_outbox would claim
--      now) or the Vault values are missing or malformed. POSTs '{}' to the
--      Vault URL with Authorization: Bearer <the Vault token>, 30 s timeout.
--      pg_net sends after commit, in the background; nothing waits on it.
--   6. public.run_event_reminders() -> integer: queue, then kick. A failed
--      kick is a WARNING, never a rollback of the reminders just written.
--      cron job 'vibe-event-reminders', '*/5 * * * *',
--      'select public.run_event_reminders()' (replaced if it exists).
--   7. POST-CHECK inside the transaction (any miss aborts the whole file):
--      definitions, owner postgres, search_path '', EXECUTE held by anon,
--      authenticated and service_role (the standing rule) and REFUSED inside
--      to anon and authenticated (42501, by behaviour); the cron job; the two
--      Vault names (by name only); a wrong token is refused and the Vault
--      token is accepted (compared inside Postgres, never read out); and BY
--      BEHAVIOUR, in a subtransaction rolled back by a private SQLSTATE:
--      a throwaway event and RSVP get exactly one day row and one hour row at
--      the right p_now, none before, none on a second call, and a 'maybe'
--      gets none.
--
-- GRANTS: NOT REVOKED, ON PURPOSE. The Dec 10 contract asked for EXECUTE to
-- be revoked from public, anon and authenticated. On this Postgres image
-- (17.6.1.111, production's too) calling a public function without EXECUTE
-- crashes the backend (20260922090000_guard_function_privileges.sql). That
-- was re-proved on Dec 10 in a THROWAWAY container of the same image (not the
-- shared local stack): revoke, `set local role anon`, call -> signal 11,
-- recovery mode. A revoke would hand the anon key a crash button over
-- /rest/v1/rpc. So, like claim_push_outbox and rate_limits_purge: EXECUTE for
-- anon, authenticated and service_role, and anon and authenticated refused
-- with 42501 as each body's FIRST statement (the same SQLSTATE a missing
-- grant gives). Net effect as the contract wanted: only the service role,
-- postgres and the cron job can run them.
--
-- SECRETS. Nothing here prints, returns or logs a secret. The token is read
-- only inside push_drain_token_ok and kick_push_drain (both SECURITY DEFINER,
-- owner postgres) and travels only in the pg_net request header. That header
-- DOES sit in net.http_request_queue (with the token) from the kick until the
-- pg_net worker sends it, usually under a second, and the worker then deletes
-- the row; net._http_response keeps only responses (6 h), and the drain
-- answers counts only. Supabase's pg_net setup leaves both tables readable by
-- PUBLIC (granted by supabase_admin, the owner), so anon and authenticated can
-- SELECT them; postgres is neither owner nor grantor, so a revoke here is a
-- no-op (tested Dec 10: "no privileges could be revoked"). What keeps the
-- token in: the net schema is not exposed over REST (config.toml api.schemas:
-- public, graphql_public; keep it that way), and no API-role SQL path reads
-- net.* today. Do not add one. Rotate: vault.update_secret on push_drain_token
-- with a fresh encode(extensions.gen_random_bytes(32), 'hex'), inside SQL.
--
-- LOCKS: create extension and cron.schedule are catalog writes; the function
-- definitions take no table lock. lock_timeout 5s fails the file whole.
--
-- LIVE STATE: local stack only (supabase_db_vibe, Dec 10, 2026). Production
-- was NOT read or touched. The PRE-FLIGHT refuses a drifted catalog.
--
-- PRE-FLIGHT (read-only, on production, before applying; catalog and counts
-- only, never a person's row, never a secret). Expected answers in brackets.
--   1. The extensions [pg_cron 1.6.4 and pg_net 0.20.0 available, neither
--      installed; supabase_vault and pgcrypto installed]:
--     select name, default_version, installed_version from pg_available_extensions
--      where name in ('pg_cron', 'pg_net', 'supabase_vault', 'pgcrypto') order by name;
--   2. The once-only index [UNIQUE ... (user_id, event_id, type) WHERE type =
--      ANY (ARRAY['event_reminder_day'::text, 'event_reminder_hour'::text])]:
--     select indexdef from pg_indexes where indexname = 'notifications_event_reminder_once';
--   3. Nothing under the four names yet [0 rows]:
--     select oid::regprocedure from pg_proc
--      where pronamespace = 'public'::regnamespace
--        and proname in ('push_drain_token_ok', 'queue_event_reminders',
--                        'kick_push_drain', 'run_event_reminders');
--   4. No Vault secret of either name yet [0] (names only):
--     select count(*) from vault.secrets where name in ('push_drain_token', 'push_drain_url');
--   5. How many reminders the first run would write [a small number] (counts
--      only; the same rules as section 4 below):
--     select count(*) from public.events e join public.rsvps r on r.event_id = e.id
--      where r.status = 'going'
--        and ((e.starts_at > now() + interval '23 hours' and e.starts_at <= now() + interval '24 hours'
--              and e.created_at <= e.starts_at - interval '24 hours')
--          or (e.starts_at > now() and e.starts_at <= now() + interval '1 hour'
--              and e.created_at <= e.starts_at - interval '1 hour'));
--
-- HOW TO APPLY. Locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261210120000_event_reminders.sql
--   then keep the local job off production (see LOCAL STACK below).
-- On production only the main session applies it, after review, with the
-- connector's apply_migration (the body between begin and commit), then
-- renames the connector's auto-timestamp row in
-- supabase_migrations.schema_migrations to '20261210120000' / 'event_reminders'.
-- Never `supabase db push`.
--
-- LOCAL STACK. After applying locally, point the local URL at the local dev
-- server so a local run can never call production, and switch the local job
-- off unless you are testing it (a running job writes reminder rows for your
-- local events). Neither command reads a secret:
--   select vault.update_secret(id, 'http://host.docker.internal:3109/api/cron/push-drain')
--     from vault.secrets where name = 'push_drain_url';
--   select cron.alter_job(jobid, active := false) from cron.job where jobname = 'vibe-event-reminders';
-- Re-running this file switches the job back on and keeps the URL. A fresh
-- `supabase start` / `db reset` runs this file with the PRODUCTION URL and the
-- job ON; supabase/seed.sql (runs only locally, after the migrations) then
-- points the URL at port 3000 and switches the job off. On a stack that
-- already has accounts the seed does nothing: run the two lines by hand.
--
-- DEPLOY ORDER: MERGE THE DRAIN ROUTE, THEN MIGRATE, THEN CHECK. The route
-- that accepts the database token (src/app/api/cron/push-drain/route.ts and
-- src/lib/cron/auth.ts) should be live first. Either order is safe: before
-- this file the route's rpc fails and only CRON_SECRET opens it (as today);
-- with this file and the old route, each kick is a 401 and the reminders wait
-- for the next request's kickPushDrain, ending as "stale" after 30 minutes if
-- none comes. The reminder kinds are already read by main (30afb54f).
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. The extensions [pg_cron 1.6.4 in pg_catalog, pg_net 0.20.0 in extensions]:
--     select extname, extversion, extnamespace::regnamespace from pg_extension
--      where extname in ('pg_cron', 'pg_net');
--   2. The job [vibe-event-reminders | */5 * * * * | select public.run_event_reminders() | t]:
--     select jobname, schedule, command, active from cron.job where jobname = 'vibe-event-reminders';
--   3. The secrets, by name only [push_drain_token, push_drain_url]:
--     select name from vault.secrets where name like 'push_drain_%' order by name;
--   4. The grants [every row t | t | t: the standing rule; refused inside]:
--     select p.oid::regprocedure, has_function_privilege('anon', p.oid, 'execute'),
--            has_function_privilege('authenticated', p.oid, 'execute'),
--            has_function_privilege('service_role', p.oid, 'execute')
--       from pg_proc p where p.pronamespace = 'public'::regnamespace
--        and p.proname in ('push_drain_token_ok', 'queue_event_reminders',
--                          'kick_push_drain', 'run_event_reminders');
--   5. After 10 minutes, the runs [status succeeded; no secret in any row]:
--     select status, return_message, start_time from cron.job_run_details
--      where jobid = (select jobid from cron.job where jobname = 'vibe-event-reminders')
--      order by start_time desc limit 3;
--   6. The drain answered [status_code 200, or nothing when no push waited]:
--     select status_code, timed_out, error_msg, created from net._http_response
--      order by created desc limit 3;
--
-- ROLLBACK (stops the schedule; reminders already written stay as ordinary
-- notices; drop the extensions only if nothing else uses them):
--   begin;
--   select cron.unschedule('vibe-event-reminders')
--    where exists (select 1 from cron.job where jobname = 'vibe-event-reminders');
--   drop function if exists public.run_event_reminders();
--   drop function if exists public.kick_push_drain();
--   drop function if exists public.queue_event_reminders(timestamptz);
--   drop function if exists public.push_drain_token_ok(text);
--   delete from vault.secrets where name in ('push_drain_token', 'push_drain_url');
--   drop extension if exists pg_net;
--   drop extension if exists pg_cron;
--   delete from supabase_migrations.schema_migrations where version = '20261210120000';
--   notify pgrst, 'reload schema';
--   commit;
--   With the new route live, the database token is then refused (its rpc
--   fails: 401) and CRON_SECRET still opens the drain.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 0. PRE-FLIGHT -----------------------------------------------------------------
do $$
declare
  got text;
  bad text;
begin
  if to_regclass('public.notifications') is null or to_regclass('public.events') is null
     or to_regclass('public.rsvps') is null or to_regclass('public.orgs') is null
     or to_regclass('public.push_outbox') is null then
    raise exception 'event-reminders: notifications, events, rsvps, orgs or push_outbox is missing';
  end if;

  select indexdef into got from pg_indexes
   where schemaname = 'public' and indexname = 'notifications_event_reminder_once';
  if got is distinct from
     'CREATE UNIQUE INDEX notifications_event_reminder_once ON public.notifications USING btree (user_id, event_id, type) WHERE (type = ANY (ARRAY[''event_reminder_day''::text, ''event_reminder_hour''::text]))'
  then
    raise exception 'event-reminders: notifications_event_reminder_once reads "%"; apply 20261209120000 first',
      coalesce(got, '(missing)');
  end if;

  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.notifications'::regclass and conname = 'notifications_type_check';
  if got is null or got not like '%''event_reminder_day''::text%' or got not like '%''event_reminder_hour''::text%' then
    raise exception 'event-reminders: notifications_type_check does not allow the reminder kinds: %',
      coalesce(got, '(missing)');
  end if;

  select pg_get_constraintdef(oid) into got from pg_constraint
   where conrelid = 'public.rsvps'::regclass and conname = 'rsvps_status_check';
  if got is distinct from 'CHECK ((status = ANY (ARRAY[''going''::text, ''maybe''::text, ''no''::text])))' then
    raise exception 'event-reminders: rsvps_status_check drifted: %; re-read who counts as going',
      coalesce(got, '(missing)');
  end if;

  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.notifications'::regclass
                    and tgname = 'trg_push_on_notification' and tgenabled <> 'D') then
    raise exception 'event-reminders: trg_push_on_notification is missing or disabled (20260924120000)';
  end if;

  if to_regprocedure('public.event_audience_ok(uuid, uuid)') is null
     or to_regprocedure('public.claim_push_outbox(integer)') is null then
    raise exception 'event-reminders: event_audience_ok(uuid, uuid) or claim_push_outbox(integer) is missing';
  end if;

  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise exception 'event-reminders: pg_cron or pg_net is not available on this database';
  end if;
  if not exists (select 1 from pg_extension where extname = 'supabase_vault')
     or to_regprocedure('extensions.gen_random_bytes(integer)') is null
     or to_regprocedure('extensions.digest(text, text)') is null then
    raise exception 'event-reminders: supabase_vault, or pgcrypto in schema extensions, is missing';
  end if;

  -- One function per name: a re-run finds exactly these signatures, never another.
  select string_agg(p.proname || '(' || oidvectortypes(p.proargtypes) || ')', ', ') into bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('push_drain_token_ok', 'queue_event_reminders', 'kick_push_drain', 'run_event_reminders')
     and p.proname || '(' || oidvectortypes(p.proargtypes) || ')' not in (
       'push_drain_token_ok(text)', 'queue_event_reminders(timestamp with time zone)',
       'kick_push_drain()', 'run_event_reminders()');
  if bad is not null then
    raise exception 'event-reminders: another function holds one of the names: %', bad;
  end if;

  raise notice 'event-reminders: pre-flight ok (%)',
    case when to_regprocedure('public.run_event_reminders()') is null then 'first run' else 'already applied' end;
end $$;

-- 1. THE EXTENSIONS ----------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- 2. THE TWO VAULT SECRETS, each made only if absent --------------------------------
-- The token is made HERE, from 32 random bytes, and never leaves Postgres.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'push_drain_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'push_drain_token',
      'Bearer token pg_net sends to /api/cron/push-drain; checked by public.push_drain_token_ok (20261210120000). Made inside Postgres; never read out.');
  end if;
  if not exists (select 1 from vault.secrets where name = 'push_drain_url') then
    perform vault.create_secret(
      'https://www.connectvibe.app/api/cron/push-drain',
      'push_drain_url',
      'Where kick_push_drain posts (20261210120000). A local stack points it at its own dev server.');
  end if;
end $$;

-- 3. THE DRAIN TOKEN CHECK -----------------------------------------------------------
create or replace function public.push_drain_token_ok(p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $tok$
declare
  v_secret text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  select s.decrypted_secret into v_secret
    from vault.decrypted_secrets s
   where s.name = 'push_drain_token';
  if v_secret is null or v_secret !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  return extensions.digest(p_token, 'sha256') = extensions.digest(v_secret, 'sha256');
end;
$tok$;

comment on function public.push_drain_token_ok(text) is
  'True only when p_token is 64 lowercase hex and equals the Vault secret push_drain_token (as SHA-256 digests); false for null, empty, any other shape, a wrong token or a missing secret. The drain route calls it through the service client (20261210120000). anon and authenticated are refused inside (42501): the standing rule, no revoke.';

-- 4. THE REMINDERS THAT ARE DUE ------------------------------------------------------
create or replace function public.queue_event_reminders(p_now timestamptz default now())
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $queue$
declare
  v_now      timestamptz := coalesce(p_now, now());
  v_inserted integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- lead_time = how long before the start the reminder is for; window_floor = the low,
  -- open end of the window. A 5-minute schedule sees each window 12 times;
  -- the once-only index keeps the first.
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
     and r.status = 'going'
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
$queue$;

comment on function public.queue_event_reminders(timestamptz) is
  'Writes the event reminders due at p_now: event_reminder_day for events starting in (p_now+23h, p_now+24h] posted at least 24 h ahead, event_reminder_hour for (p_now, p_now+1h] posted at least 1 h ahead; to RSVPs that are going, who pass event_audience_ok, in clubs that are not hidden. Once each (notifications_event_reminder_once). Returns rows written (20261210120000).';

-- 5. KICK THE DRAIN, only when a push is waiting --------------------------------------
create or replace function public.kick_push_drain()
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $kick$
declare
  v_url   text;
  v_token text;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  -- The rows claim_push_outbox would claim now: owed, under 3 tries, under
  -- 30 minutes old, and unclaimed or with a claim older than 2 minutes.
  if not exists (
    select 1 from public.push_outbox p
     where p.sent_at is null and p.skipped_reason is null
       and p.attempts < 3
       and p.created_at >= now() - interval '30 minutes'
       and (p.claimed_at is null or p.claimed_at < now() - interval '2 minutes')
  ) then
    return null;
  end if;

  select s.decrypted_secret into v_url from vault.decrypted_secrets s where s.name = 'push_drain_url';
  select s.decrypted_secret into v_token from vault.decrypted_secrets s where s.name = 'push_drain_token';
  -- https anywhere; plain http only to this machine or the local Docker host.
  if v_url is null
     or v_url !~ '^(https://[^/?#@[:space:]]+|http://(localhost|127\.0\.0\.1|host\.docker\.internal)(:[0-9]{1,5})?)/[^[:space:]]*$'
     or v_token is null or v_token !~ '^[0-9a-f]{64}$' then
    raise warning 'event-reminders: push_drain_url or push_drain_token is missing or malformed; no kick';
    return null;
  end if;

  return net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_token,
                                  'Content-Type', 'application/json'),
    timeout_milliseconds := 30000);
end;
$kick$;

comment on function public.kick_push_drain() is
  'When push_outbox holds a row claim_push_outbox would claim now, POSTs {} to the Vault URL push_drain_url with Authorization: Bearer <push_drain_token> through pg_net (sent after commit, in the background) and returns the request id; otherwise null (20261210120000).';

-- 6. QUEUE, THEN KICK; EVERY 5 MINUTES -------------------------------------------------
create or replace function public.run_event_reminders()
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $run$
declare
  v_queued integer;
begin
  if current_setting('role', true) in ('anon', 'authenticated') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  v_queued := public.queue_event_reminders(now());
  -- A failed kick never undoes the reminders: the next run kicks again.
  begin
    perform public.kick_push_drain();
  exception when others then
    raise warning 'event-reminders: kick failed (SQLSTATE %)', sqlstate;
  end;
  return v_queued;
end;
$run$;

comment on function public.run_event_reminders() is
  'What the cron job vibe-event-reminders runs every 5 minutes: queue_event_reminders(now()), then kick_push_drain(). A failed kick is a warning, not a rollback (20261210120000).';

-- Grants: the standing rule (20260922090000). Never a revoke from an API
-- role; anon and authenticated are refused inside each body instead.
revoke all on function public.push_drain_token_ok(text) from public;
revoke all on function public.queue_event_reminders(timestamptz) from public;
revoke all on function public.kick_push_drain() from public;
revoke all on function public.run_event_reminders() from public;
grant execute on function public.push_drain_token_ok(text) to anon, authenticated, service_role;
grant execute on function public.queue_event_reminders(timestamptz) to anon, authenticated, service_role;
grant execute on function public.kick_push_drain() to anon, authenticated, service_role;
grant execute on function public.run_event_reminders() to anon, authenticated, service_role;

-- The job, replaced whole so a re-run leaves exactly one, switched on.
select cron.unschedule(j.jobid) from cron.job j where j.jobname = 'vibe-event-reminders';
select cron.schedule('vibe-event-reminders', '*/5 * * * *', 'select public.run_event_reminders()');

-- 7. POST-CHECK inside the transaction: any miss aborts the whole file ---------------
do $$
declare
  bad  text := '';
  f    record;
  api  text;
  got  text;
  job  record;
  n    integer;
begin
  -- Definitions: definer, empty search_path, owned by whoever ran this file
  -- (the cron job runs as that role too), the right return type.
  for f in
    select * from (values ('public.push_drain_token_ok(text)', 'boolean'),
                          ('public.queue_event_reminders(timestamptz)', 'integer'),
                          ('public.kick_push_drain()', 'bigint'),
                          ('public.run_event_reminders()', 'integer')) as v (sig, ret)
  loop
    if to_regprocedure(f.sig) is null then
      bad := bad || format(' %s is missing;', f.sig);
      continue;
    end if;
    select case when not p.prosecdef then 'not security definer'
                when p.proconfig is distinct from array['search_path=""'] then 'search_path is not empty'
                when pg_get_userbyid(p.proowner) <> current_user then 'owned by ' || pg_get_userbyid(p.proowner)
                when format_type(p.prorettype, null) <> f.ret then 'returns ' || format_type(p.prorettype, null)
           end into got
      from pg_proc p where p.oid = to_regprocedure(f.sig);
    if got is not null then
      bad := bad || format(' %s: %s;', f.sig, got);
    end if;
    -- The standing rule: every API role holds EXECUTE (a missing one is a crash button).
    foreach api in array array['anon', 'authenticated', 'service_role'] loop
      if not has_function_privilege(api, to_regprocedure(f.sig), 'execute') then
        bad := bad || format(' %s lacks EXECUTE on %s;', api, f.sig);
      end if;
    end loop;
  end loop;

  select count(*) into n from cron.job where jobname = 'vibe-event-reminders';
  select * into job from cron.job where jobname = 'vibe-event-reminders';
  if n <> 1 or job.schedule is distinct from '*/5 * * * *'
     or job.command is distinct from 'select public.run_event_reminders()'
     or job.active is not true or job.database is distinct from current_database() then
    bad := bad || format(' cron job: %s row(s), schedule "%s", active %s;', n, job.schedule, job.active);
  end if;

  -- The secrets, by NAME only; nothing here reads a value out.
  select count(*) into n from vault.secrets where name in ('push_drain_token', 'push_drain_url');
  if n <> 2 then
    bad := bad || format(' %s of the 2 Vault names exist;', n);
  end if;

  if (select extnamespace::regnamespace::text from pg_extension where extname = 'pg_net') is distinct from 'extensions'
     or to_regprocedure('net.http_post(text, jsonb, jsonb, jsonb, integer)') is null
     or not exists (select 1 from pg_extension where extname = 'pg_cron') then
    bad := bad || ' pg_cron or pg_net is not as expected;';
  end if;

  if bad <> '' then
    raise exception 'event-reminders post-check failed:%', bad;
  end if;

  -- The token check, compared inside Postgres: wrong shapes and a wrong token
  -- are refused; the Vault token itself is accepted. Only booleans come out.
  if public.push_drain_token_ok(null) is not false
     or public.push_drain_token_ok('') is not false
     or public.push_drain_token_ok(repeat('0', 64)) is not false
     or public.push_drain_token_ok(repeat('A', 64)) is not false
     or public.push_drain_token_ok(repeat('a', 63)) is not false then
    raise exception 'event-reminders: push_drain_token_ok accepted a wrong or malformed token';
  end if;
  if public.push_drain_token_ok(
       (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_drain_token')) is not true then
    raise exception 'event-reminders: push_drain_token_ok refused the Vault token (malformed secret?)';
  end if;

  raise notice 'event-reminders: definitions, grants, job, secrets and token check ok';
end $$;

-- 7b. BY BEHAVIOUR. Every probe runs in a subtransaction that a private
-- SQLSTATE rolls back: the role switch, the throwaway event and RSVPs, the
-- reminder rows and the push_outbox rows the trigger queued. Nothing here
-- calls kick_push_drain as the owner, so no request is ever queued.
do $$
declare
  api   text;
  fn    text;
  state text;
  uid   uuid;
  uid2  uuid;
  oid_  uuid;
  eid   uuid;
  b     timestamptz := date_trunc('minute', now()) + interval '400 days';
  n     integer;
  day_  integer;
  hour_ integer;

begin
  -- anon and authenticated are refused inside every function (42501).
  foreach api in array array['anon', 'authenticated'] loop
    foreach fn in array array['select public.push_drain_token_ok(null)',
                              'select public.queue_event_reminders(now())',
                              'select public.kick_push_drain()',
                              'select public.run_event_reminders()'] loop
      begin
        execute format('set local role %I', api);
        begin
          execute fn;
          state := 'ran';
        exception when insufficient_privilege then
          state := 'refused';
        end;
        raise exception using errcode = 'P0C14', message = state;
      exception when sqlstate 'P0C14' then
        state := sqlerrm;
      end;
      if state is distinct from 'refused' then
        raise exception 'event-reminders: % was not refused for %', fn, api;
      end if;
    end loop;
  end loop;

  -- The reminders, against a real student and a real visible club (the
  -- foreign keys need real ids), 400 days ahead so no real event shares the
  -- windows; only the probe event's rows are counted.
  select id into uid from public.users order by created_at limit 1;
  select id into uid2 from public.users where id <> uid order by created_at limit 1;
  select id into oid_ from public.orgs where hidden_at is null order by created_at limit 1;
  if uid is null or oid_ is null then
    raise notice 'event-reminders: no user or visible club to probe with; reminder probe skipped';
    raise notice 'event-reminders: post-check ok';
    return;
  end if;

  begin
    state := '';
    insert into public.events (org_id, creator_id, title, starts_at, ends_at, created_at, visibility)
    values (oid_, uid, 'Reminder probe', b + interval '24 hours 5 minutes',
            b + interval '26 hours', b - interval '2 days', 'everyone')
    returning id into eid;
    insert into public.rsvps (event_id, user_id, status) values (eid, uid, 'going');
    if uid2 is not null then
      insert into public.rsvps (event_id, user_id, status) values (eid, uid2, 'maybe');
    end if;

    -- 24 h 5 min ahead: nothing yet. 24 h ahead: the day reminder, once.
    perform public.queue_event_reminders(b);
    select count(*) into n from public.notifications where event_id = eid;
    if n <> 0 then state := state || format(' %s row(s) at 24h5m;', n); end if;
    n := public.queue_event_reminders(b + interval '5 minutes');
    if n < 1 then state := state || ' the day run answered 0;'; end if;
    perform public.queue_event_reminders(b + interval '5 minutes');
    perform public.queue_event_reminders(b + interval '10 minutes');

    -- 1 h 5 min ahead: no hour reminder. 1 h ahead: the hour reminder, once.
    perform public.queue_event_reminders(b + interval '23 hours');
    select count(*) into n from public.notifications where event_id = eid and type = 'event_reminder_hour';
    if n <> 0 then state := state || ' an hour reminder at 1h5m;'; end if;
    perform public.queue_event_reminders(b + interval '23 hours 5 minutes');
    perform public.queue_event_reminders(b + interval '23 hours 10 minutes');

    select count(*) filter (where type = 'event_reminder_day' and user_id = uid),
           count(*) filter (where type = 'event_reminder_hour' and user_id = uid)
      into day_, hour_
      from public.notifications where event_id = eid;
    if day_ <> 1 then state := state || format(' %s day rows;', day_); end if;
    if hour_ <> 1 then state := state || format(' %s hour rows;', hour_); end if;
    if exists (select 1 from public.notifications where event_id = eid and user_id is distinct from uid) then
      state := state || ' a maybe RSVP was reminded;';
    end if;
    if exists (select 1 from public.notifications
                where event_id = eid
                  and (actor_id <> uid or org_id <> oid_ or event_title <> 'Reminder probe'
                       or event_starts_at <> b + interval '24 hours 5 minutes')) then
      state := state || ' a row has the wrong actor, club, title or start;';
    end if;
    raise exception using errcode = 'P0C14', message = coalesce(nullif(state, ''), 'ok');
  exception when sqlstate 'P0C14' then
    state := sqlerrm;
  end;
  if state is distinct from 'ok' then
    raise exception 'event-reminders: reminder probe failed:%', state;
  end if;
  if exists (select 1 from public.events where title = 'Reminder probe' and created_at = b - interval '2 days') then
    raise exception 'event-reminders: the probe event survived the post-check';
  end if;

  raise notice 'event-reminders: post-check ok';
end $$;

-- 8. tell PostgREST about the new functions (delivered at commit) -------------------
notify pgrst, 'reload schema';

commit;

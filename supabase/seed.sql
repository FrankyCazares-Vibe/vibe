-- Local seed, run by `supabase db reset` / a first `supabase start` after the
-- migrations (config.toml [db.seed]). LOCAL ONLY: production never runs it.
--
-- Local sign-up stays OPEN. 20261003100000_waitlist.sql seeds the launch
-- switch closed (production starts closed), and config.toml turns the
-- before-user-created gate on, so without this line a reset local stack would
-- refuse every sign-up without an access code. Other sessions, the demo seed
-- and the browser passes expect sign-up to work. To see the closed state
-- locally use /auth/signup?signup=closed (dev only), or the vibe_gate_probe
-- metadata flag the tests use; don't flip this row for everyone.
--
-- GUARDED: only a database with no accounts at all is opened. A fresh local
-- reset has none when this runs; production (and any copy of it) always has
-- some. The CLI is linked to the production project, so a mistaken
-- `supabase db push --include-seed` must leave the launch switch alone. Never
-- run --include-seed against production anyway.
update public.app_settings
   set value = 'true'::jsonb, updated_at = now()
 where key = 'signup_open'
   and not exists (select 1 from auth.users);

-- Event reminders (20261210120000_event_reminders.sql) on a local stack: that
-- file makes push_drain_url point at PRODUCTION and switches the 5-minute job
-- on. Here a fresh local stack points the URL at the local dev server
-- (`npm run dev`, port 3000) and switches the job off, so a local run can never
-- call production and never writes reminder rows for local events. To test the
-- job, switch it on by hand (cron.alter_job(..., active := true)). Neither
-- statement reads a secret. The same guard as above: only a database with no
-- accounts, so a mistaken --include-seed leaves production alone.
select vault.update_secret(s.id, 'http://host.docker.internal:3000/api/cron/push-drain')
  from vault.secrets s
 where s.name = 'push_drain_url'
   and not exists (select 1 from auth.users);
select cron.alter_job(j.jobid, active := false)
  from cron.job j
 where j.jobname = 'vibe-event-reminders'
   and not exists (select 1 from auth.users);

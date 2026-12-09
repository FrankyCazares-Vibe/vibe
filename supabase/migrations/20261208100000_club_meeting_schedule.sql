-- ---------------------------------------------------------------------------
-- 20261208100000_club_meeting_schedule.sql
--
-- PLAIN ENGLISH
-- When and where a club meets, as fields the app can read (the Clubs tab,
-- direction D, Dec 8 2026). Until now a club wrote one free line,
-- orgs.meeting_time ("Thursdays · 7 PM, the Lantern Room"), that only a
-- person could read. This file adds three columns next to it: the weekday,
-- the start time, and the place. The Clubs tab uses them to say "Meets Thu
-- 7 PM" and to list a club's weekly meeting under "Walk in this week."; the
-- club page shows "Thursdays · 7 PM · the Lantern Room". Every club starts
-- with none of them set. meeting_time stays exactly as it is (now the
-- "Anything else?" line). The Privacy Policy's "Club pages" line (section
-- 5a) says "when and where it meets" from the day this ships.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT, catalog reads only: orgs exists; anon and authenticated
--      hold no UPDATE on any column of orgs (PATCH /api/orgs/[slug], with the
--      service role, stays the only writer, so the word filter and the
--      officer check can't be skipped); any of the three columns already
--      there (a second run) is exactly what this file makes.
--   2. public.orgs.meeting_day smallint null: 0 = Sunday .. 6 = Saturday
--      (JavaScript's getDay, Postgres's extract(dow)). Null = no set day.
--      public.orgs.meeting_start_min smallint null: minutes after midnight,
--      0 .. 1439, a wall time in campus time (no time zone: a weekly wall
--      time needs none, and every campus is on Eastern time today).
--      public.orgs.meeting_place text not null default '': where, in the
--      club's words, up to 60 characters; '' = not said.
--      No default rewrites the table (null, and a constant '').
--   3. CHECKs, each added only when absent, in a DO block:
--        orgs_meeting_day_range        meeting_day null or 0..6
--        orgs_meeting_start_range      meeting_start_min null or 0..1439
--        orgs_meeting_start_needs_day  a start time needs a day
--        orgs_meeting_place_len        char_length(meeting_place) <= 60
--      (code points, as src/lib/orgs/meeting-schedule.ts counts them). The
--      route cleans the place the way it cleans meeting_time first.
--   4. POST-CHECK: the columns, their types, defaults and NOT NULL; the four
--      CHECKs validated and reading as written; still no UPDATE for anon or
--      authenticated.
--   5. notify pgrst.
--
-- NO GRANT, NO REVOKE. authenticated already holds table SELECT on orgs, so
-- it reads the new columns like every other (page text, public); it holds no
-- UPDATE, so it can't write them. Nothing here touches a function.
--
-- SAFE TO RUN AGAIN, inside a transaction or as plain statements (the
-- connector's apply_migration runs the body without begin/commit): add column
-- if not exists, the CHECKs only when absent, a pre-flight that accepts this
-- file's own columns. LOCK: ACCESS EXCLUSIVE on orgs for milliseconds (each
-- CHECK is validated by one scan of a small table); lock_timeout 5s makes
-- the file fail whole instead of queueing behind a long read; run it again.
--
-- PRE-FLIGHT (read-only, on production, before applying; catalog and counts
-- only, never a club's row). Also in scripts/sql/club-meeting-schedule-check.sql.
-- Expected answers in brackets.
--   1. Not applied yet [0]:
--     select count(*) from pg_attribute where attrelid = 'public.orgs'::regclass
--        and attname in ('meeting_day', 'meeting_start_min', 'meeting_place') and not attisdropped;
--   2. How many clubs (every one reads null, null, '' after) [a count]:
--     select count(*) from public.orgs;
--   3. Who may read and write orgs [anon ?|f, authenticated t|f, service_role t|t]:
--     select r, has_table_privilege(r, 'public.orgs', 'select'),
--            has_any_column_privilege(r, 'public.orgs', 'update')
--       from (values ('anon'), ('authenticated'), ('service_role')) as v (r);
--      (anon's SELECT may read t on production; what matters is UPDATE f for
--      anon and authenticated. A t there: do NOT apply, ask why first.)
--
-- HOW TO APPLY. Locally, through the unix socket:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261208100000_club_meeting_schedule.sql
-- On production only the main session applies it, after the founder says yes,
-- with the connector's apply_migration (the body between begin and commit),
-- then renames the connector's auto-timestamp row in
-- supabase_migrations.schema_migrations to '20261208100000' /
-- 'club_meeting_schedule'. Never `supabase db push`.
--
-- DEPLOY ORDER: either way round. The route, the page and the club list ask
-- for the columns and, on a database without them, read again without
-- them: the page shows the free meeting line as before, the Clubs tab shows
-- no weekly meetings, and a save that carries meeting_day,
-- meeting_start_min or meeting_place answers 503
-- meeting_schedule_unavailable ("This isn't ready yet. Try again later."),
-- while every other save works. Apply first, so the fields work the moment
-- the build serves.
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. The columns [meeting_day smallint f (null) | meeting_place text t
--      ''::text | meeting_start_min smallint f (null)]:
--     select a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
--            pg_get_expr(d.adbin, d.adrelid)
--       from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
--      where a.attrelid = 'public.orgs'::regclass and not a.attisdropped
--        and a.attname in ('meeting_day', 'meeting_start_min', 'meeting_place') order by 1;
--   2. The CHECKs [four rows, each convalidated t]:
--     select conname, pg_get_constraintdef(oid), convalidated from pg_constraint
--      where conrelid = 'public.orgs'::regclass and conname in ('orgs_meeting_day_range',
--            'orgs_meeting_start_range', 'orgs_meeting_start_needs_day', 'orgs_meeting_place_len')
--      order by 1;
--   3. Still no UPDATE for the browser roles [anon f|?, authenticated f|t]
--      (UPDATE on any orgs column; SELECT on the new place column):
--     select r, has_any_column_privilege(r, 'public.orgs', 'update'),
--            has_column_privilege(r, 'public.orgs', 'meeting_place', 'select')
--       from (values ('anon'), ('authenticated')) as v (r);
--   4. Every club starts unset [PRE-FLIGHT 2's count | 0 | 0 | 0]:
--     select count(*), count(meeting_day), count(meeting_start_min),
--            count(*) filter (where meeting_place <> '') from public.orgs;
--
-- ROLLBACK (it deletes every club's day, time and place: read POST-CHECK 4
-- first):
--   alter table public.orgs drop column if exists meeting_start_min,
--     drop column if exists meeting_day, drop column if exists meeting_place;
--   delete from supabase_migrations.schema_migrations where version = '20261208100000';
--   notify pgrst, 'reload schema';
--   (Dropping a column drops its CHECKs with it.) With the code that reads
--   them live, nothing else breaks: pages fall back to the free line, the
--   Clubs tab shows no weekly meetings, and a save that carries one of the
--   three gets 503 meeting_schedule_unavailable until the file is applied
--   again; saves without them work as before.
--
-- REHEARSED on the local stack on Dec 8, 2026: PRE-FLIGHT [0 | 21 |
-- anon f|f, authenticated t|f, service_role t|t]; applied (pre-flight ok,
-- 0 of 3 columns; post-check ok); applied again (3 of 3 already there;
-- nothing changed; post-check ok); POST-CHECK as expected [the three
-- columns | four CHECKs validated | anon f, authenticated f|t | 21, 0, 0, 0];
-- inside rolled-back transactions: a 60-character place saved and 61
-- refused (orgs_meeting_place_len), a start without a day refused
-- (orgs_meeting_start_needs_day), day 7 and start 1440 refused, Thursday
-- 7 PM saved, authenticated's UPDATE refused (permission denied). The local
-- stack keeps the columns.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  want constant jsonb := jsonb_build_object(
    'meeting_day', 'smallint',
    'meeting_start_min', 'smallint',
    'meeting_place', 'text not null default ''''::text');
  col text;
  got text;
  present int := 0;
begin
  if to_regclass('public.orgs') is null then
    raise exception 'club-meeting-schedule: public.orgs is missing';
  end if;
  if has_any_column_privilege('anon', 'public.orgs', 'update')
     or has_any_column_privilege('authenticated', 'public.orgs', 'update') then
    raise exception 'club-meeting-schedule: a browser role can UPDATE orgs; the route must stay the only writer';
  end if;
  -- A second run: each column already there must be the one this file makes.
  for col in select jsonb_object_keys(want) loop
    select format('%s%s%s', format_type(a.atttypid, a.atttypmod),
                  case when a.attnotnull then ' not null' else '' end,
                  coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''))
      into got
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = 'public.orgs'::regclass and a.attname = col and not a.attisdropped;
    if got is not null then
      present := present + 1;
      if got <> want ->> col then
        raise exception 'club-meeting-schedule: orgs.% already exists as "%"', col, got;
      end if;
    end if;
  end loop;
  raise notice 'club-meeting-schedule: pre-flight ok (% of 3 columns already there)', present;
end $$;

-- 2. THE COLUMNS -------------------------------------------------------------------
alter table public.orgs
  add column if not exists meeting_day smallint,
  add column if not exists meeting_start_min smallint,
  add column if not exists meeting_place text not null default '';
comment on column public.orgs.meeting_day is
  'The weekday the club meets: 0 = Sunday .. 6 = Saturday (orgs_meeting_day_range); null when it has no set day. Written only by PATCH /api/orgs/[slug] (service role, officers); the Clubs tab, direction D (20261208100000).';
comment on column public.orgs.meeting_start_min is
  'When the weekly meeting starts, in minutes after midnight, campus wall time (0..1439, orgs_meeting_start_range); null when not said. Needs meeting_day (orgs_meeting_start_needs_day). Written only by PATCH /api/orgs/[slug] (20261208100000).';
comment on column public.orgs.meeting_place is
  'Where the club meets, in its own words ("the Lantern Room"), shown on the club page and the Clubs tab to everyone. '''' when not said. Up to 60 characters (orgs_meeting_place_len). Written only by PATCH /api/orgs/[slug] (service role: trimmed, one line, word filter) (20261208100000).';

-- 3. THE CHECKS ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.orgs'::regclass and conname = 'orgs_meeting_day_range') then
    alter table public.orgs
      add constraint orgs_meeting_day_range check (meeting_day is null or meeting_day between 0 and 6);
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.orgs'::regclass and conname = 'orgs_meeting_start_range') then
    alter table public.orgs
      add constraint orgs_meeting_start_range
      check (meeting_start_min is null or meeting_start_min between 0 and 1439);
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.orgs'::regclass and conname = 'orgs_meeting_start_needs_day') then
    alter table public.orgs
      add constraint orgs_meeting_start_needs_day
      check (meeting_start_min is null or meeting_day is not null);
  end if;
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.orgs'::regclass and conname = 'orgs_meeting_place_len') then
    alter table public.orgs
      add constraint orgs_meeting_place_len check (char_length(meeting_place) <= 60);
  end if;
end $$;

-- 4. POST-CHECK ---------------------------------------------------------------------
do $$
declare
  want_col constant jsonb := jsonb_build_object(
    'meeting_day', 'smallint',
    'meeting_start_min', 'smallint',
    'meeting_place', 'text not null default ''''::text');
  want_check constant jsonb := jsonb_build_object(
    'orgs_meeting_day_range',
      'CHECK (((meeting_day IS NULL) OR ((meeting_day >= 0) AND (meeting_day <= 6))))',
    'orgs_meeting_start_range',
      'CHECK (((meeting_start_min IS NULL) OR ((meeting_start_min >= 0) AND (meeting_start_min <= 1439))))',
    'orgs_meeting_start_needs_day',
      'CHECK (((meeting_start_min IS NULL) OR (meeting_day IS NOT NULL)))',
    'orgs_meeting_place_len',
      'CHECK ((char_length(meeting_place) <= 60))');
  k text;
  got text;
  bad text := '';
begin
  for k in select jsonb_object_keys(want_col) loop
    select format('%s%s%s', format_type(a.atttypid, a.atttypmod),
                  case when a.attnotnull then ' not null' else '' end,
                  coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''))
      into got
      from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     where a.attrelid = 'public.orgs'::regclass and a.attname = k and not a.attisdropped;
    if got is distinct from want_col ->> k then
      bad := bad || format(' %s reads "%s";', k, coalesce(got, '(missing)'));
    end if;
  end loop;

  for k in select jsonb_object_keys(want_check) loop
    select pg_get_constraintdef(c.oid) || case when c.convalidated then '' else ' (not validated)' end
      into got
      from pg_constraint c
     where c.conrelid = 'public.orgs'::regclass and c.conname = k;
    if got is distinct from want_check ->> k then
      bad := bad || format(' %s reads "%s";', k, coalesce(got, '(missing)'));
    end if;
  end loop;

  if has_any_column_privilege('anon', 'public.orgs', 'update')
     or has_any_column_privilege('authenticated', 'public.orgs', 'update') then
    bad := bad || ' a browser role can UPDATE orgs;';
  end if;

  if bad <> '' then
    raise exception 'club-meeting-schedule post-check failed:%', bad;
  end if;
  raise notice 'club-meeting-schedule: post-check ok';
end $$;

-- 5. -------------------------------------------------------------------------------
notify pgrst, 'reload schema';

commit;

-- club-meeting-schedule-check.sql: the read-only PRE-FLIGHT and POST-CHECK of
--   supabase/migrations/20261208100000_club_meeting_schedule.sql
-- (when and where a club meets as fields: meeting_day, meeting_start_min,
-- meeting_place; the Clubs tab, direction D, Dec 8 2026).
--
-- READ-ONLY: catalog reads and counts, never a club's row, never a write, so
-- it may run on production (counts only, the Privacy Policy's promise) as
-- well as locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < scripts/sql/club-meeting-schedule-check.sql
-- Through the connector's execute_sql, run the statements one by one.
-- Expected answers in brackets: BEFORE = before the file is applied, AFTER =
-- right after. BEFORE, run queries 1 to 3 only: 6 and 7 name the columns and
-- stop psql without them.

-- 1. Are the columns there? [BEFORE 0 | AFTER 3]
select count(*) as schedule_columns_present
  from pg_attribute
 where attrelid = 'public.orgs'::regclass and not attisdropped
   and attname in ('meeting_day', 'meeting_start_min', 'meeting_place');

-- 2. How many clubs (query 7 counts them again after) [n]
select count(*) as clubs from public.orgs;

-- 3. Who may read and write orgs [anon ?|f, authenticated t|f, service_role t|t]
-- The UPDATE column must read f for anon and authenticated: the route
-- (service role) is the only writer. A t there: do NOT apply.
select r as role,
       has_table_privilege(r, 'public.orgs', 'select') as table_select,
       has_any_column_privilege(r, 'public.orgs', 'update') as any_update
  from (values ('anon'), ('authenticated'), ('service_role')) as v (r);

-- AFTER ONLY ---------------------------------------------------------------------
-- 4. The columns [meeting_day | smallint | f | (null)
--                 meeting_place | text | t | ''::text
--                 meeting_start_min | smallint | f | (null)]
select a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull,
       pg_get_expr(d.adbin, d.adrelid) as default_value
  from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
 where a.attrelid = 'public.orgs'::regclass and not a.attisdropped
   and a.attname in ('meeting_day', 'meeting_start_min', 'meeting_place')
 order by a.attname;

-- 5. The CHECKs [four rows, each t]
--   orgs_meeting_day_range       | CHECK (((meeting_day IS NULL) OR ((meeting_day >= 0) AND (meeting_day <= 6))))
--   orgs_meeting_place_len       | CHECK ((char_length(meeting_place) <= 60))
--   orgs_meeting_start_needs_day | CHECK (((meeting_start_min IS NULL) OR (meeting_day IS NOT NULL)))
--   orgs_meeting_start_range     | CHECK (((meeting_start_min IS NULL) OR ((meeting_start_min >= 0) AND (meeting_start_min <= 1439))))
select conname, pg_get_constraintdef(oid) as definition, convalidated
  from pg_constraint
 where conrelid = 'public.orgs'::regclass
   and conname in ('orgs_meeting_day_range', 'orgs_meeting_start_range',
                   'orgs_meeting_start_needs_day', 'orgs_meeting_place_len')
 order by conname;

-- 6. The browser roles still can't write them, and read them [anon f|?|?, authenticated f|t|t]
select r as role,
       has_any_column_privilege(r, 'public.orgs', 'update') as any_update,
       has_column_privilege(r, 'public.orgs', 'meeting_day', 'select') as reads_meeting_day,
       has_column_privilege(r, 'public.orgs', 'meeting_place', 'select') as reads_meeting_place
  from (values ('anon'), ('authenticated')) as v (r);

-- 7. Every club starts unset right after applying [clubs = query 2 | 0 | 0 | 0]
select count(*) as clubs,
       count(meeting_day) as with_day,
       count(meeting_start_min) as with_start,
       count(*) filter (where meeting_place <> '') as with_place
  from public.orgs;

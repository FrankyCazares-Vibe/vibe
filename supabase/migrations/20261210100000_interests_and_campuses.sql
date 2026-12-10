-- ---------------------------------------------------------------------------
-- 20261210100000_interests_and_campuses.sql
--
-- PLAIN ENGLISH
-- Two things (Franky, Dec 9, 2026):
--   1. "What are you into?" Onboarding asks every new account which kinds of
--      clubs it is into (src/lib/profile/club-kinds.ts, 12 fixed ids). The
--      answer is kept in a NEW column, users.interest_kinds, that ONLY ITS
--      OWNER ever sees, exactly like looking_for (20260922130000): no browser
--      role may read, insert or update it; the server reads and writes it
--      with the service role for the signed-in owner and never sends it to
--      anyone else. For you uses it to order the owner's own lists.
--   2. Bloomington opens. Both listed campuses (Indianapolis, IU Bloomington)
--      are open; src/lib/iu/campuses.ts says the same in the same change, and
--      src/lib/iu/campuses.test.ts reads this file's UPDATE to keep the seed
--      parity test honest.
--
-- Clubs' kinds go in the existing orgs.tags (public on the club). They are
-- checked by the API (POST /api/orgs, PATCH /api/orgs/[slug]), NOT by a CHECK
-- here: old rows may hold other tags, and they are kept. The browser roles
-- hold no UPDATE on orgs.tags (PRE-FLIGHT 5 refuses a database where they
-- do), so the API is the only writer.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT, catalog reads only: users and campuses exist; the column is
--      absent or already this file's; no browser role holds table-level
--      SELECT, INSERT or UPDATE on users (else a column revoke means nothing);
--      the two listed campuses exist; nobody in the browser can write
--      orgs.tags.
--   2. users.interest_kinds text[] NOT NULL DEFAULT '{}' (a metadata-only add
--      on Postgres 11+, no table rewrite), and a CHECK that it holds at most
--      24 entries (a ceiling, not the rule: the server keeps it to the list).
--   3. REVOKE SELECT, INSERT and UPDATE on interest_kinds (each privilege
--      naming the column) from anon and authenticated. A new column inherits only table-level grants, and
--      those roles hold none of these on users today, so this is the belt to
--      PRE-FLIGHT 3's braces.
--   4. UPDATE campuses: IU Bloomington open.
--   5. POST-CHECK in the transaction: the column, its default and CHECK; no
--      other browser column grant on users moved (counted before and after); the
--      privileges by catalog (anon and authenticated can't SELECT, INSERT or
--      UPDATE it; service_role can SELECT and UPDATE); BY BEHAVIOUR, in a
--      subtransaction as `authenticated`, reading the column is refused; both
--      listed campuses are open.
--   6. notify pgrst (the new column is read over REST by the service role).
--
-- SAFE TO RUN AGAIN. Run the file WHOLE (its own begin/commit, or one
-- apply_migration call): the post-check compares against a count the
-- pre-flight keeps in a session setting, and refuses with "run the file
-- whole" rather than a false grants alarm if that count is missing. LOCK:
-- ACCESS EXCLUSIVE on users for the column add and the CHECK's scan of every
-- row (milliseconds at today's size); ROW EXCLUSIVE on campuses for one row.
-- lock_timeout 5s fails the file whole instead of queueing. Run it again.
--
-- LIVE STATE: local stack only (supabase_db_vibe, Dec 10, 2026). Production
-- was NOT read or touched.
--
-- PRE-FLIGHT (read-only, on production, before applying; catalog and counts
-- only, never a person's row). Expected answers in brackets.
--   1. No interest_kinds yet [0 rows]:
--     select 1 from information_schema.columns
--      where table_schema = 'public' and table_name = 'users' and column_name = 'interest_kinds';
--   2. Browser table-level grants on users [no SELECT, INSERT or UPDATE]:
--     select grantee, privilege_type from information_schema.role_table_grants
--      where table_schema = 'public' and table_name = 'users' and grantee in ('anon', 'authenticated');
--   3. The two listed campuses [indianapolis t, iu-bloomington f]:
--     select id, is_open from public.campuses where id in ('indianapolis', 'iu-bloomington');
--   4. Clubs whose tags hold something that isn't a kind (a count) [any; kept]:
--     select count(*) from public.orgs
--      where not (tags <@ array['greek-life','cultural-identity','academic-major',
--        'professional-career','service-volunteering','faith','sports-fitness',
--        'arts-music','gaming-tech','advocacy-politics','health-wellness','just-for-fun']);
--   5. Who may write orgs.tags [anon f, authenticated f]:
--     select r, has_column_privilege(r, 'public.orgs', 'tags', 'UPDATE')
--       from (values ('anon'), ('authenticated')) as v (r);
--
-- HOW TO APPLY. Locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261210100000_interests_and_campuses.sql
-- On production only the main session applies it, after Franky says yes,
-- with the connector's apply_migration (the body between begin and commit),
-- then renames the connector's auto-timestamp row in
-- supabase_migrations.schema_migrations to '20261210100000' /
-- 'interests_and_campuses'. Never `supabase db push`.
--
-- DEPLOY ORDER: MIGRATE, CHECK, THEN MERGE. The new code selects
-- interest_kinds; before this file that select answers 42703 (the routes say
-- so per route). Old code never reads or writes the column. Opening
-- Bloomington first changes only the campuses row, which old code reads as
-- the open flag it always had.
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. The column [interest_kinds | ARRAY | NO | '{}'::text[]]:
--     select column_name, data_type, is_nullable, column_default from information_schema.columns
--      where table_schema = 'public' and table_name = 'users' and column_name = 'interest_kinds';
--   2. Privileges [anon f f f, authenticated f f f, service_role t t t]:
--     select r, has_column_privilege(r, 'public.users', 'interest_kinds', 'SELECT'),
--               has_column_privilege(r, 'public.users', 'interest_kinds', 'INSERT'),
--               has_column_privilege(r, 'public.users', 'interest_kinds', 'UPDATE')
--       from (values ('anon'), ('authenticated'), ('service_role')) as v (r);
--   3. Campuses [indianapolis t, iu-bloomington t]: PRE-FLIGHT 3.
--
-- ROLLBACK (drops every answer to the question; nothing else):
--   begin;
--   update public.campuses set is_open = false where id = 'iu-bloomington';
--   alter table public.users drop constraint if exists users_interest_kinds_size;
--   alter table public.users drop column if exists interest_kinds;
--   delete from supabase_migrations.schema_migrations where version = '20261210100000';
--   notify pgrst, 'reload schema';
--   commit;
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  col record;
  r text;
  p text;
begin
  if to_regclass('public.users') is null or to_regclass('public.campuses') is null
     or to_regclass('public.orgs') is null then
    raise exception 'interests: public.users, public.campuses or public.orgs is missing';
  end if;

  select data_type, is_nullable, column_default into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'users' and column_name = 'interest_kinds';
  if found and (col.data_type <> 'ARRAY' or col.is_nullable <> 'NO'
                or col.column_default is distinct from '''{}''::text[]') then
    raise exception 'interests: users.interest_kinds exists as % (nullable %, default %), not this file''s',
      col.data_type, col.is_nullable, col.column_default;
  end if;

  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE'] loop
      if exists (select 1 from information_schema.role_table_grants
                  where table_schema = 'public' and table_name = 'users'
                    and grantee = r and privilege_type = p) then
        raise exception 'interests: % holds table-level % on users; a column revoke would not keep interest_kinds private', r, p;
      end if;
    end loop;
    if has_column_privilege(r, 'public.orgs', 'tags', 'UPDATE') then
      raise exception 'interests: % can UPDATE orgs.tags; club kinds are checked only by the API', r;
    end if;
  end loop;

  if (select count(*) from public.campuses where id in ('indianapolis', 'iu-bloomington')) <> 2 then
    raise exception 'interests: a listed campus row is missing';
  end if;

  -- Every browser column grant on users, counted now and again in the
  -- post-check: only interest_kinds may change.
  perform set_config('interests.grants_before', (
    select count(*)::text from information_schema.column_privileges
     where table_schema = 'public' and table_name = 'users'
       and grantee in ('anon', 'authenticated')
       and privilege_type in ('SELECT', 'INSERT', 'UPDATE')
       and column_name <> 'interest_kinds'), false);

  raise notice 'interests: pre-flight ok (%)',
    case when col is null then 'column absent' else 'already applied' end;
end $$;

-- 2. The owner-only column ----------------------------------------------------
alter table public.users
  add column if not exists interest_kinds text[] not null default '{}';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.users'::regclass
                    and conname = 'users_interest_kinds_size') then
    alter table public.users
      add constraint users_interest_kinds_size check (cardinality(interest_kinds) <= 24);
  end if;
end $$;

comment on column public.users.interest_kinds is
  'Kinds of clubs the owner is into (src/lib/profile/club-kinds.ts ids). OWNER ONLY: service role reads and writes it for the signed-in owner; never sent to anyone else (Privacy Policy 3b).';

-- 3. No browser role touches it -----------------------------------------------
-- Each privilege names the column. CAREFUL: `revoke select, insert, update
-- (interest_kinds)` would revoke SELECT and INSERT on the WHOLE TABLE (the
-- column list binds only to the privilege before it), which takes every
-- profile column away from signed-in students. The post-check below counts
-- the column grants before and after to catch exactly that.
revoke select (interest_kinds), insert (interest_kinds), update (interest_kinds)
  on public.users from anon, authenticated;

-- 4. Bloomington opens --------------------------------------------------------
update public.campuses set is_open = true where id = 'iu-bloomington';

-- 5. POST-CHECK -----------------------------------------------------------------
do $$
declare
  col record;
  r text;
  p text;
  refused boolean := false;
begin
  select data_type, is_nullable, column_default into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'users' and column_name = 'interest_kinds';
  if not found or col.data_type <> 'ARRAY' or col.is_nullable <> 'NO'
     or col.column_default is distinct from '''{}''::text[]' then
    raise exception 'interests post-check: users.interest_kinds is not as written';
  end if;
  if pg_get_constraintdef((select oid from pg_constraint
                            where conrelid = 'public.users'::regclass
                              and conname = 'users_interest_kinds_size'))
     is distinct from 'CHECK ((cardinality(interest_kinds) <= 24))' then
    raise exception 'interests post-check: users_interest_kinds_size is not as written';
  end if;

  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE'] loop
      if has_column_privilege(r, 'public.users', 'interest_kinds', p) then
        raise exception 'interests post-check: % can % users.interest_kinds', r, p;
      end if;
    end loop;
  end loop;
  if not has_column_privilege('service_role', 'public.users', 'interest_kinds', 'SELECT')
     or not has_column_privilege('service_role', 'public.users', 'interest_kinds', 'UPDATE') then
    raise exception 'interests post-check: service_role lost access to users.interest_kinds';
  end if;
  -- No other browser grant on users moved (see the revoke's comment). The
  -- count is session-level so it survives statements run one at a time.
  if coalesce(current_setting('interests.grants_before', true), '') = '' then
    raise exception 'interests post-check: no pre-flight count in this session; run the file whole';
  end if;
  if (select count(*)::text from information_schema.column_privileges
       where table_schema = 'public' and table_name = 'users'
         and grantee in ('anon', 'authenticated')
         and privilege_type in ('SELECT', 'INSERT', 'UPDATE')
         and column_name <> 'interest_kinds')
     is distinct from current_setting('interests.grants_before', true) then
    raise exception 'interests post-check: browser grants on other users columns changed';
  end if;
  if not has_column_privilege('authenticated', 'public.users', 'handle', 'SELECT')
     or has_table_privilege('authenticated', 'public.users', 'SELECT') then
    raise exception 'interests post-check: authenticated''s column reads on users are not as before';
  end if;
  -- looking_for, the column this one mirrors, is still owner-only.
  if has_column_privilege('authenticated', 'public.users', 'looking_for', 'SELECT') then
    raise exception 'interests post-check: authenticated can SELECT users.looking_for';
  end if;

  -- By behaviour: as `authenticated`, reading the column is refused. The
  -- subtransaction rolls the role back when the refusal is caught; if the
  -- read went through, the raise below aborts the whole file.
  begin
    perform set_config('role', 'authenticated', true);
    perform interest_kinds from public.users limit 1;
  exception when insufficient_privilege then
    refused := true;
  end;
  if not refused then
    raise exception 'interests post-check: authenticated could read users.interest_kinds';
  end if;

  if (select count(*) from public.campuses
       where id in ('indianapolis', 'iu-bloomington') and is_open) <> 2 then
    raise exception 'interests post-check: a listed campus is not open';
  end if;

  perform set_config('interests.grants_before', '', false);
  raise notice 'interests: post-check ok';
end $$;

-- 6. PostgREST learns the new column ----------------------------------------
notify pgrst, 'reload schema';

commit;

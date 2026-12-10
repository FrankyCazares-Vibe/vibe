-- ---------------------------------------------------------------------------
-- 20261210150000_officer_school_email.sql
--
-- PLAIN ENGLISH
-- Running a club needs a confirmed school email (Franky, Dec 6: "Yes,
-- officers only"; built Dec 10 at his "Yes, build it"). Owners and officers
-- (org_members.role 'owner' or 'admin', every role above a plain member) see
-- the people at their events, their names and majors; an account nobody has
-- confirmed can be anyone with a typed address. So the database now refuses
-- to make a person an owner or officer unless public.users.school_verified is
-- true (set only by /api/auth/school-email/confirm-code, when the person types
-- the code sent to their school email). Everybody else keeps "join first"
-- (Dec 2): joining, following, RSVPs and check-ins are NOT touched.
-- Launch check D8 (launch-criteria.md): an unconfirmed test account tries to
-- become an officer and to use a setup link; both must fail. This file is the
-- real boundary; the app refuses first with its own words.
--
-- WHAT IT DOES
--   1. PRE-FLIGHT (in the transaction): users.school_verified is a boolean
--      that can't be null; the role CHECK still reads owner / admin / member
--      (a new role means this file's idea of "officer" is out of date: stop);
--      the function, if a second run finds it, reads exactly as this file
--      makes it and is owned by the applying role; and NO current owner or
--      officer is unconfirmed (production has none: its one membership is
--      SAE's owner, who is confirmed, so nobody is grandfathered or demoted).
--   2. public.org_members_officer_school_email(): a trigger function, SECURITY
--      DEFINER with search_path '' (it reads one boolean from public.users,
--      whoever writes the row). It refuses with P0001 and a message starting
--      [vibe:officer_needs_school_email] (the [vibe:school_email_only] pattern
--      of 20261130100000) when a row ends up as an owner or officer for a
--      person whose school_verified is not true, and the write GRANTS
--      something:
--        an INSERT as owner or admin;
--        an UPDATE that moves the role UP (member -> admin, member -> owner,
--          admin -> owner: handing a club over is a grant too);
--        an UPDATE that moves an owner or officer row to another person or
--          another club (user_id or org_id changes).
--      It never refuses a demotion, a removal (DELETE fires nothing here), a
--      title change, or a write that leaves the role where it was.
--   3. The trigger: BEFORE INSERT OR UPDATE OF role, user_id, org_id, FOR EACH
--      ROW. (UPDATE OF role alone would let a user_id or org_id swap through
--      without firing.)
--   4. POST-CHECK (in the transaction; any miss aborts the whole file): the
--      definition (md5), SECURITY DEFINER plpgsql with search_path '', owned
--      by the applying role; the trigger exactly as written and enabled; the
--      standing rule (20260922090000) over every public function; still no
--      unconfirmed owner or officer; and BY BEHAVIOUR, in one subtransaction
--      rolled back by a private SQLSTATE (P0C17): an unconfirmed person's
--      officer and owner inserts and promotions are refused, as postgres AND
--      as service_role; a plain member row goes through; a confirmed person's
--      go through; a demotion, a title change and a removal go through for a
--      person who is no longer confirmed; a user_id or org_id swap onto an
--      unconfirmed person is refused; and a setup link
--      (club_link_redeem_setup) refuses an unconfirmed person, leaves the link
--      unused, and makes a confirmed person the new club's owner.
--   5. notify pgrst.
--
-- NO BYPASS. The service role obeys it too: the app's routes, the founders'
-- admin tools and every SECURITY DEFINER function (club_link_redeem_setup is
-- the only one that writes org_members today) all write through the table,
-- and the trigger fires for every role. The only way past is confirming the
-- school email. A founder who needs to hand a club to someone confirms that
-- person first.
--
-- NO NEW CALLABLE FUNCTION. The function returns trigger, so the EXECUTE-
-- grant rule does not apply (20261207120000's note); it keeps the default
-- grants, and nothing is revoked from an API role (that crashes this image).
--
-- WHAT IT DOES NOT DO. An officer who later loses their confirmation (a ban
-- scrambles the school email) stays an officer until demoted or removed: the
-- rule is checked when a role is granted, as Franky's decision says. The
-- moderation tools already lock a banned account out.
--
-- LIVE STATE: local stack only (supabase_db_vibe, Dec 10, 2026). Production
-- was NOT read or touched by this session; the plan's count (one membership,
-- SAE's owner, confirmed) is the founder's read-only count.
--
-- PRE-FLIGHT (read-only, on production, before applying; counts and catalog
-- only, no person's record). Expected answers in brackets.
--   1. Owners and officers, and how many are unconfirmed [1 | 0]:
--     select count(*) filter (where m.role in ('owner', 'admin')) as officers,
--            count(*) filter (where m.role in ('owner', 'admin')
--                               and not coalesce(u.school_verified, false)) as unconfirmed
--       from public.org_members m left join public.users u on u.id = m.user_id;
--   2. The role CHECK [CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text])))]:
--     select pg_get_constraintdef(oid) from pg_constraint
--      where conrelid = 'public.org_members'::regclass and conname = 'org_members_role_check';
--   3. The column [boolean | NO | false]:
--     select data_type, is_nullable, column_default from information_schema.columns
--      where table_schema = 'public' and table_name = 'users' and column_name = 'school_verified';
--   4. Nothing by these names yet [null | 0]:
--     select to_regprocedure('public.org_members_officer_school_email()'),
--            (select count(*) from pg_trigger where tgname = 'org_members_officer_school_email');
--   5. Every function that writes org_members [one row:
--      public.club_link_redeem_setup(uuid,uuid,text,text) | bfc2126ee93f7cf0d6687f1175fe84d4]:
--     select p.oid::regprocedure, md5(pg_get_functiondef(p.oid)) from pg_proc p
--      where p.pronamespace not in ('pg_catalog'::regnamespace, 'information_schema'::regnamespace)
--        and p.prokind = 'f'
--        and p.prosrc ~* '(insert\s+into\s+(public\.)?org_members|update\s+(public\.)?org_members)';
--      A second row is a writer this file has not read: stop and read it.
--   6. The probes have people to work with [orgs >= 1 | people >= 2]: a club,
--      and two accounts (with a sign-in row) that are not its members.
--     select (select count(*) from public.orgs) as orgs,
--            (select count(*) from public.users u
--              where exists (select 1 from auth.users a where a.id = u.id)
--                and not exists (select 1 from public.org_members m
--                                 where m.user_id = u.id
--                                   and m.org_id = (select o.id from public.orgs o
--                                                    order by o.created_at, o.id limit 1))) as people;
--      Fewer: the behaviour probe is skipped with a NOTICE (a fresh local
--      reset); on production that would mean the probe proved nothing.
--
-- HOW TO APPLY. Locally:
--   docker exec -i supabase_db_vibe psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261210150000_officer_school_email.sql
-- On production only the main session applies it, after the founder says yes,
-- with the connector's apply_migration (the body between begin and commit,
-- in one call), then renames the connector's auto-timestamp row. It must say
-- UPDATE 1:
--   update supabase_migrations.schema_migrations
--      set version = '20261210150000', name = 'officer_school_email'
--    where name = 'officer_school_email';
-- Never `supabase db push`. The behaviour probe briefly changes and restores
-- two accounts' school_verified and makes a throwaway setup link and club,
-- all inside one subtransaction that always rolls back; nothing is kept and
-- nothing about a person is printed.
--
-- DEPLOY ORDER: the app first, then this file. Either order is safe:
--   new app, old database  the routes refuse an unconfirmed person before
--                          writing, with the words and the confirm button.
--   old app, new database  the refusal is right, but the old routes don't know
--                          the tag and say "Couldn't start the club. Try
--                          again." (founding undoes its club row; a setup link
--                          stays unused).
--
-- POST-CHECK (read-only, right after applying). Expected in brackets.
--   1. PRE-FLIGHT 1 [1 | 0], PRE-FLIGHT 5 [the same one row and md5].
--   2. The function and trigger [95b2a8610fdf509acc729d86f4fdfcd3 | t | postgres, and the trigger
--      definition below]:
--     select md5(pg_get_functiondef('public.org_members_officer_school_email()'::regprocedure)),
--            p.prosecdef, pg_get_userbyid(p.proowner)
--       from pg_proc p where p.oid = 'public.org_members_officer_school_email()'::regprocedure;
--     select pg_get_triggerdef(oid), tgenabled from pg_trigger
--      where tgname = 'org_members_officer_school_email';
--   3. After deploy: an unconfirmed test account is refused at Start a club,
--      at a setup link, and when an officer promotes it (launch check D8).
--
-- ROLLBACK (puts back "anyone can be made an officer"; ask first):
--   drop trigger if exists org_members_officer_school_email on public.org_members;
--   drop function if exists public.org_members_officer_school_email();
--   delete from supabase_migrations.schema_migrations where version = '20261210150000';
-- The delete must say DELETE 1. The app's own checks stay.
-- ---------------------------------------------------------------------------

begin;

set local lock_timeout = '5s';

-- 1. PRE-FLIGHT ---------------------------------------------------------------
do $$
declare
  fn  regprocedure := to_regprocedure('public.org_members_officer_school_email()');
  got text;
  n   bigint;
begin
  if not exists (select 1 from pg_attribute a
                  where a.attrelid = 'public.users'::regclass and a.attname = 'school_verified'
                    and not a.attisdropped and a.attnotnull and a.atttypid = 'boolean'::regtype) then
    raise exception 'officer-school-email: public.users.school_verified is not a non-null boolean; re-read it first';
  end if;

  select pg_get_constraintdef(c.oid) into got
    from pg_constraint c
   where c.conrelid = 'public.org_members'::regclass and c.conname = 'org_members_role_check';
  if got is distinct from 'CHECK ((role = ANY (ARRAY[''owner''::text, ''admin''::text, ''member''::text])))' then
    raise exception 'officer-school-email: the role CHECK reads %; this file knows owner / admin / member only', coalesce(got, '(missing)');
  end if;

  if fn is not null then
    got := md5(pg_get_functiondef(fn));
    if got <> '95b2a8610fdf509acc729d86f4fdfcd3' then
      raise exception 'officer-school-email: org_members_officer_school_email drifted (md5 %); re-read it first', got;
    end if;
    if (select pg_get_userbyid(p.proowner) from pg_proc p where p.oid = fn) <> current_user then
      raise exception 'officer-school-email: the function is not owned by % (the applying role); stop and ask', current_user;
    end if;
  end if;

  -- Nobody is grandfathered: every current owner and officer is confirmed.
  select count(*) into n
    from public.org_members m
    left join public.users u on u.id = m.user_id
   where m.role in ('owner', 'admin') and not coalesce(u.school_verified, false);
  if n > 0 then
    raise exception 'officer-school-email: % owner or officer row(s) belong to an unconfirmed account; decide about them first', n;
  end if;

  raise notice 'officer-school-email: pre-flight ok (%)',
    case when fn is null then 'first run' else 'already applied' end;
end $$;

-- 2. THE RULE -------------------------------------------------------------------
-- The body carries no comments (the connector once dropped comments inside
-- function bodies, Oct 21, and the md5 below must read the same on production).
-- Ranks: member 0, admin 1, owner 2. Anything above 0 runs the club.
create or replace function public.org_members_officer_school_email()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_new integer := case new.role when 'owner' then 2 when 'admin' then 1 else 0 end;
  v_old integer;
begin
  if v_new = 0 then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    v_old := case old.role when 'owner' then 2 when 'admin' then 1 else 0 end;
    if v_new <= v_old and new.user_id = old.user_id and new.org_id = old.org_id then
      return new;
    end if;
  end if;
  if coalesce((select u.school_verified from public.users u where u.id = new.user_id), false) then
    return new;
  end if;
  raise exception using
    errcode = 'P0001',
    message = '[vibe:officer_needs_school_email] Running a club needs a confirmed school email.';
end
$$;

-- 3. THE TRIGGER ------------------------------------------------------------------
drop trigger if exists org_members_officer_school_email on public.org_members;
create trigger org_members_officer_school_email
  before insert or update of role, user_id, org_id on public.org_members
  for each row execute function public.org_members_officer_school_email();

comment on function public.org_members_officer_school_email() is
  'Owners and officers need a confirmed school email (20261210150000). Refuses with P0001 [vibe:officer_needs_school_email] when an org_members row is inserted as owner/admin, or its role moves up, or an owner/admin row moves to another person or club, and the person''s users.school_verified is not true. Never refuses a demotion, a removal or a title change. No bypass: fires for every role, service_role included.';
comment on trigger org_members_officer_school_email on public.org_members is
  'Owners and officers need a confirmed school email (20261210150000); see the function.';

-- 4. POST-CHECK inside the transaction: any miss aborts the whole file --------
do $$
declare
  fn  regprocedure := 'public.org_members_officer_school_email()'::regprocedure;
  bad text := '';
  got text;
begin
  got := md5(pg_get_functiondef(fn));
  if got <> '95b2a8610fdf509acc729d86f4fdfcd3' then
    bad := bad || format(' org_members_officer_school_email reads md5 %s;', got);
  end if;
  if not exists (select 1 from pg_proc p where p.oid = fn and p.prosecdef and p.provolatile = 'v'
                   and p.prorettype = 'trigger'::regtype
                   and p.prolang = (select oid from pg_language where lanname = 'plpgsql')
                   and p.proconfig = array['search_path=""']
                   and pg_get_userbyid(p.proowner) = current_user) then
    bad := bad || ' the function is not a SECURITY DEFINER plpgsql trigger function, volatile, search_path '''', owned by the applying role;';
  end if;

  select string_agg(pg_get_triggerdef(t.oid) || ' enabled=' || t.tgenabled::text, '; ') into got
    from pg_trigger t
   where t.tgrelid = 'public.org_members'::regclass and t.tgfoid = fn;
  if got is distinct from 'CREATE TRIGGER org_members_officer_school_email BEFORE INSERT OR UPDATE OF role, user_id, org_id ON public.org_members FOR EACH ROW EXECUTE FUNCTION org_members_officer_school_email() enabled=O' then
    bad := bad || format(' the trigger reads: %s;', coalesce(got, '(missing)'));
  end if;

  -- The standing rule (20260922090000, no exception since 20261210130000).
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into got
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
     and format_type(p.prorettype, null) not in ('trigger', 'event_trigger')
     and (not has_function_privilege('anon', p.oid, 'EXECUTE')
          or not has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if got is not null then
    bad := bad || format(' the standing rule: %s deny EXECUTE to anon or authenticated;', got);
  end if;

  if exists (select 1 from public.org_members m
               left join public.users u on u.id = m.user_id
              where m.role in ('owner', 'admin') and not coalesce(u.school_verified, false)) then
    bad := bad || ' an unconfirmed account holds an owner or officer row;';
  end if;

  if bad <> '' then
    raise exception 'officer-school-email post-check failed:%', bad;
  end if;
  raise notice 'officer-school-email: definition, trigger and grants ok';
end $$;

-- 4b. BY BEHAVIOUR. Every step runs in its own subtransaction (a refused step
-- undoes only itself), and all of them sit in one block that the private
-- SQLSTATE P0C17 rolls back: the two accounts' school_verified, the rows, the
-- role switch, the throwaway setup link and its club. Nothing is kept, and
-- nothing about either account is printed. A step reads 'refused' only for
-- this file's own P0001 tag; any other error fails the post-check.
do $$
declare
  o     uuid;
  p     uuid;
  q     uuid;
  l     uuid := gen_random_uuid();
  ids   uuid[];
  r0    text := current_setting('role', true);
  steps text[];
  step  text[];
  got   text;
  ok    boolean;
  bad   text := '';
  ran   integer := 0;
  m     text := 'update public.org_members set %s where org_id = %L and user_id = %L';
  v     text := 'update public.users set school_verified = %s where id = %L';
begin
  select x.id into o from public.orgs x order by x.created_at, x.id limit 1;
  select array_agg(z.id order by z.created_at, z.id) into ids
    from (select u.id, u.created_at from public.users u
           where exists (select 1 from auth.users a where a.id = u.id)
             and not exists (select 1 from public.org_members x where x.org_id = o and x.user_id = u.id)
           order by u.created_at, u.id limit 2) z;
  if o is null or coalesce(array_length(ids, 1), 0) < 2 then
    raise notice 'officer-school-email: no club or fewer than two other accounts; behaviour probe skipped';
    return;
  end if;
  p := ids[1];
  q := ids[2];

  -- [what, sql, expected: ok | refused | true]
  steps := array[
    array['p unconfirmed', format(v, 'false', p), 'ok'],
    array['q unconfirmed', format(v, 'false', q), 'ok'],
    array['insert as officer, unconfirmed', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''admin'')', o, p), 'refused'],
    array['insert as owner, unconfirmed', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner'')', o, p), 'refused'],
    array['insert as member, unconfirmed', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''member'')', o, p), 'ok'],
    array['member -> officer, unconfirmed', format(m, 'role = ''admin''', o, p), 'refused'],
    array['member -> owner, unconfirmed', format(m, 'role = ''owner''', o, p), 'refused'],
    array['as service_role', 'set local role service_role', 'ok'],
    array['service_role: member -> officer, unconfirmed', format(m, 'role = ''admin''', o, p), 'refused'],
    array['service_role: insert as owner, unconfirmed', format('insert into public.org_members (org_id, user_id, role) values (%L, %L, ''owner'')', o, q), 'refused'],
    array['back to the applying role', 'reset role', 'ok'],
    array['p confirmed', format(v, 'true', p), 'ok'],
    array['as service_role again', 'set local role service_role', 'ok'],
    array['service_role: member -> officer, confirmed', format(m, 'role = ''admin''', o, p), 'ok'],
    array['back again', 'reset role', 'ok'],
    array['officer -> owner, confirmed', format(m, 'role = ''owner''', o, p), 'ok'],
    array['owner -> officer (a demotion)', format(m, 'role = ''admin''', o, p), 'ok'],
    array['p no longer confirmed', format(v, 'false', p), 'ok'],
    array['officer -> owner, no longer confirmed', format(m, 'role = ''owner''', o, p), 'refused'],
    array['a title, no longer confirmed', format(m, 'title = ''Probe'', title_set_at = now()', o, p), 'ok'],
    array['the same role again', format(m, 'role = ''admin''', o, p), 'ok'],
    array['an officer row moved to q', format(m, format('user_id = %L', q), o, p), 'refused'],
    array['officer -> member (a demotion)', format(m, 'role = ''member''', o, p), 'ok'],
    array['removed', format('delete from public.org_members where org_id = %L and user_id = %L', o, p), 'ok'],
    array['q has no row', format('select not exists (select 1 from public.org_members where org_id = %L and user_id = %L)', o, q), 'true'],
    array['a throwaway setup link', format('insert into public.club_links (id, kind, code_hash, club_name, club_handle, max_signups, expires_at) values (%L, ''setup'', encode(sha256(convert_to(%L, ''UTF8'')), ''hex''), ''Officer probe'', ''officer-probe'', 1, now() + interval ''1 day'')', l, l), 'ok'],
    array['the setup link, unconfirmed', format('select public.club_link_redeem_setup(%L, %L, null, '''')', l, p), 'refused'],
    array['the link stays unused, no club', format('select used_at is null and org_id is null from public.club_links where id = %L', l), 'true'],
    array['p confirmed again', format(v, 'true', p), 'ok'],
    array['the setup link, confirmed', format('select public.club_link_redeem_setup(%L, %L, null, '''')', l, p), 'ok'],
    array['p owns the new club', format('select exists (select 1 from public.club_links k join public.org_members x on x.org_id = k.org_id where k.id = %L and k.used_by = %L and x.user_id = %L and x.role = ''owner'')', l, p, p), 'true'],
    array['p no longer confirmed again', format(v, 'false', p), 'ok'],
    array['an owner row moved to another club', format('update public.org_members set org_id = %L where user_id = %L and org_id = (select org_id from public.club_links where id = %L)', o, p, l), 'refused']
  ];

  begin
    foreach step slice 1 in array steps loop
      ran := ran + 1;
      begin
        if step[3] = 'true' then
          execute step[2] into ok;
          got := coalesce(ok::text, 'null');
        else
          execute step[2];
          got := 'ok';
        end if;
      exception
        when sqlstate 'P0001' then
          got := case when sqlerrm like '[vibe:officer_needs_school_email] %' then 'refused'
                      else 'P0001 ' || sqlerrm end;
        when others then
          got := sqlstate || ' ' || sqlerrm;
      end;
      if got is distinct from step[3] then
        bad := bad || format(' %s: %s (wanted %s);', step[1], got, step[3]);
      end if;
    end loop;
    raise exception using errcode = 'P0C17', message = coalesce(nullif(bad, ''), 'ok');
  exception when sqlstate 'P0C17' then
    bad := sqlerrm;
  end;

  if bad is distinct from 'ok' or ran <> array_length(steps, 1) then
    raise exception 'officer-school-email: the behaviour probe (% of % steps):%', ran, array_length(steps, 1), bad;
  end if;
  if exists (select 1 from public.club_links where id = l)
     or current_setting('role', true) is distinct from r0 then
    raise exception 'officer-school-email: the probe left something behind';
  end if;
  raise notice 'officer-school-email: post-check ok (% behaviour steps)', ran;
end $$;

-- 5. tell PostgREST (delivered at commit) -------------------------------------
notify pgrst, 'reload schema';

commit;

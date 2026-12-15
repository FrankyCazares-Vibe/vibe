/**
 * Drift tests for 20261215100000_event_updates_and_handover.sql, read as text
 * (Dec 14, 2026). The file was applied twice on the local stack; its behaviour
 * is checked there by its own post-check, scripts/sql/event-updates-handover-check.sql
 * (one transaction, rolled back) and scripts/sql/event-updates-handover-race.sh
 * (two sessions at once). These keep a later edit from quietly undoing that.
 *
 * Run with:
 *   node --test src/lib/events/event-updates-migration.test.ts
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const { EVENT_UPDATE_LIMIT, EVENT_UPDATE_MAX } = (await import("./event-updates.ts" as string)) as typeof import("./event-updates");

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");
/** What Postgres runs: the file without its `--` notes, spaces squeezed, lower case. */
const squash = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

const FILE = "20261215100000_event_updates_and_handover.sql";
const RAW = read(`supabase/migrations/${FILE}`);
const code = squash(RAW);

const FUNCTIONS = {
  event_update_audience: "uuid,uuid",
  event_update_send: "uuid,uuid,uuid,text",
  event_update_remove: "uuid,uuid",
  org_handover_accept: "uuid,uuid,uuid",
  org_handovers_drop_on_role_change: "",
  org_handovers_check_people: "",
  org_handovers_drop_offer_notice: "",
} as const;
type Fn = keyof typeof FUNCTIONS;
const CALLABLE = (Object.keys(FUNCTIONS) as Fn[]).filter((f) => !f.startsWith("org_handovers_"));

/** A function's `$$` body, exactly as the file has it. */
function rawBody(name: Fn): string {
  const at = RAW.indexOf(`create or replace function public.${name}(`);
  assert.ok(at >= 0, `${name} is created`);
  const open = RAW.indexOf("as $$", at) + 5;
  return RAW.slice(open, RAW.indexOf("$$;", open));
}
const body = (name: Fn) => squash(rawBody(name));
/** `parts` all appear in `text`, one after the other. */
function inOrder(text: string, parts: string[]) {
  let from = 0;
  for (const p of parts) {
    const at = text.indexOf(p, from);
    assert.ok(at >= 0, `"${p}" comes after the one before it`);
    from = at + p.length;
  }
}

test("one transaction, lock timeout first, PostgREST told at the end, nothing after it in the folder undoes it", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((code.match(/\bcommit;/g) ?? []).length, 1);
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
  const dir = new URL("supabase/migrations/", root);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x > FILE)) {
    const later = squash(readFileSync(new URL(f, dir), "utf8"));
    for (const n of Object.keys(FUNCTIONS)) assert.ok(!later.includes(`function public.${n}(`), `${f} restates ${n}: move these tests to it`);
  }
});

test("safe to run twice: if not exists, create or replace, drop the trigger first", () => {
  // Up to the post-check, whose texts quote the definitions it expects.
  const made = squash(RAW.split("-- 8. POST-CHECK inside")[0]);
  assert.ok(made.length < code.length && made.includes("create or replace function public.org_handover_accept("));
  assert.doesNotMatch(made, /create (unique )?index (?!if not exists)/);
  assert.doesNotMatch(made, /create table (?!if not exists)/);
  assert.doesNotMatch(made, /create function/);
  assert.doesNotMatch(made, /add column (?!if not exists)/);
  inOrder(code, ["drop trigger if exists org_handovers_drop_on_role_change on public.org_members;", "create trigger org_handovers_drop_on_role_change"]);
  inOrder(code, ["drop trigger if exists org_handovers_check_people on public.org_handovers;", "create trigger org_handovers_check_people"]);
  inOrder(code, ["drop trigger if exists org_handovers_drop_offer_notice on public.org_handovers;", "create trigger org_handovers_drop_offer_notice"]);
});

test("every function: no comment inside, SECURITY DEFINER, empty search_path, and the md5 both checks pin", () => {
  for (const [name, args] of Object.entries(FUNCTIONS) as [Fn, string][]) {
    const raw = rawBody(name);
    assert.ok(!raw.includes("--") && !raw.includes("/*"), `${name}: the connector drops comments`);
    const head = code.slice(code.indexOf(`create or replace function public.${name}(`));
    assert.match(head.slice(0, head.indexOf("as $$")), /security definer set search_path = '' $/, name);
    const md5 = createHash("md5").update(raw).digest("hex");
    const pinned = [...RAW.matchAll(new RegExp(`'public\\.${name}\\(${args}\\)',\\s*'([0-9a-f]{32})'`, "g"))].map((m) => m[1]);
    assert.deepEqual(pinned, [md5, md5], `${name}: the pre-flight and the post-check`);
  }
});

test("callable functions: EXECUTE stays with the API roles, and the body refuses them first", () => {
  for (const name of CALLABLE) {
    assert.ok(body(name).split(" begin ")[1]?.startsWith("if current_setting('role', true) in ('anon', 'authenticated') then raise exception 'not allowed' using errcode = '42501'; end if;")
      || body(name).startsWith("begin if current_setting('role', true) in ('anon', 'authenticated') then raise exception 'not allowed' using errcode = '42501'; end if;"), name);
    const sig = `public.${name}(${FUNCTIONS[name].split(",").join(", ")})`;
    assert.ok(code.includes(`revoke all on function ${sig} from public; grant execute on function ${sig} to anon, authenticated, service_role;`), name);
  }
  assert.doesNotMatch(code, /revoke [^;]* on function [^;]* from [^;]*(anon|authenticated|service_role)/);
});

test("the two tables: RLS on, no policy, nothing for a browser, the service role exactly as the contract says", () => {
  for (const [table, grant] of [["event_updates", "select, delete"], ["org_handovers", "select, insert, delete"]]) {
    inOrder(code, [
      `alter table public.${table} enable row level security;`,
      `revoke all on public.${table} from anon, authenticated, service_role;`,
      `grant ${grant} on public.${table} to service_role;`,
    ]);
    assert.equal([...code.matchAll(new RegExp(`grant [a-z, ]+ on public\\.${table} to`, "g"))].length, 1);
  }
  assert.ok(!code.includes("create policy"));
});

test("an update: the app's length, trimmed, kept apart from its sender", () => {
  assert.ok(code.includes(`char_length(body) between 1 and ${EVENT_UPDATE_MAX} and body = btrim(body, e' \\t\\n\\r')`));
  assert.ok(body("event_update_send").includes(`if char_length(v_body) not between 1 and ${EVENT_UPDATE_MAX} then`));
  assert.ok(code.includes("sent_by uuid references public.users (id) on delete set null"));
  assert.ok(code.includes("removed_by uuid references public.users (id) on delete set null"));
  assert.ok(code.includes("event_update_id uuid references public.event_updates (id) on delete cascade"));
  assert.ok(code.includes("on public.notifications (user_id, event_update_id) where event_update_id is not null;"));
});

test("who it reaches: Going only, not the sender, nobody restricted, and the event's own rule", () => {
  const b = body("event_update_audience");
  assert.ok(b.includes("where r.event_id = p_event and r.status = 'going' and r.user_id is distinct from p_officer"));
  assert.ok(b.includes("not exists (select 1 from public.account_restrictions x where x.user_id = r.user_id and x.lifted_at is null and x.starts_at <= now() and (x.ends_at is null or x.ends_at > now()))"));
  assert.ok(b.includes("and public.event_audience_ok(p_event, r.user_id)"));
  assert.ok(!b.includes("maybe") && !b.includes("org_followers"));
});

test("a send: the event is locked before the count, a retry answers before any refusal, removed ones count", () => {
  const b = body("event_update_send");
  assert.ok(b.includes(`c_limit constant integer := ${EVENT_UPDATE_LIMIT};`));
  inOrder(b, [
    "for no key update",
    "into v_used from public.event_updates x where x.event_id = p_event;",
    "'already'",
    "e.deleted_at is not null",
    "'forbidden'",
    "'restricted'",
    "'unverified'",
    "'ended'",
    "'limit'",
    "public.event_update_audience(p_event, p_officer)",
    "'nobody'",
    "insert into public.event_updates",
    "insert into public.notifications",
    "insert into public.club_log (org_id, actor_id, kind, subject_id, detail) values (e.org_id, p_officer, 'event_update_sent', p_event,",
    "'sent'",
  ]);
  assert.equal((b.match(/insert into public\.club_log/g) ?? []).length, 1, "one line, on 'sent' only");
  assert.ok(b.indexOf("insert into public.club_log") > b.lastIndexOf("'already'"), "never on a retry");
  assert.ok(!/club_log[^;]*v_body/.test(b), "never the words");
  assert.ok(b.includes("m.role in ('owner', 'admin') and p.school_verified"));
  assert.ok(b.includes("select p.id, e.creator_id, 'event_update', e.org_id, p_event, e.title, e.starts_at, p_id"), "the creator is the actor, never the sender");
});

test("taking one down keeps the row and deletes its notices; an officer's takedown is in the Club log", () => {
  const b = body("event_update_remove");
  inOrder(b, [
    "for update",
    "v_officer := exists (select 1 from public.org_members m where m.org_id = u.org_id and m.user_id = p_user and m.role in ('owner', 'admin'));",
    "'forbidden'",
    "'already'",
    "set removed_at = now(), removed_by = p_user",
    "delete from public.notifications n where n.event_update_id = p_update;",
    "if v_officer then insert into public.club_log (org_id, actor_id, kind, subject_id, detail) select u.org_id, p_user, 'event_update_removed', u.event_id,",
    "'removed'",
  ]);
  assert.ok(!b.includes("delete from public.event_updates"));
  assert.ok(!/club_log[^;]*body/.test(b), "never the words");
});

test("the Club log title is made plain the way entry.ts cleanText does it: JS whitespace runs to one space, trimmed, cut", () => {
  // entry.ts imports ./kinds without an extension, so it is read as text here.
  const TITLE_MAX = Number(/export const TITLE_MAX = (\d+);/.exec(read("src/lib/club-log/entry.ts"))?.[1]);
  assert.ok(TITLE_MAX > 0);
  assert.ok(read("src/lib/club-log/entry.ts").includes('const flat = v.replace(/\\s+/g, " ").trim();'), "entry.ts still cleans this way");
  const plain = `jsonb_strip_nulls(jsonb_build_object('title', nullif(left(btrim(regexp_replace(coalesce(`;
  const ws = `'[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+', ' ', 'g'), ' '), ${TITLE_MAX}), '')))`;
  for (const name of ["event_update_send", "event_update_remove"] as const) {
    assert.ok(body(name).includes(plain), name);
    assert.ok(body(name).includes(ws), name);
  }
  // Every character JS's \s matches is in that class, and nothing else.
  const listed = [9, 10, 11, 12, 13, 32, 0xa0, 0x1680, ...Array.from({ length: 11 }, (_, i) => 0x2000 + i), 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
  const js = Array.from({ length: 0x10000 }, (_, c) => c).filter((c) => /\s/.test(String.fromCharCode(c)));
  assert.deepEqual(js, listed);
});

test("one owner per club, and the pre-flight stops only on two", () => {
  assert.ok(code.includes("create unique index if not exists org_members_one_owner on public.org_members (org_id) where role = 'owner';"));
  assert.ok(code.includes("where m.role = 'owner' group by m.org_id having count(*) > 1"));
  assert.ok(code.includes("alter table public.orgs add column if not exists owner_changed_at timestamptz;"));
});

test("an offer: one per club, 7 days, gone with either person or a role change", () => {
  assert.ok(code.includes("org_id uuid primary key references public.orgs (id) on delete cascade"));
  assert.ok(code.includes("expires_at timestamptz not null default now() + interval '7 days'"));
  for (const side of ["from", "to"]) {
    assert.ok(code.includes(`foreign key (org_id, ${side}_user) references public.org_members (org_id, user_id) on delete cascade`), side);
  }
  assert.ok(code.includes("after update of role on public.org_members for each row when (old.role is distinct from new.role)"));
  assert.ok(body("org_handovers_drop_on_role_change").includes("(h.from_user = new.user_id or h.to_user = new.user_id)"));
});

test("however an offer ends, its Otto row goes with it (and the queued push with the row)", () => {
  assert.ok(code.includes("create trigger org_handovers_drop_offer_notice after delete on public.org_handovers for each row execute function public.org_handovers_drop_offer_notice();"));
  assert.equal(
    body("org_handovers_drop_offer_notice"),
    "begin delete from public.notifications n where n.type = 'club_handover_offer' and n.user_id = old.to_user and n.org_id = old.org_id; return null; end",
  );
});

test("a new offer: the club and both people are locked and read again, so a late one is refused", () => {
  assert.ok(code.includes("create trigger org_handovers_check_people after insert on public.org_handovers for each row execute function public.org_handovers_check_people();"));
  const b = body("org_handovers_check_people");
  inOrder(b, [
    "from public.orgs o where o.id = new.org_id for share;",
    "order by m.user_id for share;",
    "v_owner is distinct from new.from_user",
    "m.user_id = new.from_user and m.role = 'owner'",
    "'org_handovers: owner_only' using errcode = '23514'",
    "v_hidden is not null",
    "'org_handovers: club_hidden' using errcode = '23514'",
    "m.user_id = new.to_user and m.role = 'admin'",
    "'org_handovers: not_officer' using errcode = '23514'",
  ]);
});

test("an accept: club, members, offer; the offer goes before the roles move; the old owner first", () => {
  const b = body("org_handover_accept");
  inOrder(b, [
    "from public.orgs o where o.id = p_org for no key update",
    "'already'",
    "'hidden'",
    "order by m.user_id for no key update",
    "where h.org_id = p_org and h.id = p_offer and h.to_user = p_user for update",
    "'gone'",
    "'expired'",
    "x.user_id in (v_owner, p_user)",
    "'restricted'",
    "'needs_school_email'",
    "delete from public.org_handovers h where h.org_id = p_org;",
    "set role = 'admin' where m.org_id = p_org and m.user_id = v_owner and m.role = 'owner';",
    "set role = 'owner' where m.org_id = p_org and m.user_id = p_user and m.role = 'admin';",
    "set owner_id = p_user, owner_changed_at = now() where o.id = p_org;",
    "values (p_org, v_owner, 'owner_changed', p_user);",
    "return 'accepted';",
  ]);
});

test("the two checking scripts stay local: psql only, rolled back or cleaned up", () => {
  const check = read("scripts/sql/event-updates-handover-check.sql");
  assert.ok(check.trimEnd().endsWith("rollback;"));
  assert.ok(check.includes("\\set ON_ERROR_STOP on") && check.includes("inet_server_addr() is not null"));
  assert.ok(!/^commit;/m.test(check));
  const race = read("scripts/sql/event-updates-handover-race.sh");
  assert.ok(race.includes("C=supabase_db_vibe") && race.includes("trap finish EXIT"));
  for (const bad of ["SUPABASE_URL", "DATABASE_URL", "supabase.co", "-h "]) assert.ok(!race.includes(bad), bad);
});

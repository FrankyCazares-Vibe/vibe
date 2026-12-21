/**
 * Drift tests for 20261216100000_friends_going_and_attendance.sql, read as
 * text (Dec 16, 2026). The file was applied on the local stack; its own
 * post-check proved the behaviour there (70 steps, rolled back), and broken
 * copies of each rule failed that check. These keep a later edit from
 * quietly undoing it:
 *   - both bodies are pinned by md5 in the post-check, as the file has them;
 *   - every rule of handoffs/2026-12-16-club-four/SPEC.md sections 2 and 3 is
 *     in the body that answers for it;
 *   - the restriction clause is event_checkin_state's, word for word;
 *   - grants follow the standing rule: PUBLIC loses EXECUTE, the API roles
 *     keep it, and the switch table is the server's alone.
 *
 * Run with:
 *   node --test src/lib/events/friends-attendance-migration.test.ts
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const dir = new URL("../../../supabase/migrations/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, dir), "utf8");
/** What Postgres runs: no `--` notes, spaces squeezed, lower case. */
const squash = (sql: string) => sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
const md5 = (s: string) => createHash("md5").update(s).digest("hex");

const FILE = "20261216100000_friends_going_and_attendance.sql";
const RAW = read(FILE);
const code = squash(RAW);
const MINE = ["event_friends_going", "club_term_attendance"] as const;

/** A function's body between its dollar quotes, exactly as `file` has it (= prosrc). */
function rawBody(file: string, name: string): string {
  const text = read(file);
  const at = text.search(new RegExp(`create (?:or replace )?function public\\.${name}\\(`));
  assert.ok(at >= 0, `${name} is in ${file}`);
  const tag = /as (\$[a-z]*\$)/.exec(text.slice(at))?.[1];
  assert.ok(tag, `${name}: its dollar quote`);
  const open = text.indexOf(`as ${tag}`, at) + 3 + tag.length;
  return text.slice(open, text.indexOf(`${tag};`, open));
}
const body = (name: string) => squash(rawBody(FILE, name));

/** event_checkin_state's "not under an active restriction" clause, about `who`, with the table as x. */
function restriction(who: string): string {
  const src = squash(rawBody("20261214100000_checkin_count_restricted.sql", "event_checkin_state"));
  const clause =
    "not exists (select 1 from public.account_restrictions r where r.user_id = c.user_id and r.lifted_at is null and r.starts_at <= now() and (r.ends_at is null or r.ends_at > now()))";
  assert.equal(src.split(clause).length, 2, "the clause is where 20261214100000 left it");
  return clause.replace("restrictions r ", "restrictions x ").replaceAll("r.", "x.").replace("x.user_id = c.user_id", `x.user_id = ${who}`);
}

test("one transaction, lock timeout first, PostgREST told at the end", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.equal((code.match(/\bbegin;/g) ?? []).length, 1);
  assert.equal((code.match(/\bcommit;/g) ?? []).length, 1);
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
  assert.ok(code.includes("raise exception using errcode = 'p0c42'") && code.includes("exception when sqlstate 'p0c42' then bad := sqlerrm;"));
  assert.ok(!RAW.includes("\\u"), "no backslash-u: the connector decodes it");
  assert.doesNotMatch(code, /\b(drop function|drop table|create or replace function|create policy|alter function)\b/);
});

test("a second run stops at the pre-flight", () => {
  const pre = code.slice(0, code.indexOf("create table public.friends_going_prefs"));
  assert.ok(pre.includes("if to_regclass('public.friends_going_prefs') is not null then raise exception"));
  assert.ok(pre.includes("p.proname in ('event_friends_going', 'club_term_attendance')"));
});

test("both bodies: no comment inside, STABLE SECURITY DEFINER on an empty search_path, pinned by the post-check", () => {
  for (const name of MINE) {
    const raw = rawBody(FILE, name);
    assert.ok(!raw.includes("--") && !raw.includes("/*"), `${name}: the connector drops comments`);
    const head = code.slice(code.indexOf(`create function public.${name}(`));
    assert.match(head.slice(0, head.indexOf(" as $fn$")), /language sql stable security definer set search_path = ''$/, name);
    const pins = [...RAW.matchAll(new RegExp(`\\('public\\.${name}\\([^)]*\\)',\\s*'([0-9a-f]{32})'`, "g"))].map((m) => m[1]);
    assert.deepEqual(pins, [md5(raw)], `${name}: the post-check pins this file's body`);
  }
});

test("grants: PUBLIC loses EXECUTE, anon, authenticated and service_role keep it; the switch is the server's", () => {
  for (const sig of ["event_friends_going(uuid[])", "club_term_attendance(uuid, timestamptz)"]) {
    assert.ok(code.includes(`revoke all on function public.${sig} from public;`), sig);
    assert.ok(code.includes(`grant execute on function public.${sig} to anon, authenticated, service_role;`), sig);
  }
  assert.doesNotMatch(code, /revoke [^;]* on function [^;]* from [^;]*\b(anon|authenticated)\b/, "never revoke EXECUTE from the API roles");
  assert.ok(code.includes("alter table public.friends_going_prefs enable row level security;"));
  assert.ok(code.includes("revoke all on public.friends_going_prefs from public, anon, authenticated;"));
  assert.ok(code.includes("grant select, insert, update, delete on public.friends_going_prefs to service_role;"));
  assert.equal((code.match(/\bgrant [^;]* on public\.friends_going_prefs to /g) ?? []).length, 1);
  assert.ok(code.includes("show_going boolean not null default false"), "off until the person turns it on");
});

test("friends going: every rule of SPEC section 2 is in the body", () => {
  const b = body("event_friends_going");
  const rules = [
    "select (select auth.uid()) as id",
    "where v.id is not null",
    "from unnest(p_event_ids) with ordinality as a (id, n) where a.n <= 60 and a.id is not null",
    "join public.rsvps r on r.event_id = e.id and r.status = 'going'",
    "join public.friends_going_prefs f on f.user_id = r.user_id and f.show_going",
    "and r.user_id <> v.id",
    "and public.event_visible(e.org_id, e.creator_id, e.id)",
    "exists (select 1 from public.connections c where c.follower_id = v.id and c.following_id = r.user_id)",
    "exists (select 1 from public.connections c where c.follower_id = r.user_id and c.following_id = v.id)",
    "not exists (select 1 from public.blocks b where (b.blocker_id = v.id and b.blocked_id = r.user_id) or (b.blocker_id = r.user_id and b.blocked_id = v.id))",
    restriction("r.user_id"),
    "not exists (select 1 from public.mutes m where m.muter_id = v.id and m.muted_id = r.user_id and (m.until is null or m.until > now()))",
    "row_number() over (partition by s.event_id order by s.created_at, s.user_id) as n",
    "(count(*) over (partition by s.event_id))::integer as total",
    "select k.event_id, k.user_id, u.handle, u.name, u.avatar_url, k.total",
    "where k.n <= 3",
  ];
  for (const rule of rules) assert.ok(b.includes(rule), rule);
  assert.ok(!b.includes("'maybe'"), "Interested never shows");
  assert.ok(code.includes("returns table (event_id uuid, user_id uuid, handle text, display_name text, avatar_url text, friends_total integer)"));
});

test("attendance: every rule of SPEC section 3 is in the body", () => {
  const b = body("club_term_attendance");
  const rules = [
    "select (select auth.uid()) as id",
    "where o.org_id = p_org_id and o.user_id = v.id and o.role in ('owner', 'admin')) as yes",
    "(select count(distinct c.event_id)::integer from public.event_checkins c join public.events e on e.id = c.event_id where c.user_id = m.user_id and e.org_id = p_org_id and e.starts_at >= greatest(p_since, now() - interval '1 year'))",
    "from public.org_members m, viewer v, officer k where m.org_id = p_org_id and v.id is not null",
    `and (m.user_id = v.id or (k.yes and ${restriction("m.user_id")}))`,
  ];
  for (const rule of rules) assert.ok(b.includes(rule), rule);
  assert.ok(!b.includes("deleted_at"), "a hidden event's check-ins still count");
  assert.ok(!b.includes("event_invited_clubs"), "only events the club hosted count");
  assert.ok(code.includes("returns table (user_id uuid, came integer)"));
});

test("the probe: skips with a notice when short of accounts, never reads check-ins as the server", () => {
  assert.ok(code.includes("raise notice 'friends-attendance: fewer than fourteen plain accounts; behaviour probe skipped'; return;"));
  assert.ok(code.includes("raise notice 'friends-attendance: post-check ok (% behaviour steps)', ran;"));
  for (const m of RAW.matchAll(/array\['[^\n]*?', 'service_role', ([^\n]*)\],?\n/g)) {
    assert.ok(!/event_checkins/.test(m[1]), "service_role has no grant on event_checkins");
  }
});

test("no later migration restates these bodies without this file being revisited", () => {
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql") && x > FILE)) {
    const later = squash(read(f));
    for (const n of MINE) assert.ok(!later.includes(`function public.${n}(`), `${f} restates ${n}: move these tests to it`);
  }
});

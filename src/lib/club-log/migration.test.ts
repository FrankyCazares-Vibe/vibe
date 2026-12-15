/**
 * Drift test for 20261207120000_club_log.sql, read as text (Dec 7, 2026).
 * The file was rehearsed on the local stack (authenticated and anon refused,
 * UPDATE and young DELETE refused for every role, account deletion nulls the
 * actor, club deletion cascades, the year-old purge goes through); this keeps
 * a later edit from quietly undoing what was checked.
 *
 * Run with:
 *   node --test src/lib/club-log/migration.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const { CLUB_LOG_KINDS, DETAIL_KEYS } = (await import("./kinds.ts" as string)) as typeof import("./kinds");

const root = new URL("../../../", import.meta.url);
const raw = readFileSync(new URL("supabase/migrations/20261207120000_club_log.sql", root), "utf8");
/** What Postgres runs: the file without its `--` notes, spaces squeezed, lower case. */
const code = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim().toLowerCase();

test("RLS is on and there are no policies", () => {
  assert.ok(code.includes("alter table public.club_log enable row level security;"));
  assert.ok(!/create policy/.test(code), "no policy may be created on club_log");
});

test("everything revoked from public, anon, authenticated and service_role; service gets select, insert, delete only", () => {
  assert.ok(code.includes("revoke all on table public.club_log from public, anon, authenticated, service_role;"));
  const grants = [...code.matchAll(/grant ([a-z, ]+) on table public\.club_log to ([a-z_, ]+);/g)];
  assert.equal(grants.length, 1);
  assert.equal(grants[0][1].trim(), "select, insert, delete");
  assert.equal(grants[0][2].trim(), "service_role");
  assert.ok(!/grant[^;]*(anon|authenticated)/.test(code));
});

test("a trigger blocks UPDATE and DELETE for every row, before the change", () => {
  assert.ok(/create trigger club_log_no_change before update or delete on public\.club_log for each row/.test(code));
  assert.ok(code.includes("club_log is append-only; update is refused"));
  assert.ok(code.includes("errcode = '42501'"));
  // The one update let through is a person reference going to null.
  assert.ok(code.includes("new.actor_id is null"));
  assert.ok(code.includes("new.target_user_id is null"));
  assert.ok(code.includes("new.detail = old.detail"));
  // Deletes: year-old lines, or a club that is gone.
  assert.ok(code.includes("old.created_at < now() - interval '365 days'"));
});

test("the person references set null on account delete; the club cascades; subject is no foreign key", () => {
  assert.ok(code.includes("actor_id uuid references public.users (id) on delete set null"));
  assert.ok(code.includes("target_user_id uuid references public.users (id) on delete set null"));
  assert.ok(code.includes("org_id uuid not null references public.orgs (id) on delete cascade"));
  assert.ok(/subject_id uuid,/.test(code));
});

/**
 * The newest migration that adds club_log_kind_check holds the live list
 * (20261215100000 since Dec 14, 2026: an update sent, an update removed, a new
 * owner). The list made with the table stays the first part of it.
 */
test("the newest kind CHECK and kinds.ts list the same kinds", () => {
  const m = code.match(/kind text not null check \(kind in \(([^)]*)\)\)/);
  assert.ok(m, "kind check present");
  const kindsIn = (list: string) => [...list.matchAll(/'([^']*)'/g)].map((x) => x[1]);
  const first = kindsIn(m[1]);

  const dir = new URL("supabase/migrations/", root);
  const added = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) => {
      const sql = readFileSync(new URL(f, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\s+/g, " ").toLowerCase();
      return [...sql.matchAll(/add constraint club_log_kind_check check \(kind in \(([^)]*)\)\)/g)].map((x) => kindsIn(x[1]));
    });
  assert.ok(added.length >= 1, "a later migration widens the kinds");
  const live = added[added.length - 1];
  assert.deepEqual(live.slice(0, first.length), first, "the first 16 are kept, in order");
  assert.deepEqual([...live].sort(), [...CLUB_LOG_KINDS].sort());
});

test("detail keys: the CHECK and kinds.ts agree, and none can carry words", () => {
  const m = code.match(/check \(detail - array\[([^\]]*)\] = '\{\}'::jsonb\)/);
  assert.ok(m, "detail key check present");
  const inSql = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
  assert.deepEqual([...inSql].sort(), [...DETAIL_KEYS].sort());
  for (const bad of ["content", "text", "body", "words", "message"]) assert.ok(!inSql.includes(bad), bad);
});

test("count is positive when present; page index exists", () => {
  assert.ok(code.includes("count integer check (count is null or count > 0)"));
  assert.ok(code.includes("create index if not exists club_log_org_created on public.club_log (org_id, created_at desc, id desc);"));
});

test("re-runnable, in one transaction, and PostgREST reloads", () => {
  assert.ok(code.startsWith("begin; set local lock_timeout = '5s';"));
  assert.ok(code.endsWith("notify pgrst, 'reload schema'; commit;"));
  assert.ok(code.includes("create table if not exists public.club_log ("));
  assert.ok(!/create (table|index|function|trigger) (?!if not exists|or replace)/.test(code.replace(/create trigger \w+/g, "")));
  for (const m of code.matchAll(/create trigger (\w+)/g)) {
    assert.ok(code.includes(`drop trigger if exists ${m[1]} on `), `${m[1]} is dropped first`);
  }
});

test("the lines a session can cause straight through the API are written by the database", () => {
  // One AFTER trigger per direct path (posts_update_own, posts_delete_*,
  // events_delete_manager, messages_insert_org_member + the card RPCs,
  // event_checkin_open / event_checkin_mark).
  const triggers: [string, string][] = [
    ["club_log_post_edited", "after update of content on public.posts"],
    ["club_log_post_deleted", "after delete on public.posts"],
    ["club_log_event_deleted", "after delete on public.events"],
    ["club_log_board_posted", "after insert on public.messages"],
    ["club_log_checkin_started", "after insert on public.event_checkin_sessions"],
    ["club_log_checkin_marked", "after insert on public.event_checkins"],
  ];
  for (const [name, on] of triggers) {
    assert.ok(code.includes(`create trigger ${name} ${on} for each row`), name);
  }
  // Only for the session's own user, and never callable from outside.
  assert.ok(code.includes("v_actor uuid := (select auth.uid());"));
  assert.ok(code.includes("if v_actor is null or p_org is null then return;"));
  // What 20261207120000 itself did (a fact about that applied file). The
  // revoke was a crash button on this Postgres image (20260922090000):
  // 20261210130000_club_log_guard.sql grants EXECUTE back to anon,
  // authenticated and service_role and refuses the API roles inside; that
  // file's grants are pinned by guard-migration.test.ts.
  assert.ok(code.includes("revoke all on function public.club_log_by_session(uuid, text, uuid, jsonb) from public, anon, authenticated, service_role;"));
  // Never in the way of the act: failures are swallowed with a warning.
  assert.equal((code.match(/exception when others then raise warning/g) ?? []).length, 2);
  // A member checking themselves in is never listed.
  assert.ok(code.includes("if new.user_id = v_uid then return null;"));
});

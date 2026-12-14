/**
 * Drift tests for the check-in number without accounts restricted now
 * (`supabase/migrations/20261214100000_checkin_count_restricted.sql`, Dec 14
 * 2026), read as text. It replaces `event_checkin_state`; its behaviour is
 * checked on the local stack by scripts/sql/event-checkins-check.sql, part G.
 *
 * Run with:
 *   node --test src/lib/events/checkin-count-migration.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

const spec = "./event-checkin.ts";
const { CHECKIN_PUBLIC_FLOOR } = (await import(spec)) as typeof import("./event-checkin");

const dir = new URL("../../../supabase/migrations/", import.meta.url);
const FILE = "20261214100000_checkin_count_restricted.sql";
const flatOf = (file: string) =>
  readFileSync(new URL(file, dir), "utf8").replace(/--[^\n]*/g, "").replace(/\s+/g, " ").toLowerCase();
const flat = flatOf(FILE);
/** The function's body, between its `$fn$`s. */
const bodyOf = (text: string) => {
  const at = text.search(/create (?:or replace )?function public\.event_checkin_state\(/);
  assert.ok(at >= 0);
  const open = text.indexOf("$fn$", at) + 4;
  return text.slice(open, text.indexOf("$fn$;", open)).trim();
};
const RESTRICTED =
  " and not exists (select 1 from public.account_restrictions r where r.user_id = c.user_id and r.lifted_at is null and r.starts_at <= now() and (r.ends_at is null or r.ends_at > now()))";

test("the same function as 20261019120000 made, plus the one clause", () => {
  const now = bodyOf(flat);
  assert.equal(now.split(RESTRICTED).length, 2, "the restriction clause, once");
  assert.equal(now.replace(RESTRICTED, ""), bodyOf(flatOf("20261019120000_event_checkins.sql")));
});

test("the clause is inside the count, so the from-5 floor is tested after it", () => {
  const now = bodyOf(flat);
  assert.ok(now.includes(`where c.event_id = e.id${RESTRICTED}) n)`));
  assert.ok(now.includes(`case when n.total >= ${CHECKIN_PUBLIC_FLOOR} or public.can_manage_event(e.id) then n.total end`));
});

test("one function replaced, in one transaction, nothing else touched", () => {
  assert.deepEqual([...flat.matchAll(/create (?:or replace )?function public\.(\w+)/g)].map((m) => m[1]), ["event_checkin_state"]);
  assert.ok(flat.trim().startsWith("begin;") && flat.trim().endsWith("commit;"));
  assert.ok(flat.includes("set local lock_timeout = '5s';"));
  assert.ok(flat.includes("notify pgrst, 'reload schema';"));
  assert.ok(flat.includes("stable security definer set search_path = ''"));
  assert.doesNotMatch(flat, /\b(drop|alter|grant|revoke|insert into|update|delete from|truncate)\b/);
});

test("the post-check pins the definition the pre-flight lets a second run find", () => {
  const made = /if got <> '([0-9a-f]{32})' then/.exec(flat)?.[1];
  assert.ok(made);
  assert.equal(flat.split(made).length - 1, 2);
});

test("no later migration redefines event_checkin_state without this file being revisited", () => {
  const later = readdirSync(dir).filter((f) => f.endsWith(".sql") && f > FILE && /function public\.event_checkin_state\(/i.test(readFileSync(new URL(f, dir), "utf8")));
  assert.deepEqual(later, []);
});

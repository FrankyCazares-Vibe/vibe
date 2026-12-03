/**
 * New accounts' daily limits and the message request rules, read from the
 * migration as text (20261202110000), so a later edit can't quietly change
 * what was checked on a real local database:
 *   - the numbers in src/lib/limits/new-account.ts are the migration's;
 *   - the count is per account and per UTC day, and never reads the school
 *     email check (the same rules for everyone);
 *   - the two things it replaces are checked by md5 first, and it is safe to
 *     apply twice;
 *   - the server's chat start refuses browser roles inside, and the private
 *     tables give browser roles nothing.
 *
 * Run with:
 *   node --test src/lib/limits/new-account.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const L = (await import("./new-account.ts" as string)) as typeof import("./new-account");

const sql = readFileSync(
  new URL("../../../supabase/migrations/20261202110000_message_requests_and_new_account_limits.sql", import.meta.url),
  "utf8",
);
/** What Postgres runs: the file without its `--` notes, on one line, lower case. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").toLowerCase();

/** The body of one function, between its `as $$` and `$$;`. */
function body(name: string): string {
  const at = flat.indexOf(`create or replace function public.${name}(`);
  assert.ok(at >= 0, name);
  const start = flat.indexOf("as $$", at);
  const end = flat.indexOf("$$;", start + 5);
  return flat.slice(start, end);
}

test("the numbers: 7 days, 60 follows, 10 new chats", () => {
  assert.equal(L.NEW_ACCOUNT_DAYS, 7);
  assert.equal(L.FOLLOWS_A_DAY, 60);
  assert.equal(L.NEW_CHATS_A_DAY, 10);
});

test("the migration counts follows with the same numbers, per account and UTC day", () => {
  const f = body("connections_new_account_limit");
  assert.ok(f.includes(`u.created_at > now() - interval '${L.NEW_ACCOUNT_DAYS} days'`));
  assert.ok(f.includes(`if n > ${L.FOLLOWS_A_DAY} then raise exception using errcode = 'p0001', message = 'new_follow_limit'`));
  assert.ok(f.includes("'new-follows:' || new.follower_id::text, date_trunc('day', now(), 'utc')"));
  // Following back someone who follows you doesn't count.
  assert.ok(f.includes("c.follower_id = new.following_id and c.following_id = new.follower_id"));
});

test("the migration counts new chats with the same numbers, at the first text", () => {
  const m = body("dm_requests_message_sent");
  assert.ok(m.includes(`u.created_at > now() - interval '${L.NEW_ACCOUNT_DAYS} days'`));
  assert.ok(m.includes(`if n > ${L.NEW_CHATS_A_DAY} then raise exception using errcode = 'p0001', message = 'new_chat_limit'`));
  assert.ok(m.includes("'new-chats:' || new.user_id::text, date_trunc('day', now(), 'utc')"));
  const s = body("dm_start");
  assert.ok(s.includes(`v_now - interval '${L.NEW_ACCOUNT_DAYS} days'`));
  assert.ok(s.includes(`if coalesce(n, 0) >= ${L.NEW_CHATS_A_DAY} then`));
});

test("the same rules for everyone: no function reads the check or the open-access flag", () => {
  for (const name of [
    "dm_requests_member_added",
    "dm_requests_member_accepted",
    "dm_requests_member_left",
    "dm_requests_message_sent",
    "connections_new_account_limit",
    "dm_start",
    "dm_request_state",
  ]) {
    assert.doesNotMatch(body(name), /school_verified|open_access|school_email|typed_school/, name);
  }
});

test("one text, text only, one open request per person, 30 days after a decline", () => {
  const m = body("dm_requests_message_sent");
  assert.ok(m.includes("message = 'request_one_text'"));
  assert.ok(m.includes("message = 'request_text_only'"));
  assert.ok(m.includes("for update"), "two sends at once take turns");
  assert.match(flat, /primary key \(sender_id, recipient_id\)/);
  const added = body("dm_requests_member_added");
  assert.ok(added.includes("q.closed_at <= now() - interval '30 days'"));
  assert.ok(added.includes("message = 'chat_unavailable'"));
  assert.ok(body("dm_start").includes("pg_advisory_xact_lock"));
});

test("it replaces two things, each only after its md5 check, and is safe to apply twice", () => {
  assert.ok(flat.includes("got <> 'b5cd9909246c7c4506a62f914926a3dc'"), "connections_insert_follower");
  assert.ok(
    flat.includes("got not in ('b560409b4ae0f0f1ef5505c7f6338b6e', '0d7789c8da0636f7edb14816bdd44160')"),
    "rate_limits_purge, with or without its comments",
  );
  assert.ok(flat.includes("create table if not exists public.dm_requests"));
  assert.ok(flat.includes("create table if not exists public.message_request_prefs"));
  assert.ok(flat.includes("on conflict (sender_id, recipient_id) do nothing"));
  for (const t of [
    "dm_requests_member_added",
    "dm_requests_member_accepted",
    "dm_requests_member_left",
    "dm_requests_message_sent",
    "connections_new_account_limit",
  ]) {
    assert.ok(flat.includes(`drop trigger if exists ${t} on`), t);
  }
  assert.match(sql, /SAFE TO APPLY TWICE/);
  assert.match(sql, /ROLLBACK/);
  assert.ok(flat.includes("set local lock_timeout = '5s'"));
  assert.ok(flat.includes("notify pgrst, 'reload schema'"));
});

test("follows need no block either way: today's rule word for word, plus the block check", () => {
  assert.ok(
    flat.includes(
      "with check (((auth.uid() = follower_id) and (not public.is_restricted_now())) and (not public.is_blocked_either_way(follower_id, following_id)))",
    ),
  );
});

test("browser roles: refused inside dm_start, nothing on the private tables, EXECUTE kept", () => {
  assert.ok(body("dm_start").includes("if current_setting('role', true) in ('anon', 'authenticated') then raise exception 'not allowed' using errcode = '42501'"));
  assert.ok(flat.includes("revoke all on public.dm_requests from public, anon, authenticated"));
  assert.ok(flat.includes("revoke all on public.message_request_prefs from public, anon, authenticated"));
  assert.ok(flat.includes("grant execute on function public.dm_start(uuid, uuid) to anon, authenticated, service_role"));
  assert.doesNotMatch(flat, /revoke execute on function public\.dm_start/);
});

test("the limit answer: until midnight UTC, at least a second", () => {
  assert.equal(L.secondsUntilNextUtcDay(Date.UTC(2026, 11, 2, 0, 0, 0)), 86_400);
  assert.equal(L.secondsUntilNextUtcDay(Date.UTC(2026, 11, 2, 23, 59, 59)), 1);
  assert.equal(L.secondsUntilNextUtcDay(Date.UTC(2026, 11, 2, 12, 0, 0)), 43_200);
});

test("the database's two limit codes are read by their exact words", () => {
  assert.equal(L.newAccountLimitFrom({ code: "P0001", message: "new_follow_limit" }), "new_follow_limit");
  assert.equal(L.newAccountLimitFrom({ code: "P0001", message: "new_chat_limit" }), "new_chat_limit");
  assert.equal(L.newAccountLimitFrom({ code: "P0001", message: "request_one_text" }), null);
  assert.equal(L.newAccountLimitFrom({ code: "23505", message: "new_follow_limit" }), null);
  assert.equal(L.newAccountLimitFrom(undefined), null);
  assert.equal(
    L.NEW_ACCOUNT_LIMIT_LINES.new_chat_limit,
    "You've messaged 10 new people today. You can message more tomorrow.",
  );
  assert.equal(L.NEW_ACCOUNT_LIMIT_LINES.new_follow_limit, "You've followed a lot of people today. You can follow more tomorrow.");
});

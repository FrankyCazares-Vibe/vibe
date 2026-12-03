/**
 * Message requests in the database, read from the migration as text
 * (20261202110000), so a later edit can't quietly change what was checked on
 * a real local database:
 *   - a decline lasts 30 days, even if the two follow each other since: the
 *     chat start reads it before it looks at who follows whom, and following
 *     each other ends only an open request;
 *   - the person who declined can still start a chat, and that ends their
 *     decline;
 *   - the New message requests switch also holds at a request's first text,
 *     so a chat opened before it went off stays empty;
 *   - a chat from before the file is decided by the other person: until
 *     they accept or write there, the pair's request rules apply.
 * And the two new files' ROLLBACK notes say what the app does after them.
 *
 * Run with:
 *   node --test src/lib/messages/requests-migration.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const raw = read("supabase/migrations/20261202110000_message_requests_and_new_account_limits.sql");
/** What Postgres runs: the file without its `--` notes, on one line, lower case. */
const flat = raw.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").toLowerCase();

/** The body of one function, between its `as $$` and `$$;`. */
function body(name: string): string {
  const at = flat.indexOf(`create or replace function public.${name}(`);
  assert.ok(at >= 0, name);
  const start = flat.indexOf("as $$", at);
  const end = flat.indexOf("$$;", start + 5);
  return flat.slice(start, end);
}

/** Where `needle` is in `hay`; fails when it isn't there. */
function at(hay: string, needle: string, where: string): number {
  const i = hay.indexOf(needle);
  assert.ok(i >= 0, `${where}: cannot find "${needle}"`);
  return i;
}

/** The header's notes: every `-- ` line before `begin;`. */
function notes(sql: string): string {
  return sql
    .slice(0, sql.indexOf("\nbegin;"))
    .split("\n")
    .map((l) => l.replace(/^--\s?/, ""))
    .join(" ")
    .replace(/\s+/g, " ");
}

test("dm_start: a live decline from this sender is refused before who-follows-whom is read", () => {
  const s = body("dm_start");
  const purge = at(
    s,
    "delete from public.dm_requests q where q.sender_id = p_actor and q.recipient_id = p_target and q.state = 'declined' and q.closed_at <= v_now - interval '30 days';",
    "dm_start",
  );
  const declined = at(
    s,
    "if exists (select 1 from public.dm_requests q where q.sender_id = p_actor and q.recipient_id = p_target and q.state = 'declined') then return jsonb_build_object('ok', false, 'reason', 'unavailable');",
    "dm_start",
  );
  const connected = at(s, "v_connected := exists", "dm_start");
  const branch = at(s, "if v_connected then", "dm_start");
  assert.ok(purge < declined, "a decline older than 30 days is gone first");
  assert.ok(declined < connected && declined < branch, "the decline is read before the follows");
  // A chat they're both in is still returned first, as before, then a block.
  const existing = at(s, "select c.id into v_channel from public.channels c", "dm_start");
  const block = at(s, "from public.blocks b", "dm_start");
  assert.ok(existing < block && block < declined);
});

test("dm_start: following each other ends only an open request, never a decline", () => {
  const s = body("dm_start");
  const from = at(s, "if v_connected then", "dm_start");
  const to = s.indexOf(" else ", from);
  assert.ok(to > from, "dm_start: the connected branch has an else");
  const branch = s.slice(from, to);
  assert.match(
    branch,
    /delete from public\.dm_requests q where q\.sender_id = p_actor and q\.recipient_id = p_target and q\.state = 'open';/,
  );
  // No delete of this sender's rows that skips the state.
  const deletes = s.match(/delete from public\.dm_requests q where q\.sender_id = p_actor and q\.recipient_id = p_target[^;]*;/g) ?? [];
  assert.equal(deletes.length, 2, deletes.join("\n"));
  for (const d of deletes) assert.match(d, /q\.state = '(open|declined)'/, d);
});

test("dm_start: the person who declined can still start a chat, and that ends their decline", () => {
  const s = body("dm_start");
  const made = at(s, "insert into public.channel_members", "dm_start");
  const ends = at(s, "delete from public.dm_requests q where q.sender_id = p_target and q.recipient_id = p_actor;", "dm_start");
  assert.ok(ends > made, "after the chat is made");
});

test("the message trigger: a live decline is refused before people who follow each other get no limit", () => {
  const m = body("dm_requests_message_sent");
  const sender = at(m, "if new.user_id is distinct from r.sender_id then return null; end if;", "message_sent");
  const declined = at(
    m,
    "if r.state = 'declined' and r.closed_at > now() - interval '30 days' then raise exception using errcode = 'p0001', message = 'request_one_text';",
    "message_sent",
  );
  const connected = at(m, "b.follower_id = r.recipient_id and b.following_id = r.sender_id) then return null;", "message_sent");
  const reply = at(m, "if new.user_id = r.recipient_id then", "message_sent");
  assert.ok(reply < sender && sender < declined, "the person asked can still reply; only the sender is refused");
  assert.ok(declined < connected, "the decline is read before the follows");
});

test("the first text of a request: the switch as it is now, after the connected and one-text checks, before anything is counted", () => {
  const m = body("dm_requests_message_sent");
  const connected = at(m, "b.follower_id = r.recipient_id and b.following_id = r.sender_id) then return null;", "message_sent");
  const oneText = at(
    m,
    "if r.state = 'declined' or r.text_sent_at is not null or r.channel_id <> new.channel_id then raise exception using errcode = 'p0001', message = 'request_one_text';",
    "message_sent",
  );
  const sw = at(
    m,
    "if exists (select 1 from public.message_request_prefs p where p.user_id = r.recipient_id and not p.requests_on) then raise exception using errcode = 'p0001', message = 'chat_unavailable';",
    "message_sent",
  );
  const textOnly = at(m, "message = 'request_text_only'", "message_sent");
  const counted = at(m, "'new-chats:'", "message_sent");
  const marked = at(m, "set text_sent_at = now()", "message_sent");
  assert.ok(connected < oneText, "people who follow each other have no limit");
  assert.ok(oneText < sw, "a request already sent keeps its own answer");
  assert.ok(sw < textOnly && sw < counted && sw < marked, "refused before the text rules and the count");
});

/** dm_request_state's two branches: the request row of this chat, and a request from before the file. */
function stateBranches(): { row: string; before: string } {
  const s = body("dm_request_state");
  const split = at(s, "select m.user_id into v_other", "dm_request_state");
  return { row: s.slice(0, split), before: s.slice(split) };
}

/** Each needle in order in `hay`. */
function inOrder(hay: string, needles: string[], where: string) {
  const places = needles.map((n) => at(hay, n, where));
  for (let i = 1; i < places.length; i += 1) {
    assert.ok(places[i - 1]! < places[i]!, `${where}: "${needles[i - 1]}" comes before "${needles[i]}"`);
  }
}

test("dm_request_state answers what a send would: a live decline, then follows, then waiting, then the switch, then first", () => {
  const { row, before } = stateBranches();
  inOrder(
    row,
    [
      "if r.sender_id <> v_me then return 'none';",
      "if r.state = 'declined' and r.closed_at > now() - interval '30 days' then return 'waiting';",
      "b.follower_id = r.recipient_id and b.following_id = r.sender_id) then return 'none';",
      "if r.state = 'declined' or r.text_sent_at is not null then return 'waiting';",
      "if exists (select 1 from public.message_request_prefs p where p.user_id = r.recipient_id and not p.requests_on) then return 'unavailable';",
      "return 'first';",
    ],
    "dm_request_state, this chat's request",
  );
  inOrder(
    before,
    [
      "if v_other is null then return 'none';",
      "where q.sender_id = v_me and q.recipient_id = v_other and q.state = 'declined' and q.closed_at > now() - interval '30 days') then return 'waiting';",
      "b.follower_id = v_other and b.following_id = v_me) then return 'none';",
      "x.user_id = v_me) then return 'waiting';",
      "if exists (select 1 from public.message_request_prefs p where p.user_id = v_other and not p.requests_on) then return 'unavailable';",
      "return 'first';",
    ],
    "dm_request_state, a request from before",
  );
  // One 'first' in each branch, after its switch check.
  assert.equal((row.match(/return 'first';/g) ?? []).length, 1);
  assert.equal((before.match(/return 'first';/g) ?? []).length, 1);
});

test("a chat from before the file: the other person decides, never the writer's own accepted_at", () => {
  // The message trigger's branch for a chat with no request row of its own.
  const m = body("dm_requests_message_sent");
  const noRow = m.slice(at(m, "if not found then", "message_sent"), at(m, "if new.user_id = r.recipient_id then", "message_sent"));
  inOrder(
    noRow,
    [
      "if not found then select m.user_id into v_other from public.channel_members m where m.channel_id = new.channel_id and m.user_id <> new.user_id and m.accepted_at is null and not exists (select 1 from public.messages x where x.channel_id = new.channel_id and x.user_id = m.user_id) limit 1;",
      "if v_other is null then return null; end if;",
      "insert into public.dm_requests (sender_id, recipient_id, channel_id, text_sent_at) values (new.user_id, v_other, new.channel_id,",
      "where q.sender_id = new.user_id and q.recipient_id = v_other for update;",
    ],
    "message_sent, a chat from before",
  );
  assert.equal((noRow.match(/return null;/g) ?? []).length, 1, "no limit only when the other person has accepted or written");
  assert.doesNotMatch(noRow, /m\.user_id = new\.user_id/, "the writer's own row decides nothing");

  // dm_request_state: the same, so the screen says what the send answers.
  const { row, before } = stateBranches();
  assert.ok(row.trimEnd().endsWith("return 'first'; end if;"), "nothing between this chat's request and the other person");
  assert.ok(
    before.startsWith(
      "select m.user_id into v_other from public.channel_members m where m.channel_id = p_channel and m.user_id <> v_me and m.accepted_at is null and not exists (select 1 from public.messages x where x.channel_id = p_channel and x.user_id = m.user_id) limit 1; if v_other is null then return 'none'; end if;",
    ),
    "dm_request_state, a request from before",
  );
  assert.doesNotMatch(body("dm_request_state"), /v_mine|m\.user_id = v_me and m\.accepted_at/, "the caller's own accepted_at decides nothing");
});

test("every decline in this file lasts DECLINE_DAYS, as the group routes read it", async () => {
  const { DECLINE_DAYS } = (await import("./requests.ts" as string)) as typeof import("./requests");
  const days = [...flat.matchAll(/closed_at\s*(?:>|<|<=)\s*(?:now\(\)|v_now) - interval '(\d+) days'/g)].map((m) => Number(m[1]));
  assert.ok(days.length >= 6, `found ${days.length}`);
  for (const d of days) assert.equal(d, DECLINE_DAYS);
});

test("rollback notes: the message-requests file says what the Settings card does, not that the switch reads as on", () => {
  const n = notes(raw);
  const rollback = n.slice(at(n, "ROLLBACK", "header"));
  assert.doesNotMatch(rollback, /switch reads as on/i);
  assert.match(rollback, /drop table if exists public\.message_request_prefs;/);
  // The card's own load line, word for word.
  const card = read("src/components/settings/MessageRequestsCard.tsx");
  const line = /const LOAD_LINE = "([^"]+)";/.exec(card)?.[1];
  assert.ok(line, "the card's load line");
  assert.ok(rollback.includes(`"${line}"`), `the note quotes "${line}"`);
  assert.match(rollback, /GET and PUT \/api\/me\/message-requests answer 500/);
  assert.match(rollback, /If this file is applied again, every switch starts on\./);
  // The routes it describes still answer 500 on a read or write error.
  const routeSrc = read("src/app/api/me/message-requests/route.ts");
  assert.equal((routeSrc.match(/status: 500/g) ?? []).length, 2);
});

test("rollback notes: the safety-rules file keeps username_holds while the new app is deployed", () => {
  const sql = read("supabase/migrations/20261202120000_safety_rules.sql");
  const n = notes(sql);
  const rollback = n.slice(at(n, "ROLLBACK", "header"));
  assert.doesNotMatch(rollback, /nothing reads it/i);
  assert.match(rollback, /The new app reads public\.username_holds on every quick-start sign-up and every username change/);
  assert.match(rollback, /keep the tables while the new app is deployed/);
  const drop = at(rollback, "drop table public.username_holds", "rollback");
  const after = at(rollback, "only after the app from before this file is back", "rollback");
  assert.ok(after < drop, "the condition comes before the drop");
  // What the note says the app reads, it reads.
  assert.match(read("src/lib/profile/handle-hold.ts"), /\.from\("username_holds"\)/);
});

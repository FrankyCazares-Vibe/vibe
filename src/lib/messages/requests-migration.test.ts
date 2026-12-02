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
 *     so a chat opened before it went off stays empty.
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

test("the first text of a request: the switch as it is now, after the connected and one-text checks, before anything is counted", () => {
  const m = body("dm_requests_message_sent");
  const connected = at(m, "b.follower_id = r.recipient_id and b.following_id = r.sender_id) then return null;", "message_sent");
  const oneText = at(m, "message = 'request_one_text'", "message_sent");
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

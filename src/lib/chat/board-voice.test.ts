/**
 * A Board post speaks as the club, alone (Franky, Dec 7, 2026), no database:
 *   - the server strips `user_id`, `users` and `author_role` off a top-level
 *     Board post for anyone but its author, officers included;
 *   - a reply under a post, and a message in any other room, are left alone;
 *   - the card draws the club as the speaker for everyone, the author too;
 *   - a post with no author left cannot offer "Block <officer>" (the Report
 *     sheet's Block needs an author id).
 *
 * Run with:
 *   node --test src/lib/chat/board-voice.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

// A variable specifier, as club-voice.test.ts: `node --test` needs the
// ".ts", and the type check refuses a literal one.
const specifier = "./board-voice.ts";
const { asClubSpeaker, boardSpeaker, isBoardPost, withBoardVoice } = (await import(specifier)) as typeof import("./board-voice");

const OFFICER = "11111111-0000-4000-8000-000000000001";
const MEMBER = "22222222-0000-4000-8000-000000000002";
const person = { id: OFFICER, handle: "jordanreyes", name: "Jordan Reyes", avatar_url: "/a.png" };
const club = { id: "c1", handle: "canalrun", name: "Canal Run Club", logo_url: "/l.png", banner_url: null, verified: true };

const post = { id: "p1", user_id: OFFICER, users: person, author_role: "admin" as const, thread_root_id: null, content: "Thursday night run" };
const reply = { ...post, id: "r1", user_id: MEMBER, users: { ...person, id: MEMBER }, author_role: "member" as const, thread_root_id: "p1" };

test("a Board post reaches a member with no author, no id and no role", () => {
  const out = withBoardVoice(post, "board", MEMBER);
  assert.equal(out.user_id, "");
  assert.equal(out.users, null);
  assert.equal(out.author_role, null);
  assert.equal(out.content, "Thursday night run");
  assert.equal(out.id, "p1", "threading, reactions and reports key on the id, which stays");
  assert.ok(!JSON.stringify(out).includes("jordanreyes"));
  assert.ok(!JSON.stringify(out).includes(OFFICER));
});

test("another officer gets the club alone too; so does a reader with no id", () => {
  const other = "33333333-0000-4000-8000-000000000003";
  assert.equal(withBoardVoice(post, "board", other).users, null);
  assert.equal(withBoardVoice(post, "board", null).user_id, "");
});

test("the officer who wrote it keeps their own id, for Delete", () => {
  assert.equal(withBoardVoice(post, "board", OFFICER), post);
});

test("a reply, and every other room, stay people", () => {
  assert.equal(withBoardVoice(reply, "board", OFFICER), reply);
  for (const kind of ["lounge", "officers", "event", "room"] as const) {
    assert.equal(withBoardVoice(post, kind, MEMBER), post, kind);
  }
  assert.equal(withBoardVoice(post, null, MEMBER), post, "a dm, a group, or no schema");
});

test("isBoardPost: a top-level message in a Board only", () => {
  assert.equal(isBoardPost("board", { thread_root_id: null }), true);
  assert.equal(isBoardPost("board", {}), true);
  assert.equal(isBoardPost("board", { thread_root_id: "p1" }), false);
  assert.equal(isBoardPost("lounge", { thread_root_id: null }), false);
});

test("the card draws the club for everyone, its author included", () => {
  const voiced = withBoardVoice(post, "board", MEMBER);
  assert.deepEqual(boardSpeaker(voiced, club), { kind: "club", name: "Canal Run Club", org: club });
  assert.deepEqual(boardSpeaker(post, club), { kind: "club", name: "Canal Run Club", org: club }, "the author's own view");
  const blank = boardSpeaker(post, { ...club, name: " " });
  assert.equal(blank.kind === "club" ? blank.name : null, "canalrun", "the handle when the name is blank");
});

test("without the room's club, or on a reply, the person's byline stays", () => {
  assert.deepEqual(boardSpeaker(post, null), { kind: "person" });
  assert.deepEqual(boardSpeaker(reply, club), { kind: "person" });
});

test("asClubSpeaker: a card's label names the club, never the officer; its doors keep user_id", () => {
  const out = asClubSpeaker(post, club);
  assert.deepEqual(out.users, { id: "c1", handle: "canalrun", name: "Canal Run Club", avatar_url: "/l.png" });
  assert.equal(out.user_id, OFFICER, "the author's own isMine and Delete still work");
  assert.ok(!JSON.stringify(out.users).includes("jordanreyes"));
});

test("a voiced post gives the Report sheet no one to block", () => {
  // BoardView's reportRef: authorId = users?.id ?? user_id; the sheet offers Block only for a truthy id.
  const voiced = withBoardVoice(post, "board", MEMBER);
  const authorId = voiced.users?.id ?? voiced.user_id;
  assert.equal(!!authorId, false);
});

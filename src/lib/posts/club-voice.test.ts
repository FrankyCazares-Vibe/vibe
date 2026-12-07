/**
 * A club's post speaks as the club, alone (Franky, Dec 7, 2026), no database:
 *   - the server strips `author` and `user_id` off a club's post for anyone
 *     but its author, officers included, and leaves a person's post alone;
 *   - a hidden club's post (no card sent) is left as its author's own;
 *   - the card draws the club as the speaker for everyone, the author too;
 *   - a club's post never offers "Block @officer".
 *
 * Run with:
 *   node --test src/lib/posts/club-voice.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

// A variable specifier, as engagement-counts.test.ts: `node --test` needs the
// ".ts", and the type check refuses a literal one.
const specifier = "./club-voice.ts";
const { blockableAuthor, postSpeaker, withClubVoice } = (await import(specifier)) as typeof import("./club-voice");

const OFFICER = "11111111-0000-4000-8000-000000000001";
const MEMBER = "22222222-0000-4000-8000-000000000002";
const author = { id: OFFICER, name: "Jordan Reyes", handle: "jordanreyes", avatar_url: "/a.png" };
const club = { id: "c1", name: "Canal Run Club", handle: "canalrun", logo_url: "/l.png", verified: true };

const clubPost = { id: "p1", user_id: OFFICER, author, org: club, content: "Thursday night run" };
const personPost = { id: "p2", user_id: OFFICER, author, org: null, content: "hi" };

test("a club's post reaches someone else with no author and no user id", () => {
  const out = withClubVoice(clubPost, MEMBER);
  assert.equal(out.author, null);
  assert.equal(out.user_id, null);
  assert.equal(out.org, club);
  assert.equal(out.content, "Thursday night run");
  assert.ok(!JSON.stringify(out).includes("jordanreyes"));
  assert.ok(!JSON.stringify(out).includes(OFFICER));
});

test("a signed-out viewer gets the club alone too", () => {
  const out = withClubVoice(clubPost, null);
  assert.equal(out.author, null);
  assert.equal(out.user_id, null);
});

test("the officer who wrote it keeps their own id, for Edit and Delete", () => {
  const out = withClubVoice(clubPost, OFFICER);
  assert.equal(out.user_id, OFFICER);
  assert.deepEqual(out.author, author);
});

test("a person's own post is never touched", () => {
  assert.equal(withClubVoice(personPost, MEMBER), personPost);
});

test("a hidden club's post (no card sent) goes out as its author's own", () => {
  const hidden = { ...clubPost, org: null };
  assert.equal(withClubVoice(hidden, MEMBER), hidden);
});

test("the card draws the club for everyone, its author included", () => {
  for (const post of [clubPost, withClubVoice(clubPost, MEMBER)]) {
    const s = postSpeaker(post);
    assert.equal(s.kind, "club");
    assert.equal(s.name, "Canal Run Club");
    assert.equal(s.handleLabel, "@canalrun");
    assert.equal(s.href, "/orgs/canalrun");
    assert.equal(s.imageUrl, "/l.png");
    assert.equal(s.verified, true);
  }
});

test("a person's post draws the person, falling back to the handle, then Member", () => {
  assert.deepEqual(postSpeaker(personPost), {
    kind: "person",
    name: "Jordan Reyes",
    handleLabel: "@jordanreyes",
    href: "/profile/jordanreyes",
    imageUrl: "/a.png",
    verified: false,
  });
  assert.equal(postSpeaker({ author: { handle: "jr" } }).name, "@jr");
  const gone = postSpeaker({ author: null, org: null });
  assert.equal(gone.name, "Member");
  assert.equal(gone.href, null);
  assert.equal(gone.handleLabel, "");
});

test("a club's post never offers Block on the officer; a person's post does", () => {
  assert.equal(blockableAuthor(clubPost), null);
  assert.deepEqual(blockableAuthor(personPost), { id: OFFICER, name: "Jordan Reyes" });
  assert.equal(blockableAuthor({ author: null, org: null }), null);
});

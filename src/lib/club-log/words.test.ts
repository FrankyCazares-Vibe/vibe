/**
 * The Club log's words, for every kind (Dec 7, 2026; shots/L_Club_Log.png).
 *
 * Run with:
 *   node --test src/lib/club-log/words.test.ts
 *
 * WHY THE RESOLVE HOOK: as in campus-time.test.ts, Node's type stripping
 * doesn't resolve the "@/…" alias or add file extensions.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const W = (await import("./words")) as typeof import("./words");
const { CLUB_LOG_KINDS } = (await import("./kinds")) as typeof import("./kinds");
const { clubLogWords, actorLabel, snippet, GONE, pageLine } = W;

type Input = Parameters<typeof clubLogWords>[0];
const base = { count: null, detail: {}, target: null, subject: null } as const;
const words = (over: Partial<Input> & Pick<Input, "kind">) => clubLogWords({ ...base, ...over });
const priya = { name: "Priya Shah", handle: "priya" };
const here = (text: string | null, messageKind?: string) => ({ state: "here" as const, text, messageKind });

test("every kind has words", () => {
  for (const kind of CLUB_LOG_KINDS) {
    const w = words({ kind, detail: kind === "page_changed" ? { fields: ["name"] } : {} });
    assert.ok(w.line.length > 0, kind);
  }
});

test("posts: posted, edited read live; deleted keeps the line, not the words", () => {
  assert.deepEqual(words({ kind: "post_posted", subject: here("Six miles along the canal") }), {
    line: "posted to the page",
    sub: "“Six miles along the canal”",
  });
  assert.deepEqual(words({ kind: "post_edited", subject: here("New words") }), { line: "edited a post", sub: "“New words”" });
  assert.deepEqual(words({ kind: "post_deleted" }), { line: "deleted a post", sub: GONE });
  assert.equal(GONE, "The words are gone. This line stays.");
  // A posted line whose post is gone since.
  assert.equal(words({ kind: "post_posted", subject: { state: "gone" } }).sub, GONE);
  assert.equal(words({ kind: "post_posted", subject: here("   ") }).sub, null);
});

test("events: posted, cancelled, check-in, marked as here (one line with a count)", () => {
  const detail = { title: "Thursday night run" };
  assert.deepEqual(words({ kind: "event_posted", detail }), { line: "posted an event", sub: "“Thursday night run”" });
  assert.deepEqual(words({ kind: "event_cancelled", detail }), { line: "cancelled an event", sub: "“Thursday night run”" });
  assert.equal(words({ kind: "event_cancelled", detail: { ...detail, ended: true } }).line, "deleted a past event");
  assert.deepEqual(words({ kind: "checkin_started", detail }), { line: "started check-in", sub: "“Thursday night run”" });
  assert.equal(words({ kind: "checkin_marked", count: 4, detail }).line, "marked 4 people as here");
  assert.equal(words({ kind: "checkin_marked", count: 1, detail }).line, "marked 1 person as here");
  assert.equal(words({ kind: "event_posted" }).sub, null);
});

test("event changed: time, place, both, with was/now in campus time", () => {
  // 6 PM and 7 PM on Thu Jan 7 2027 in Indianapolis (EST, UTC-5).
  const was = { starts_at: "2027-01-07T23:00:00Z", ends_at: null };
  const now = { starts_at: "2027-01-08T00:00:00Z", ends_at: null };
  const t = words({ kind: "event_changed", detail: { title: "Thursday night run", time: { was, now } } });
  assert.deepEqual(t, { line: "changed an event’s time", sub: "“Thursday night run” · was 6 PM, now 7 PM" });

  const p = words({ kind: "event_changed", detail: { place: { was: "Lantern Bridge", now: null } } });
  assert.deepEqual(p, { line: "changed an event’s place", sub: "was Lantern Bridge, now no place" });

  const both = words({
    kind: "event_changed",
    detail: { time: { was, now }, place: { was: "A", now: "B" } },
  });
  assert.equal(both.line, "changed an event’s time and place");
  assert.equal(both.sub, "time was 6 PM, now 7 PM · place was A, now B");

  // Moved to another day: the day is named.
  const moved = words({
    kind: "event_changed",
    detail: { time: { was, now: { starts_at: "2027-01-09T00:30:00Z", ends_at: null } } },
  });
  assert.equal(moved.sub, "was Thu Jan 7, 6 PM, now Fri Jan 8, 7:30 PM");

  // Only the end moved.
  const ends = words({
    kind: "event_changed",
    detail: { time: { was: { ...was, ends_at: "2027-01-08T02:00:00Z" }, now: { ...was, ends_at: "2027-01-08T03:00:00Z" } } },
  });
  assert.equal(ends.sub, "ends: was 9 PM, now 10 PM");
});

test("the Board: posted reads live, polls and cards say what they are, removed shows no words", () => {
  assert.deepEqual(words({ kind: "board_posted", subject: here("Run starts at the bridge") }), {
    line: "posted to the Board",
    sub: "“Run starts at the bridge”",
  });
  assert.equal(words({ kind: "board_posted", subject: here("", "poll") }).sub, "A poll");
  assert.equal(words({ kind: "board_posted", subject: here(null, "event_card") }).sub, "An event card");
  assert.equal(words({ kind: "board_posted", subject: { state: "gone" } }).sub, GONE);
  assert.deepEqual(words({ kind: "board_removed" }), { line: "removed a message", sub: null });
});

test("people: let in (plural), officer, title, removed member and follower", () => {
  assert.equal(words({ kind: "people_let_in", count: 3 }).line, "let 3 people join");
  assert.equal(words({ kind: "people_let_in", count: 1 }).line, "let 1 person join");
  assert.equal(words({ kind: "people_let_in" }).line, "let 1 person join");
  assert.deepEqual(words({ kind: "officer_made", target: priya, detail: { title: "Treasurer" } }), {
    line: "made Priya an officer",
    sub: "Treasurer",
  });
  assert.equal(words({ kind: "officer_made", target: null }).line, "made someone an officer");
  assert.equal(words({ kind: "officer_made", target: { name: null, handle: "pz" } }).line, "made @pz an officer");
  assert.deepEqual(words({ kind: "title_changed", target: priya, detail: { title: "Treasurer" } }), {
    line: "changed a title",
    sub: "Priya · “Treasurer”",
  });
  assert.equal(words({ kind: "title_changed", target: null, detail: { title: null } }).sub, "Someone · no title");
  assert.deepEqual(words({ kind: "member_removed", target: priya }), { line: "removed a member", sub: "Priya" });
  assert.deepEqual(words({ kind: "follower_removed", target: null }), { line: "removed a follower", sub: "Someone" });
});

test("the page: name, picture, words, who can join", () => {
  assert.equal(pageLine(["name"]), "changed the club’s name");
  assert.equal(pageLine(["picture"]), "changed the club’s picture");
  assert.equal(pageLine(["words"]), "changed the club’s words");
  assert.equal(pageLine(["join"]), "changed who can join");
  assert.equal(pageLine(["name", "picture", "words"]), "changed the club’s name, picture and words");
  assert.equal(pageLine(["name", "join"]), "changed the club’s name and who can join");
  assert.equal(words({ kind: "page_changed", detail: { fields: ["picture", "join"] } }).line, "changed the club’s picture and who can join");
});

test("actor: first name, @handle, a former officer, an officer the viewer can't see", () => {
  assert.equal(actorLabel("x", { name: "Casey Lee", handle: "casey" }), "Casey");
  assert.equal(actorLabel("x", { name: "  ", handle: "casey" }), "@casey");
  assert.equal(actorLabel(null, null), "A former officer");
  assert.equal(actorLabel(null, { name: "Casey", handle: "c" }), "A former officer");
  assert.equal(actorLabel("x", null), "An officer");
});

test("snippet: one line, cut to 80 characters with an ellipsis", () => {
  assert.equal(snippet("  a\n\n b  "), "a b");
  assert.equal(snippet(""), null);
  const long = "Thursday’s run starts at the Lantern Bridge, not the canal steps, so meet there at six sharp please.";
  const cut = snippet(long)!;
  assert.ok(cut.length <= 80, `${cut.length}`);
  assert.ok(cut.endsWith("…"));
  assert.ok(!/[\s,]…$/.test(cut));
  assert.equal(words({ kind: "board_posted", subject: here(long) }).sub, `“${cut}”`);
});

test("updates to the people going, and a new owner (Dec 14, 2026): the event, never the words", () => {
  const detail = { title: "Thursday night run", body: "Use the side door." };
  assert.deepEqual(words({ kind: "event_update_sent", detail }), { line: "sent an update about Thursday night run", sub: null });
  assert.deepEqual(words({ kind: "event_update_removed", detail }), { line: "removed an update about Thursday night run", sub: null });
  assert.equal(words({ kind: "event_update_sent" }).line, "sent an update about an event");
  assert.deepEqual(words({ kind: "owner_changed", target: priya }), { line: "made Priya the owner", sub: null });
  assert.equal(words({ kind: "owner_changed", target: null }).line, "made someone the owner");
});

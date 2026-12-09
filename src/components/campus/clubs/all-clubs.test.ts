/**
 * Tests for `all-clubs.ts`: A to Z order, letter headings with "#", the
 * letter index threshold, the chips, each row's meta line (members only
 * when the route sent a number), the clock words, the "Your clubs." tile
 * order and how list answers are read.
 *
 * Run with:
 *   node --test src/components/campus/clubs/all-clubs.test.ts
 *
 * Resolve hook as in `events/for-you-view.test.ts`.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("all-clubs.test.ts needs Node >= 22.15 (module.registerHooks)");
}
const SRC_ROOT = new URL("../../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    }
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const A = await import("./all-clubs");
type ClubListRow = import("./types").ClubListRow;

let seq = 0;
function club(name: string, over: Partial<ClubListRow> = {}): ClubListRow {
  seq += 1;
  return {
    id: `org-${String(seq).padStart(3, "0")}`,
    handle: `club${seq}`,
    name,
    logo_url: null,
    member_count: null,
    join_policy: "open",
    audience: "both",
    role: null,
    join_state: "can_join",
    join_reason: null,
    pending_invite: null,
    org_follow_state: "not_following",
    meeting_time: "",
    meeting_day: null,
    meeting_start_min: null,
    meeting_place: "",
    ...over,
  };
}
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

// Inside "#", the collator's own order (symbols before digits, as ICU sorts).
test("A to Z: case-insensitive, numbers read as numbers, accents fold, '#' names last, ties by id", () => {
  const rows = [
    club("chess Club"),
    club("Archery"),
    club("Club 10"),
    club("Club 2"),
    club("École Society"),
    club("3D Printing"),
    club("✨ Sparkle"),
    club("Beta"),
    club("beta"),
  ];
  const sorted = A.sortClubs(rows);
  assert.deepEqual(names(sorted), ["Archery", "Beta", "beta", "chess Club", "Club 2", "Club 10", "École Society", "✨ Sparkle", "3D Printing"]);
  // The input is untouched.
  assert.equal(rows[0].name, "chess Club");
});

test("letter headings: one per first letter, accents under their letter, everything else under '#' at the end", () => {
  const groups = A.groupByLetter([club("zeta"), club("Alpha"), club("Émile"), club("2nd Street"), club("  apple"), club("eagles")]);
  assert.deepEqual(
    groups.map((g) => [g.letter, names(g.rows)]),
    [
      ["A", ["Alpha", "  apple"]],
      ["E", ["eagles", "Émile"]],
      ["Z", ["zeta"]],
      ["#", ["2nd Street"]],
    ],
  );
  assert.equal(A.letterOf(""), "#");
});

test("the letter index shows only past 30 clubs", () => {
  assert.equal(A.showLetterIndex(30), false);
  assert.equal(A.showLetterIndex(31), true);
});

test("chips: All, On this week (the given ids), Open to join", () => {
  const open = club("Open", { join_policy: "open" });
  const ask = club("Ask", { join_policy: "request" });
  const inv = club("Invite", { join_policy: "invite" });
  const rows = [open, ask, inv];
  assert.deepEqual(names(A.filterClubs(rows, "all", new Set())), ["Open", "Ask", "Invite"]);
  assert.deepEqual(names(A.filterClubs(rows, "week", new Set([ask.id]))), ["Ask"]);
  assert.deepEqual(names(A.filterClubs(rows, "open", new Set())), ["Open"]);
});

test("clock words: whole hours, half hours, noon and midnight; nonsense is null", () => {
  assert.equal(A.meetingClock(19 * 60), "7 PM");
  assert.equal(A.meetingClock(19 * 60 + 30), "7:30 PM");
  assert.equal(A.meetingClock(12 * 60), "12 PM");
  assert.equal(A.meetingClock(0), "12 AM");
  assert.equal(A.meetingClock(9 * 60 + 5), "9:05 AM");
  assert.equal(A.meetingClock(1440), null);
  assert.equal(A.meetingClock(null), null);
});

test("meta line: a set day first, else the club's own words, else who can join", () => {
  assert.equal(A.clubMetaLine(club("A", { meeting_day: 4, meeting_start_min: 1140, meeting_time: "after class" })), "Meets Thu 7 PM");
  assert.equal(A.clubMetaLine(club("B", { meeting_time: "Thursdays after class" })), "Meets Thursdays after class");
  assert.equal(A.clubMetaLine(club("C", { meeting_day: 1 })), "Meets Mon");
  assert.equal(A.clubMetaLine(club("D")), "Open to join");
  assert.equal(A.clubMetaLine(club("E", { join_policy: "request" })), "By request");
});

test("meta line: who can join when not open, then who it is for, then members only when the row has a number", () => {
  const row = club("F", { meeting_day: 2, meeting_start_min: 1110, join_policy: "invite", audience: "purdue", member_count: 34 });
  assert.equal(A.clubMetaLine(row), "Meets Tue 6:30 PM · Invite only · Purdue only · 34 members");
  assert.equal(A.clubMetaLine(club("G", { audience: "iu", member_count: null })), "Open to join · IU only");
  assert.equal(A.clubMetaLine(club("H", { join_policy: "request", member_count: 5 })), "By request · 5 members");
  // No handle, no follower count, ever.
  const line = A.clubMetaLine({ ...club("I", { member_count: 12 }), follower_count: 99 } as ClubListRow);
  assert.doesNotMatch(line, /99|follow|@/i);
});

test("Your clubs: members first then follows, A to Z inside each; the tab's taps win", () => {
  const climb = club("Climbing Club", { org_follow_state: "following" });
  const data = club("Data Science Club", { role: "member", join_state: "member", org_follow_state: "following" });
  const art = club("art collective", { org_follow_state: "following" });
  const anime = club("Anime Society", { role: "owner", join_state: "member", org_follow_state: "following" });
  const chess = club("Chess Club");
  const following = [climb, data, art, anime];
  assert.deepEqual(names(A.yourClubs(following, [chess])!), ["Anime Society", "Data Science Club", "art collective", "Climbing Club"]);
  const local = (id: string) => (id === chess.id ? ("member" as const) : id === climb.id ? ("none" as const) : undefined);
  assert.deepEqual(names(A.yourClubs(following, [chess, data], local)!), ["Anime Society", "Chess Club", "Data Science Club", "art collective"]);
  assert.equal(A.yourClubs(null, [chess]), null);
});

test("reading a list answer: odd rows dropped, missing meeting fields filled, a time without a day dropped", () => {
  const raw = [
    { id: "o1", handle: "one", name: "One", join_policy: "open", member_count: 7 },
    { id: "o2", handle: "two", name: "Two", meeting_day: 3, meeting_start_min: 600, meeting_place: "Room 4", meeting_time: "x" },
    { id: "o3", handle: "three", name: "Three", meeting_day: null, meeting_start_min: 600 },
    { id: "o4", handle: "four", name: "Four", meeting_day: 9, member_count: "12" },
    { id: 5, handle: "five", name: "Five" },
    null,
  ];
  const rows = A.clubRowsFrom(raw)!;
  assert.deepEqual(
    rows.map((r) => [r.id, r.member_count, r.meeting_time, r.meeting_day, r.meeting_start_min, r.meeting_place]),
    [
      ["o1", 7, "", null, null, ""],
      ["o2", null, "x", 3, 600, "Room 4"],
      ["o3", null, "", null, null, ""],
      ["o4", null, "", null, null, ""],
    ],
  );
  assert.equal(A.clubRowsFrom({ orgs: [] }), null);
});

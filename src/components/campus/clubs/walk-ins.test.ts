/**
 * Tests for `walk-ins.ts`: the "Walk in this week." window (campus time,
 * DST-safe), which clubs' events and weekly meetings qualify, one row per
 * club, the order, the honest "loading", the cap, the "On this week" chip
 * and the tile days.
 *
 * Run with:
 *   node --test src/components/campus/clubs/walk-ins.test.ts
 *
 * The resolve hook is copied from `events/for-you-view.test.ts`: Node's
 * type stripping doesn't resolve "@/…" or add file extensions. The module
 * only `import type`s campus-home, so React is never loaded here.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import type { CampusEvent } from "@/app/campus/campus-home";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("walk-ins.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const W = await import("./walk-ins");
type ClubRelations = import("./types").ClubRelations;
type ClubListRow = import("./types").ClubListRow;
type WalkInModel = import("./walk-ins").WalkInModel;
type WalkInInput = import("./walk-ins").WalkInInput;

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Tue Dec 8 2026, 7:40 PM on campus (EST, UTC-5).
const NOW = Date.parse("2026-12-09T00:40:00Z");
// The window's exclusive end: Tue Dec 15, 12:00 AM on campus.
const END = Date.parse("2026-12-15T05:00:00Z");

type Club = { id: string; name: string };
const CHESS: Club = { id: "org-chess", name: "Chess Club" };
const CLIMB: Club = { id: "org-climb", name: "Climbing Club" };
const DATA: Club = { id: "org-data", name: "Data Science Club" };
const ANIME: Club = { id: "org-anime", name: "anime society" };

/** A club event starting at `startMs`, 2 h long unless `over` says otherwise. */
function ev(id: string, club: Club | null, startMs: number, over: Partial<CampusEvent> = {}): CampusEvent {
  return {
    id,
    org_id: club ? club.id : null,
    creator_id: "u-1",
    title: `Event ${id}`,
    description: "",
    starts_at: iso(startMs),
    ends_at: iso(startMs + 2 * HOUR),
    location: "Campus Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: club ? { id: club.id, handle: club.id.slice(4), name: club.name, logo_url: null, verified: true } : null,
    creator: null,
    ...over,
  } as CampusEvent;
}

/** A directory row; open, no meeting, not the viewer's unless `over` says. */
function club(c: Club, over: Partial<ClubListRow> = {}): ClubListRow {
  return {
    id: c.id,
    handle: c.id.slice(4),
    name: c.name,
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

function rel(members: string[], follows: string[], status: ClubRelations["status"] = "ready"): ClubRelations {
  return { status, memberIds: new Set(members), followIds: new Set(follows) };
}
const NONE = rel([], []);

function build(over: Partial<WalkInInput>): WalkInModel {
  return W.buildWalkIns({ events: [], clubs: [], relations: NONE, now: NOW, ...over });
}
function rows(m: WalkInModel) {
  assert.equal(m.status, "ready");
  return m.status === "ready" ? m.rows : [];
}
const keys = (m: WalkInModel) => rows(m).map((r) => `${r.kind}:${r.clubId}`);

test("the window on Tue Dec 8, 7:40 PM: today to Mon 14, ending at Tue 15 12:00 AM (exclusive)", () => {
  const w = W.walkInWindow(NOW);
  assert.equal(w.today.key, "2026-12-08");
  assert.equal(w.last.key, "2026-12-14");
  assert.equal(w.end, END);
  assert.equal(w.lastShort, "Mon 14");
  const m = build({ events: [ev("last-minute", CHESS, END - 60_000), ev("too-late", CLIMB, END)] });
  assert.deepEqual(keys(m), ["event:org-chess"]);
});

test("a meeting earlier today is next week's, so it falls outside; one later today is in", () => {
  // Tuesday 6 PM already started at 7:40 PM: next is Tue Dec 15, past the window.
  assert.equal(W.nextMeetingAt(2, 18 * 60, NOW), Date.parse("2026-12-15T23:00:00Z"));
  const past = build({ clubs: [club(CHESS, { meeting_day: 2, meeting_start_min: 18 * 60 })] });
  assert.deepEqual(rows(past), []);
  const later = build({ clubs: [club(CHESS, { meeting_day: 2, meeting_start_min: 21 * 60 })] });
  assert.deepEqual(keys(later), ["meeting:org-chess"]);
  // Said as the event rows say it: tonight, tomorrow, then the short day.
  const [tonight] = rows(later);
  assert.ok(tonight.kind === "meeting" && tonight.day === "Tonight");
  assert.equal(W.meetingDayWord(Date.parse("2026-12-09T17:00:00Z"), NOW), "Tomorrow");
  assert.equal(W.meetingDayWord(Date.parse("2026-12-11T00:00:00Z"), NOW), "Thu 10");
});

test("a meeting row carries the day, the time and the place (left out when empty)", () => {
  const m = build({
    clubs: [
      club(CHESS, { meeting_day: 4, meeting_start_min: 19 * 60, meeting_place: " the Lantern Room " }),
      club(CLIMB, { meeting_day: 5, meeting_start_min: 18 * 60 + 30 }),
    ],
  });
  const [thu, fri] = rows(m);
  assert.ok(thu.kind === "meeting" && fri.kind === "meeting");
  assert.equal(thu.at, Date.parse("2026-12-11T00:00:00Z"));
  assert.deepEqual([thu.day, thu.time, thu.place, thu.meta], ["Thu 10", "7 PM", "the Lantern Room", "Thu 10 · 7 PM · the Lantern Room"]);
  assert.deepEqual([fri.day, fri.time, fri.meta], ["Fri 11", "6:30 PM", "Fri 11 · 6:30 PM"]);
});

test("meetings need an open club with a day and a start time", () => {
  const m = build({
    clubs: [
      club(CHESS, { join_policy: "request", meeting_day: 4, meeting_start_min: 1140 }),
      club(CLIMB, { join_policy: "invite", meeting_day: 4, meeting_start_min: 1140 }),
      club(DATA, { meeting_day: 4, meeting_start_min: null, meeting_time: "Thursdays" }),
      // Open, but its audience leaves this student out: not "anyone can come".
      club(ANIME, { join_state: "audience_blocked", meeting_day: 4, meeting_start_min: 1140 }),
    ],
  });
  assert.deepEqual(rows(m), []);
});

test("members-only events never show, not even to a founder whose list carries them", () => {
  const m = build({ events: [ev("secret", CHESS, NOW + 24 * HOUR, { visibility: "members" } as Partial<CampusEvent>)] });
  assert.deepEqual(rows(m), []);
});

test("invited and By request events are not walk-ins either (Dec 11, 2026)", () => {
  const invited = ev("inv", CHESS, NOW + 24 * HOUR, { visibility: "invited" } as Partial<CampusEvent>);
  const asked = ev("ask", CHESS, NOW + 24 * HOUR, { visibility: "everyone", admission: "request" } as Partial<CampusEvent>);
  assert.deepEqual(rows(build({ events: [invited] })), []);
  assert.deepEqual(rows(build({ events: [asked] })), []);
  const open = ev("open", CHESS, NOW + 24 * HOUR, { visibility: "everyone", admission: "open" } as Partial<CampusEvent>);
  assert.equal(rows(build({ events: [open] })).length, 1);
});

test("clubs the viewer follows or is in are out, by the relations read or by the row itself", () => {
  const events = [ev("e1", CHESS, NOW + HOUR), ev("e2", CLIMB, NOW + 2 * HOUR), ev("e3", DATA, NOW + 3 * HOUR), ev("e4", ANIME, NOW + 4 * HOUR)];
  const clubs = [club(DATA, { role: "member", join_state: "member" }), club(ANIME, { org_follow_state: "following" })];
  const m = build({ events, clubs, relations: rel([CHESS.id], [CLIMB.id]) });
  assert.deepEqual(rows(m), []);
});

test("the tab's own taps win: a follow here is out, an unfollow here is in, a pinned row stays", () => {
  const events = [ev("e1", CHESS, NOW + HOUR), ev("e2", CLIMB, NOW + 2 * HOUR)];
  const local = (id: string) => (id === CHESS.id ? ("follow" as const) : id === CLIMB.id ? ("none" as const) : undefined);
  const m = build({ events, relations: rel([], [CLIMB.id]), local });
  assert.deepEqual(keys(m), ["event:org-climb"]);
  const pinned = build({ events, relations: rel([], [CLIMB.id]), local, pinned: new Set([CHESS.id]) });
  assert.deepEqual(keys(pinned), ["event:org-chess", "event:org-climb"]);
});

test("one row per club: its soonest event, and an event beats its meeting", () => {
  const events = [ev("late", CHESS, NOW + 48 * HOUR), ev("soon", CHESS, NOW + 5 * HOUR)];
  const clubs = [club(CHESS, { meeting_day: 3, meeting_start_min: 12 * 60 })];
  const m = build({ events, clubs });
  assert.equal(rows(m).length, 1);
  const [only] = rows(m);
  assert.ok(only.kind === "event" && only.ev.id === "soon");
});

test("soonest first; ties by club name (case-insensitive) then id; ended and org-less events are out", () => {
  const at = NOW + 10 * HOUR;
  const events = [
    ev("d", DATA, at),
    ev("a", ANIME, at),
    ev("c", CHESS, NOW + 2 * HOUR),
    ev("on-now", CLIMB, NOW - HOUR),
    ev("ended", { id: "org-old", name: "Old Club" }, NOW - 3 * HOUR),
    ev("legacy", null, NOW + HOUR),
  ];
  assert.deepEqual(keys(build({ events })), ["event:org-climb", "event:org-chess", "event:org-anime", "event:org-data"]);
});

test("loading until relations, events, directory and clock are all known; a failed read shows nothing", () => {
  assert.equal(build({ relations: rel([], [], "loading") }).status, "loading");
  assert.equal(build({ events: null }).status, "loading");
  assert.equal(build({ clubs: null }).status, "loading");
  const unhydrated = build({ now: 0 });
  assert.deepEqual(unhydrated, { status: "loading", window: null });
  assert.equal(build({ relations: rel([], [], "failed") }).status, "failed");
});

test("DST: a Sunday meeting across the March jump and the November fall back lands on the wall time", () => {
  // Sat Mar 13 2027, noon EST. Sunday 7 PM is EDT (UTC-4) after the jump.
  const march = Date.parse("2027-03-13T17:00:00Z");
  assert.equal(W.nextMeetingAt(0, 19 * 60, march), Date.parse("2027-03-14T23:00:00Z"));
  const w = W.walkInWindow(march);
  assert.equal(w.last.key, "2027-03-19");
  assert.equal(w.end, Date.parse("2027-03-20T04:00:00Z"));
  // Saturday 10 AM already passed today: next Saturday is outside.
  assert.equal(W.nextMeetingAt(6, 10 * 60, march), Date.parse("2027-03-20T14:00:00Z"));
  const m = W.buildWalkIns({
    events: [],
    clubs: [club(CHESS, { meeting_day: 0, meeting_start_min: 1140 }), club(CLIMB, { meeting_day: 6, meeting_start_min: 600 })],
    relations: NONE,
    now: march,
  });
  assert.deepEqual(keys(m), ["meeting:org-chess"]);
  const [sunday] = rows(m);
  // Tomorrow, in the event rows' words.
  assert.ok(sunday.kind === "meeting" && sunday.day === "Tomorrow");
  // Sat Oct 31 2026, noon EDT. Sunday Nov 1 7 PM is EST (UTC-5) after the fall back.
  const fall = Date.parse("2026-10-31T16:00:00Z");
  assert.equal(W.nextMeetingAt(0, 19 * 60, fall), Date.parse("2026-11-02T00:00:00Z"));
});

test("cap: the first 5, then '{N} more'; opened shows every row", () => {
  const seven = [1, 2, 3, 4, 5, 6, 7];
  assert.deepEqual(W.capWalkIns(seven, false), { shown: [1, 2, 3, 4, 5], more: 2 });
  assert.deepEqual(W.capWalkIns(seven, true), { shown: seven, more: 0 });
  assert.deepEqual(W.capWalkIns([1, 2, 3, 4, 5], false), { shown: [1, 2, 3, 4, 5], more: 0 });
});

test("On this week ignores follow state but keeps the other rules", () => {
  const events = [ev("e1", CHESS, NOW + HOUR), ev("secret", CLIMB, NOW + HOUR, { visibility: "members" } as Partial<CampusEvent>)];
  const clubs = [
    club(DATA, { org_follow_state: "following", meeting_day: 4, meeting_start_min: 1140 }),
    club(ANIME, { join_policy: "request", meeting_day: 4, meeting_start_min: 1140 }),
  ];
  assert.deepEqual([...(W.clubsOnThisWeek(events, clubs, NOW) ?? [])].sort(), [CHESS.id, DATA.id]);
  assert.equal(W.clubsOnThisWeek(events, clubs, 0), null);
  assert.equal(W.clubsOnThisWeek(null, clubs, NOW), null);
});

test("tile days: the club's next event, 'Thu 10' inside the week, 'Dec 24' past it", () => {
  const events = [ev("thu", CHESS, Date.parse("2026-12-11T00:00:00Z")), ev("xmas", CLIMB, Date.parse("2026-12-24T23:00:00Z")), ev("now", DATA, NOW - HOUR)];
  const days = W.nextEventDays(events, NOW);
  assert.equal(days.get(CHESS.id), "Thu 10");
  assert.equal(days.get(CLIMB.id), "Dec 24");
  assert.equal(days.get(DATA.id), "Tue 8");
});

// ── Club kinds (Dec 10, 2026): clubs that fit the viewer's picks first ─────

const withTags = (row: ClubListRow, tags: string[]) => ({ ...row, tags }) as ClubListRow;

test("kinds: matching clubs come first, soonest within each group; the row's fit is the viewer's own pick", () => {
  const m = build({
    events: [
      ev("chess-soon", CHESS, NOW + 1 * HOUR),
      ev("data-late", DATA, NOW + 72 * HOUR),
    ],
    clubs: [
      withTags(club(CHESS), ["just-for-fun"]),
      withTags(club(DATA), ["academic-major", "gaming-tech"]),
      withTags(club(CLIMB, { meeting_day: 4, meeting_start_min: 19 * 60 }), ["sports-fitness"]),
      withTags(club(ANIME, { meeting_day: 3, meeting_start_min: 18 * 60 }), ["arts-music"]),
    ],
    viewerKinds: ["sports-fitness", "gaming-tech"],
  });
  // Climbing (Thu) and Data (Fri) fit; then Chess (tonight) and anime (Wed), soonest first.
  assert.deepEqual(keys(m), ["meeting:org-climb", "event:org-data", "event:org-chess", "meeting:org-anime"]);
  assert.deepEqual(rows(m).map((r) => r.fit), ["sports-fitness", "gaming-tech", null, null]);
});

test("kinds: no viewer picks, or none that match, keeps soonest first with no fit", () => {
  const clubs = [withTags(club(CHESS), ["faith"]), withTags(club(DATA), ["gaming-tech"])];
  const events = [ev("data", DATA, NOW + 30 * HOUR), ev("chess", CHESS, NOW + 2 * HOUR)];
  for (const viewerKinds of [undefined, null, [], ["arts-music"]]) {
    const m = build({ events, clubs, viewerKinds });
    assert.deepEqual(keys(m), ["event:org-chess", "event:org-data"]);
    assert.ok(rows(m).every((r) => r.fit === null));
  }
});

test("kinds: the event's own org.tags count when the directory row has none; a lookup wins; old tags never match", () => {
  const tagged = ev("chess", CHESS, NOW + 40 * HOUR);
  const m = build({
    events: [
      { ...tagged, org: { ...tagged.org!, tags: ["sports-fitness"] } } as CampusEvent,
      ev("data", DATA, NOW + 2 * HOUR),
      ev("climb", CLIMB, NOW + 1 * HOUR),
    ],
    clubs: [club(CHESS), withTags(club(DATA), ["climbing", "sports"]), club(CLIMB)],
    viewerKinds: ["sports-fitness", "faith"],
    kindsOf: (id) => (id === CLIMB.id ? ["faith"] : undefined),
  });
  assert.deepEqual(keys(m), ["event:org-climb", "event:org-chess", "event:org-data"]);
  assert.deepEqual(rows(m).map((r) => r.fit), ["faith", "sports-fitness", null]);
});

test("kinds: a walk-in event shaped as GET /api/events sends it (org.kinds, no tags) fits when the directory row has none", () => {
  const base = ev("chess", CHESS, NOW + 40 * HOUR);
  const apiShaped = { ...base, org: { ...base.org!, kinds: ["sports-fitness"] } } as CampusEvent;
  assert.equal("tags" in apiShaped.org!, false);
  const m = build({
    events: [apiShaped, ev("data", DATA, NOW + 2 * HOUR)],
    clubs: [club(CHESS), club(DATA)],
    viewerKinds: ["sports-fitness"],
  });
  assert.deepEqual(keys(m), ["event:org-chess", "event:org-data"]);
  assert.deepEqual(rows(m).map((r) => r.fit), ["sports-fitness", null]);
});

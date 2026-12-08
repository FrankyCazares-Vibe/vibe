/**
 * Tests for `all-events-view.ts`, the one count behind the Events tab's day
 * strip, "All events · N", the day line and the end button (Dec 8 2026,
 * PLAN.md §3b): wall-time days across both DST changes, one bucket per
 * event, all-day rows, school folds, the order (never by popularity),
 * "Later", the opening day, and the anchor promise (every kept club event
 * has a chip).
 *
 * Run with:
 *   node --test src/components/campus/events/all-events-view.test.ts
 *
 * WHY THE RESOLVE HOOK: copied from tonight/tonight-view.test.ts. Node's
 * type stripping doesn't resolve the "@/…" alias or add file extensions.
 * The module only `import type`s campus-home, so React is never loaded.
 */

import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import type { CampusEvent } from "@/app/campus/campus-home";
import type { SchoolEvent, SchoolSource } from "@/lib/school-events/types";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("all-events-view.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const V = await import("./all-events-view");

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Sat Nov 7 2026 on campus (EST, UTC-5). NOW is 4:00 PM there.
const NOW = Date.parse("2026-11-07T21:00:00Z");
/** Campus wall time from Nov 7 2026 (EST all month): `campus(17, 0, 3)` is Tue Nov 10, 5:00 PM. */
const campus = (h: number, m = 0, dayOffset = 0) =>
  Date.parse("2026-11-07T05:00:00Z") + dayOffset * 24 * HOUR + h * HOUR + m * 60_000;
const TUE = 3; // Tue Nov 10 is today + 3.

const SOURCES: SchoolSource[] = [
  { key: "iu-student-affairs", host: "Student Affairs", credit: "From the IU Indianapolis Student Affairs calendar", calendar_url: "https://events.iu.edu/studentaffairs-indianapolis/" },
];

function schoolEvent(id: string, start: number, end: number, over: Partial<SchoolEvent> = {}): SchoolEvent {
  return {
    id: `iu:${id}`,
    source: "iu-student-affairs",
    kind: "event",
    title: `Event ${id}`,
    matchup: null,
    sport: null,
    promo: null,
    starts_at: iso(start),
    ends_at: iso(end),
    location: "Campus Center",
    host: "Student Affairs",
    url: `https://events.iu.edu/event/${id}`,
    tickets_url: null,
    watch_url: null,
    featured: false,
    ...over,
  };
}

function club(id: string, start: number, end: number, over: Partial<CampusEvent> = {}): CampusEvent {
  return {
    id,
    org_id: "org-climb",
    creator_id: "u-1",
    title: `Club ${id}`,
    description: "",
    starts_at: iso(start),
    ends_at: iso(end),
    location: "Rec Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: { id: "org-climb", handle: "climbing", name: "Climbing Club", logo_url: null, verified: true },
    creator: null,
    ...over,
  };
}

type Filter = "all" | "school" | "clubs";
const build = (
  clubs: CampusEvent[],
  school: SchoolEvent[],
  opts: { filter?: Filter; now?: number; schoolOn?: boolean } = {},
) =>
  V.buildAllEvents({
    clubs,
    school,
    sources: SOURCES,
    schoolOn: opts.schoolOn ?? true,
    filter: opts.filter ?? "all",
    now: opts.now ?? NOW,
  });

const keysOf = (rows: Array<{ key: string }> | undefined) => (rows ?? []).map((r) => r.key);
const chip = (model: ReturnType<typeof build>, key: string) => {
  const c = model.days.find((d) => d.key === key);
  assert.ok(c, `chip ${key} exists`);
  return c;
};
const dayKey = (offset: number) => V.stripDays(NOW)[offset].key;

test("1. 8 day chips from today, in order, each one wall day across both DST changes", () => {
  const model = build([], []);
  const dayChips = model.days.filter((d) => d.kind === "day");
  assert.deepEqual(
    dayChips.map((d) => d.key),
    ["2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14"],
  );
  assert.equal(model.days.length, 8, "no Later chip without later club events");
  assert.equal(dayChips[0].isToday, true);
  assert.equal(dayChips[0].short, "Today");
  assert.equal(dayChips[3].short, "Tue 10");
  assert.equal(dayChips[3].weekday, "Tuesday");
  assert.equal(dayChips[3].dateLabel, "Tuesday, Nov 10");
  assert.equal(model.lastShort, "Sat 14");

  // Fall back: Sun Nov 1 2026 is 25 h on campus. From Fri Oct 30, noon EDT.
  const fall = V.stripDays(Date.parse("2026-10-30T16:00:00Z"));
  assert.deepEqual(fall.map((d) => d.key), [
    "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
  ]);
  // Spring forward: Sun Mar 14 2027 is 23 h. From Fri Mar 12, noon EST.
  const spring = V.stripDays(Date.parse("2027-03-12T17:00:00Z"));
  assert.equal(spring[2].key, "2027-03-14");
  for (const [days, longKey, hours] of [[fall, "2026-11-01", 25], [spring, "2027-03-14", 23]] as const) {
    for (let i = 0; i < days.length; i++) {
      const d = days[i];
      const want = d.key === longKey ? hours : 24;
      assert.equal(d.end - d.start, want * HOUR, `${d.key} is ${want} h`);
      if (i > 0) assert.equal(d.start, days[i - 1].end, `${d.key} starts where the day before ends`);
    }
  }
});

test("2. a school row that ended earlier today is out; one later today is on today", () => {
  const ended = schoolEvent("ended", campus(9), campus(10));
  const later = schoolEvent("later", campus(19), campus(20));
  const model = build([], [ended, later]);
  assert.deepEqual(keysOf(model.rows[dayKey(0)]), ["school:iu:later"]);
  assert.equal(V.schoolInWindow(ended, NOW, V.stripDays(NOW)), null);
  assert.equal(chip(model, dayKey(0)).count, 1);
});

test("3. a club event on since yesterday sits on today as an all-day row at the top", () => {
  const since = club("since", campus(18, 0, -1), campus(20));
  const timed = club("timed", campus(17), campus(18));
  const model = build([timed, since], []);
  const today = model.rows[dayKey(0)];
  assert.deepEqual(keysOf(today), ["club:since", "club:timed"]);
  assert.equal(today[0].allDay, true);
  assert.equal(today[1].allDay, false);
  // A short one from last night (10 PM to 3 AM), seen at 1 AM: today, all-day (began before the day).
  const oneAm = campus(1);
  const night = club("night", campus(22, 0, -1), campus(3));
  const m2 = build([night], [], { now: oneAm });
  assert.deepEqual(keysOf(m2.rows[m2.days[0].key]), ["club:night"]);
  assert.equal(m2.rows[m2.days[0].key][0].allDay, true);
});

test("4. over 12 h is all-day; 11 h and exactly 12 h are timed", () => {
  const long = club("long", campus(8, 0, TUE), campus(22, 0, TUE));
  const short = club("short", campus(9, 0, TUE), campus(20, 0, TUE));
  const twelve = club("twelve", campus(10, 0, TUE), campus(22, 0, TUE));
  const rows = build([long, short, twelve], []).rows[dayKey(TUE)];
  const allDay = Object.fromEntries(rows.map((r) => [r.key, r.allDay]));
  assert.deepEqual(allDay, { "club:long": true, "club:short": false, "club:twelve": false });
  assert.equal(V.isAllDayOn(0, 12 * HOUR, { start: 0 }), false, "exactly 12 h is timed");
  assert.equal(V.isAllDayOn(0, 12 * HOUR + 1, { start: 0 }), true, "a millisecond over is all-day");
  assert.equal(rows[0].key, "club:long", "the all-day row leads its day");
});

const pilates = (offset: number, places: [string, string, string] = ["Campus Center", "Campus Center", "Campus Center"]) => [
  schoolEvent("p1", campus(10, 30, offset), campus(11, 30, offset), { title: "Mat Pilates", location: places[0] }),
  schoolEvent("p2", campus(12, 0, offset), campus(13, 0, offset), { title: "Mat Pilates", location: places[1] }),
  schoolEvent("p3", campus(19, 0, offset), campus(20, 0, offset), { title: "Mat Pilates", location: places[2] }),
];

test("5. the same title three times on Tue folds into one row that counts 3", () => {
  const model = build([], pilates(TUE));
  const rows = model.rows[dayKey(TUE)];
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.kind, "school");
  if (row.kind !== "school") return;
  assert.equal(row.times.length, 3);
  assert.deepEqual(row.times, ["10:30 AM", "12:00 PM", "7:00 PM"]);
  assert.equal(row.count, 3);
  assert.equal(row.key, "school:iu:p1", "the first occurrence gives the row");
  assert.equal(chip(model, dayKey(TUE)).count, 3);
  assert.equal(model.total, 3);
});

test("6. the same time with different titles stays two rows", () => {
  const a = schoolEvent("y1", campus(12, 0, TUE), campus(13, 0, TUE), { title: "Yoga" });
  const b = schoolEvent("y2", campus(12, 0, TUE), campus(13, 0, TUE), { title: "Yoga (Instructor in Training)" });
  const rows = build([], [a, b]).rows[dayKey(TUE)];
  assert.deepEqual(keysOf(rows), ["school:iu:y1", "school:iu:y2"]);
  assert.ok(rows.every((r) => r.kind === "school" && r.count === 1));
});

test("7. the fold line says the weekday, and 'today' only on today", () => {
  const tue = build([], pilates(TUE));
  const tueChip = chip(tue, dayKey(TUE));
  const row = tue.rows[tueChip.key][0];
  assert.equal(V.foldLineOf(row, tueChip), "3 times Tue");
  assert.ok(row.kind === "school" && row.spoken.startsWith("Mat Pilates, 3 times Tue: 10:30 AM, 12:00 PM and 7:00 PM, Campus Center."));
  assert.ok(row.kind === "school" && !/today/i.test(row.spoken));
  // Now it IS Tuesday (8 AM): the same rows read "today".
  const onTue = build([], pilates(TUE), { now: campus(8, 0, TUE) });
  const todayChip = onTue.days[0];
  assert.equal(todayChip.key, dayKey(TUE));
  assert.equal(V.foldLineOf(onTue.rows[todayChip.key][0], todayChip), "3 times today");
  // No fold line for a single occurrence.
  const one = build([], [schoolEvent("solo", campus(12, 0, TUE), campus(13, 0, TUE))]);
  assert.equal(V.foldLineOf(one.rows[dayKey(TUE)][0], chip(one, dayKey(TUE))), null);
});

test("8. club and school rows interleave by start; ties go by title, then key", () => {
  const s5 = schoolEvent("s5", campus(17, 0, TUE), campus(18, 0, TUE), { title: "Study jam" });
  const c6 = club("c6", campus(18, 0, TUE), campus(19, 0, TUE), { title: "Bouldering" });
  const s7 = schoolEvent("s7", campus(19, 0, TUE), campus(20, 0, TUE), { title: "Film night" });
  const tieSchool = schoolEvent("tie", campus(20, 0, TUE), campus(21, 0, TUE), { title: "Alpha talk" });
  const tieClubB = club("tie-b", campus(20, 0, TUE), campus(21, 0, TUE), { title: "Beta social" });
  const tieClubA = club("tie-a", campus(20, 0, TUE), campus(21, 0, TUE), { title: "Beta social" });
  const rows = build([tieClubB, c6, tieClubA], [s7, tieSchool, s5]).rows[dayKey(TUE)];
  assert.deepEqual(keysOf(rows), [
    "school:iu:s5",
    "club:c6",
    "school:iu:s7",
    "school:iu:tie",
    "club:tie-a",
    "club:tie-b",
  ]);
});

test("9. popularity never orders: changing going_count leaves the order alone", () => {
  const mk = (going: [number, number, number]) => [
    club("a", campus(18, 0, TUE), campus(19, 0, TUE), { title: "Same", going_count: going[0] }),
    club("b", campus(18, 0, TUE), campus(19, 0, TUE), { title: "Same", going_count: going[1], interested_count: 99 }),
    club("c", campus(17, 0, TUE), campus(18, 0, TUE), { title: "Zed", going_count: going[2] }),
  ];
  const first = keysOf(build(mk([0, 0, 0]), []).rows[dayKey(TUE)]);
  const second = keysOf(build(mk([500, 3, 1]), []).rows[dayKey(TUE)]);
  const third = keysOf(build(mk([1, 900, 40]), []).rows[dayKey(TUE)]);
  assert.deepEqual(first, ["club:c", "club:a", "club:b"]);
  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
});

test("10. club events after day 8 go to one Later chip, never to a day chip", () => {
  const far = [
    club("far1", campus(18, 0, 12), campus(20, 0, 12)),
    club("far2", campus(9, 0, 12), campus(10, 0, 12)),
    club("far3", campus(18, 0, 20), campus(19, 0, 20)),
  ];
  const model = build(far, []);
  const later = model.days[model.days.length - 1];
  assert.equal(later.key, V.LATER_KEY);
  assert.equal(later.kind, "later");
  assert.equal(later.count, 3);
  assert.equal(model.days.length, 9);
  assert.deepEqual(keysOf(model.rows[V.LATER_KEY]), ["club:far2", "club:far1", "club:far3"], "by date, then time");
  for (const d of model.days.slice(0, 8)) assert.equal(d.count, 0, `${d.key} holds none of them`);
  assert.equal(model.total, 3);
  assert.equal(model.lastShort, "Sat 14", "the switch label never reads Later");
});

const MIX = {
  clubs: [
    club("today", campus(18), campus(20)),
    club("tue", campus(18, 0, TUE), campus(20, 0, TUE)),
    club("far", campus(18, 0, 12), campus(20, 0, 12)),
  ],
  school: [...pilates(TUE), schoolEvent("wed", campus(12, 0, 4), campus(13, 0, 4))],
};

test("11. total equals the sum of the chip counts under every filter", () => {
  const want: Record<Filter, number> = { all: 7, school: 4, clubs: 3 };
  for (const filter of ["all", "school", "clubs"] as const) {
    const model = build(MIX.clubs, MIX.school, { filter });
    const sum = model.days.reduce((n, d) => n + d.count, 0);
    assert.equal(model.total, sum, `${filter}: total is the sum`);
    assert.equal(model.total, want[filter], `${filter}: occurrences`);
    for (const d of model.days) {
      const rows = model.rows[d.key] ?? [];
      const occ = rows.reduce((n, r) => n + (r.kind === "school" ? r.count : 1), 0);
      assert.equal(d.count, occ, `${filter}: ${d.key} count is its rows' occurrences`);
    }
  }
  assert.equal(build(MIX.clubs, MIX.school, { filter: "school" }).days.length, 8, "School has no Later chip");
});

test("12. school switched off: no school rows, club-only counts", () => {
  const model = build(MIX.clubs, MIX.school, { schoolOn: false });
  const all = Object.values(model.rows).flat();
  assert.ok(all.every((r) => r.kind === "club"));
  assert.equal(model.total, 3);
  // A stale "school" filter with school off reads as "all", so club rows never vanish.
  assert.equal(build(MIX.clubs, MIX.school, { schoolOn: false, filter: "school" }).total, 3);
});

test("13. openingDay: today with rows, else the next day with rows (moved), else today", () => {
  const wed = [1, 2, 3, 4].map((i) => club(`w${i}`, campus(9 + i, 0, 4), campus(10 + i, 0, 4)));
  const moved = build(wed, []);
  assert.equal(chip(moved, dayKey(4)).count, 4);
  assert.deepEqual(V.openingDay(moved, dayKey(0)), { key: dayKey(4), moved: true });
  const empty = build([], []);
  assert.deepEqual(V.openingDay(empty, dayKey(0)), { key: dayKey(0), moved: false });
  const onToday = build([club("t", campus(18), campus(19)), ...wed], []);
  assert.deepEqual(V.openingDay(onToday, dayKey(0)), { key: dayKey(0), moved: false });
  // Only Later has rows: Later is never picked on open.
  const onlyLater = build([club("far", campus(18, 0, 12), campus(19, 0, 12))], []);
  assert.deepEqual(V.openingDay(onlyLater), { key: dayKey(0), moved: false });
  // The moved line's weekday.
  assert.equal(V.shortWeekdayOf(chip(moved, dayKey(4))), "Wed");
});

test("14. dayOfEvent finds a club event on its day and in Later; null for an unknown id", () => {
  const model = build(MIX.clubs, MIX.school);
  assert.equal(V.dayOfEvent(model, "tue"), dayKey(TUE));
  assert.equal(V.dayOfEvent(model, "today"), dayKey(0));
  assert.equal(V.dayOfEvent(model, "far"), V.LATER_KEY);
  assert.equal(V.dayOfEvent(model, "nope"), null);
  assert.equal(V.dayOfEvent(model, "iu:wed"), null, "a school id is never a club anchor");
});

test("15. a missing or bad end means start + 2 h; only a bad start drops a row", () => {
  assert.deepEqual(V.spanOf(iso(campus(18)), ""), { start: campus(18), end: campus(20) });
  assert.deepEqual(V.spanOf(iso(campus(18)), "not a date"), { start: campus(18), end: campus(20) });
  assert.deepEqual(V.spanOf(iso(campus(18)), iso(campus(17))), { start: campus(18), end: campus(20) }, "an end before the start");
  assert.equal(V.spanOf("not a date", iso(campus(20))), null);
  const noEnd = club("no-end", campus(18, 0, TUE), 0, { ends_at: "" });
  const badStart = club("bad", 0, campus(20, 0, TUE), { starts_at: "soon" });
  const model = build([noEnd, badStart], []);
  assert.deepEqual(keysOf(model.rows[dayKey(TUE)]), ["club:no-end"]);
  assert.equal(model.total, 1);
  assert.equal(V.clubKept(noEnd, NOW), true);
  assert.equal(V.clubKept(badStart, NOW), false);
  // Started 3 h ago with no end: its 2 h default has passed, so it's gone from both views.
  const stale = club("stale", campus(13), 0, { ends_at: "" });
  assert.equal(V.clubKept(stale, NOW), false);
  assert.equal(V.dayOfEvent(build([stale], []), "stale"), null);
});

test("16. the anchor promise: every kept club event has a chip under All and From clubs", () => {
  const clubs = [
    club("today", campus(18), campus(20)),
    club("day3", campus(18, 0, 3), campus(20, 0, 3)),
    club("day12", campus(18, 0, 12), campus(20, 0, 12)),
    club("day59", campus(18, 0, 59), campus(20, 0, 59)),
    club("since", campus(20, 0, -1), campus(23)),
    club("week-long", campus(9, 0, -3), campus(18, 0, 3)),
    club("ended", campus(9), campus(10)),
    club("bad", 0, 0, { starts_at: "x" }),
  ];
  const kept = clubs.filter((ev) => V.clubKept(ev, NOW));
  assert.deepEqual(kept.map((ev) => ev.id), ["today", "day3", "day12", "day59", "since", "week-long"]);
  for (const filter of ["all", "clubs"] as const) {
    const model = build(clubs, MIX.school, { filter });
    for (const ev of kept) assert.notEqual(V.dayOfEvent(model, ev.id), null, `${filter}: ${ev.id} has a chip`);
    assert.equal(V.dayOfEvent(model, "ended"), null);
    assert.equal(V.dayOfEvent(model, "bad"), null);
    const clubRows = Object.values(model.rows).flat().filter((r) => r.kind === "club");
    assert.equal(clubRows.length, kept.length, `${filter}: one anchor per kept event, no doubles`);
  }
});

test("17. a school row from 10 PM to 1 AM is on today at 12:30 AM and gone at 1:30 AM", () => {
  const late = schoolEvent("late", campus(22, 0, -1), campus(1));
  const half = campus(0, 30);
  const at = build([], [late], { now: half });
  assert.deepEqual(keysOf(at.rows[at.days[0].key]), ["school:iu:late"]);
  assert.equal(at.days[0].count, 1);
  const after = build([], [late], { now: campus(1, 30) });
  assert.equal(after.total, 0);
  assert.equal(V.schoolInWindow(late, campus(1, 30), V.stripDays(campus(1, 30))), null);
  // School rows after day 8 are out (never "later").
  const far = schoolEvent("far", campus(12, 0, 9), campus(13, 0, 9));
  assert.equal(V.schoolInWindow(far, NOW, V.stripDays(NOW)), null);
  assert.equal(build([], [far]).total, 0);
});

test("18. a fold prints the place only when every occurrence shares it", () => {
  const mixed = build([], pilates(TUE, ["Campus Center", "Natatorium", "Campus Center"])).rows[dayKey(TUE)];
  assert.equal(mixed.length, 1);
  assert.ok(mixed[0].kind === "school");
  if (mixed[0].kind !== "school") return;
  assert.equal(mixed[0].place, null);
  assert.ok(!mixed[0].spoken.includes("Campus Center"), "no one place read aloud for all three");
  assert.ok(mixed[0].spoken.includes("Student Affairs"), "the host instead");
  const same = build([], pilates(TUE)).rows[dayKey(TUE)][0];
  assert.ok(same.kind === "school");
  if (same.kind !== "school") return;
  assert.equal(same.place, "Campus Center");
  assert.ok(same.spoken.endsWith("Opens its calendar page in a new tab."), "an https link says it opens a new tab");
});

test("19. a Tue-Wed-Thu fair (one id from the feed) lands on each of its three chips", async () => {
  // LiveWhale gives every day of a multi-day event one id. Through the real
  // merge (Dec 8, 2026: one row per id AND start), each day keeps its copy,
  // with its own id, so Wed and Thu aren't empty.
  const { mergeSchoolEvents } = await import("@/lib/school-events/sources");
  const fair = (offset: number, over: Partial<SchoolEvent> = {}) =>
    schoolEvent("777", campus(18, 0, offset), campus(21, 0, offset), { title: "Career Fair", ...over });
  const plain = [fair(TUE), fair(TUE + 1), fair(TUE + 2)];
  // The same Wednesday listed again in a second calendar still counts once.
  const again = [fair(TUE + 1, { source: "iu-student-affairs", featured: true })];
  const school = mergeSchoolEvents([plain, again], NOW);
  assert.equal(school.length, 3);
  assert.equal(new Set(school.map((e) => e.id)).size, 3, "each day has its own id");
  const model = build([], school);
  for (const offset of [TUE, TUE + 1, TUE + 2]) {
    assert.equal(chip(model, dayKey(offset)).count, 1, `the fair on day +${offset}`);
    const rows = model.rows[dayKey(offset)];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].ev.title, "Career Fair");
    assert.equal(rows[0].kind === "school" ? rows[0].times[0] : "", "6:00 PM");
  }
  assert.equal(chip(model, dayKey(TUE - 1)).count, 0);
  assert.equal(chip(model, dayKey(TUE + 3)).count, 0);
  assert.equal(model.total, 3);
  // Every row key across the strip is unique (React keys).
  const keys = model.days.flatMap((d) => keysOf(model.rows[d.key]));
  assert.equal(new Set(keys).size, keys.length);
});

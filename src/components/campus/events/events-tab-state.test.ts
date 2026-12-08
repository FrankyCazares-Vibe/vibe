/**
 * Tests for `events-tab-state.ts`: what a deep link changes (`planReveal`),
 * the locked default vs the student's choice, the day fallback, the live
 * "Nothing on today" rule and "All in Events" (`planOpenAll`). One test()
 * per case listed in PLAN.md §6, batch 2C.
 *
 * Run with:
 *   node --test src/components/campus/events/events-tab-state.test.ts
 *
 * The resolve hook is copied from `tonight/tonight-view.test.ts` L14-45:
 * Node's type stripping doesn't resolve "@/…" or add file extensions.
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
  throw new Error("events-tab-state.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const S = await import("./events-tab-state");
const A = await import("./all-events-view");
const F = await import("./for-you-view");
type Filter = import("../tonight/types").TonightFilter;
type ClubRelations = import("./for-you-view").ClubRelations;

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Sat Nov 7 2026 on campus (EST, UTC-5). NOW is 4:00 PM there.
const NOW = Date.parse("2026-11-07T21:00:00Z");
/** Campus wall time from Nov 7 2026: `campus(19, 0, 4)` is Wed Nov 11, 7:00 PM. */
const campus = (h: number, m = 0, dayOffset = 0) =>
  Date.parse("2026-11-07T05:00:00Z") + dayOffset * 24 * HOUR + h * HOUR + m * 60_000;
const TODAY = "2026-11-07";
const TUE = "2026-11-10";
const WED = "2026-11-11";

const SOURCES: SchoolSource[] = [
  { key: "iu-student-affairs", host: "Student Affairs", credit: "From the Student Affairs calendar", calendar_url: "https://events.iu.edu/studentaffairs-indianapolis/" },
];

const MEMBER = { id: "org-data", handle: "data", name: "Data Science Club", logo_url: null, verified: true };
const STRANGER = { id: "org-chess", handle: "chess", name: "Chess Club", logo_url: null, verified: true };

function club(id: string, start: number, org = STRANGER, over: Partial<CampusEvent> = {}): CampusEvent {
  return {
    id,
    org_id: org.id,
    creator_id: "u-1",
    title: `Club ${id}`,
    description: "",
    starts_at: iso(start),
    ends_at: iso(start + 2 * HOUR),
    location: "Rec Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org,
    creator: null,
    ...over,
  };
}

function schoolEvent(id: string, start: number): SchoolEvent {
  return {
    id: `iu:${id}`,
    source: "iu-student-affairs",
    kind: "event",
    title: `School ${id}`,
    matchup: null,
    sport: null,
    promo: null,
    starts_at: iso(start),
    ends_at: iso(start + HOUR),
    location: "Campus Center",
    host: "Student Affairs",
    url: `https://events.iu.edu/event/${id}`,
    tickets_url: null,
    watch_url: null,
    featured: false,
  };
}

const REL: ClubRelations = { status: "ready", memberIds: new Set([MEMBER.id]), followIds: new Set() };

/** Everything the hook would hold for one set of rows and one filter. */
function world(clubs: CampusEvent[], school: SchoolEvent[], filter: Filter = "all", now = NOW) {
  const base = { clubs, school, sources: SOURCES, schoolOn: true, now };
  const model = S.modelOf(base, filter);
  const picks = F.splitForYou(clubs, REL, now);
  const modelFor = (f: Filter) => (f === filter ? model : S.modelOf(base, f));
  return { base, model, picks, modelFor };
}

const NO_CHOICE = { view: null, day: null };

test("an id already drawn in For you: no change", () => {
  const w = world([club("mine", campus(19, 0, 0), MEMBER), club("other", campus(19, 0, 4))], []);
  for (const id of ["mine", "other"]) {
    const plan = S.planReveal({ id, view: "for-you", filter: "all", picks: w.picks, modelFor: w.modelFor });
    assert.deepEqual(plan, { found: true, next: null });
  }
});

test("an id on another day: All events on that day, the filter kept", () => {
  const w = world([club("today", campus(19, 0, 0)), club("wed", campus(19, 0, 4))], [], "clubs");
  const plan = S.planReveal({ id: "wed", view: "all", filter: "clubs", picks: w.picks, modelFor: w.modelFor });
  assert.deepEqual(plan, { found: true, next: { view: "all", filter: "clubs", day: WED } });
  // From For you with the id missing there is nothing to keep; a null view (not locked) goes to All events too.
  const early = S.planReveal({ id: "wed", view: null, filter: "all", picks: w.picks, modelFor: w.modelFor });
  assert.deepEqual(early.next, { view: "all", filter: "all", day: WED });
});

test("an id after day 8: the Later chip", () => {
  const w = world([club("far", campus(19, 0, 12))], []);
  const plan = S.planReveal({ id: "far", view: "all", filter: "all", picks: w.picks, modelFor: w.modelFor });
  assert.deepEqual(plan, { found: true, next: { view: "all", filter: "all", day: A.LATER_KEY } });
});

test("an id under the School filter: the filter becomes All, so the row is drawn", () => {
  const w = world([club("tue", campus(18, 0, 3))], [schoolEvent("yoga", campus(12, 0, 1))], "school");
  assert.equal(A.dayOfEvent(w.model, "tue"), null, "the School model hides club rows");
  const plan = S.planReveal({ id: "tue", view: "all", filter: "school", picks: w.picks, modelFor: w.modelFor });
  assert.deepEqual(plan, { found: true, next: { view: "all", filter: "all", day: TUE } });
});

test("an unknown id: not found and no change", () => {
  const w = world([club("a", campus(19, 0, 1))], []);
  for (const view of ["for-you", "all", null] as const) {
    const plan = S.planReveal({ id: "gone", view, filter: "all", picks: w.picks, modelFor: w.modelFor });
    assert.deepEqual(plan, { found: false, next: null });
  }
});

test("a deep link before the lock: the link's view and day win, the lock still records the default", () => {
  const w = world([club("mine", campus(19, 0, 0), MEMBER), club("wed", campus(19, 0, 4))], []);
  const link = S.planReveal({ id: "wed", view: null, filter: "all", picks: w.picks, modelFor: w.modelFor });
  assert.ok(link.next);
  const chosen = { view: link.next.view, day: link.next.day };
  const locked = S.lockDefaults({ model: w.model, picks: w.picks });
  assert.deepEqual(locked, { view: "for-you", day: TODAY, moved: false });
  assert.equal(S.resolveView(chosen, locked), "all");
  assert.equal(S.shownDay({ chosen, locked, model: w.model }), WED);
  // Without the link, the default shows.
  assert.equal(S.resolveView(NO_CHOICE, locked), "for-you");
  assert.equal(S.resolveView(NO_CHOICE, null), null);
});

test("a chosen day that vanished falls back to the opening day (midnight, Later gone)", () => {
  // Past midnight: yesterday's key is no longer a chip.
  const w = world([club("wed", campus(19, 0, 4))], [], "all", campus(0, 30, 1));
  const lockedYesterday = { view: "all" as const, day: TODAY, moved: false };
  assert.equal(S.shownDay({ chosen: NO_CHOICE, locked: lockedYesterday, model: w.model }), WED);
  assert.equal(S.shownDay({ chosen: { view: null, day: TODAY }, locked: null, model: w.model }), WED);
  // "Later" leaves under the School filter: the opening day of that model.
  const v = world([club("far", campus(19, 0, 12))], [schoolEvent("yoga", campus(12, 0, 2))], "school");
  assert.ok(!v.model.days.some((d) => d.key === A.LATER_KEY));
  const chosen = { view: "all" as const, day: A.LATER_KEY };
  assert.equal(S.shownDay({ chosen, locked: null, model: v.model }), "2026-11-09");
});

test("the moved line turns false once the filter gives today a row", () => {
  const clubs = [club("wed", campus(19, 0, 4))];
  const school = [schoolEvent("tonight", campus(20, 0, 0))];
  // Locked under "From clubs": nothing today, so it opened on Wed.
  const clubsOnly = world(clubs, school, "clubs");
  const locked = S.lockDefaults({ model: clubsOnly.model, picks: clubsOnly.picks });
  assert.deepEqual(locked, { view: "all", day: WED, moved: true });
  const shown = S.shownDay({ chosen: NO_CHOICE, locked, model: clubsOnly.model });
  assert.equal(S.movedNow({ chosen: NO_CHOICE, locked, shownKey: shown, model: clubsOnly.model }), true);
  // "All" puts tonight's school row on today: the line would be false, so it goes.
  const all = world(clubs, school, "all");
  const shownAll = S.shownDay({ chosen: NO_CHOICE, locked, model: all.model });
  assert.equal(shownAll, WED);
  assert.equal(S.movedNow({ chosen: NO_CHOICE, locked, shownKey: shownAll, model: all.model }), false);
  // A day the student picked never carries the line either.
  const picked = { view: null, day: WED };
  assert.equal(S.movedNow({ chosen: picked, locked, shownKey: WED, model: clubsOnly.model }), false);
});

test("openAll from For you on an empty today: All events, the All chip, the next day with rows", () => {
  const clubs = [club("mine", campus(19, 0, 4), MEMBER)];
  const w = world(clubs, [], "clubs");
  const locked = S.lockDefaults({ model: w.model, picks: w.picks });
  assert.equal(locked.view, "for-you");
  const plan = S.planOpenAll({ locked, modelAll: S.modelOf(w.base, "all") });
  assert.equal(plan.filter, "all");
  assert.deepEqual(plan.chosen, { view: "all", day: null });
  const modelAll = S.modelOf(w.base, plan.filter);
  assert.equal(S.resolveView(plan.chosen, plan.locked), "all");
  const shown = S.shownDay({ chosen: plan.chosen, locked: plan.locked, model: modelAll });
  assert.equal(shown, WED);
  assert.equal(S.movedNow({ chosen: plan.chosen, locked: plan.locked, shownKey: shown, model: modelAll }), true);
  // Before the lock, the lock itself lands on the opening day.
  const early = S.planOpenAll({ locked: null, modelAll });
  assert.equal(early.locked, null);
  assert.equal(S.shownDay({ chosen: early.chosen, locked: null, model: modelAll }), WED);
});

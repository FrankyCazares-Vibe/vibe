/**
 * Tests for the New event sheet's rules (new-event-form.ts, round 5).
 * Campus time is America/Indiana/Indianapolis: Jan is UTC-5, mid-March on is UTC-4.
 *
 * Run with: node --test src/lib/events/new-event-form.test.ts
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("needs Node >= 22.15 (module.registerHooks)");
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

const specifier = "./new-event-form.ts";
const F = (await import(specifier)) as typeof import("./new-event-form");

// Monday Jan 11, 2027, 10 AM on campus.
const NOW = Date.parse("2027-01-11T15:00:00Z");
const at = (iso: string) => Date.parse(iso);

test("six day chips: Today, then the weekdays, with their numbers", () => {
  const chips = F.dayChips(NOW);
  assert.deepEqual(chips.map((c) => c.label), ["Today", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  assert.deepEqual(chips.map((c) => c.dayNumber), [11, 12, 13, 14, 15, 16]);
  assert.equal(chips[0].key, "2027-01-11");
  assert.equal(chips[3].spoken, "Thursday 14");
  assert.equal(chips[0].spoken, "Today, Monday 11");
});

test("start chips: 5 to 9 PM; on today the past ones are off (5-minute grace)", () => {
  assert.deepEqual(F.startChoices("2027-01-11", NOW).map((c) => c.label), ["5 PM", "6 PM", "7 PM", "8 PM", "9 PM"]);
  assert.ok(F.startChoices("2027-01-11", NOW).every((c) => !c.disabled));
  const evening = at("2027-01-12T00:30:00Z"); // 7:30 PM on campus
  assert.deepEqual(F.startChoices("2027-01-11", evening).map((c) => c.disabled), [true, true, true, false, false]);
  assert.equal(F.halfHours("2027-01-11", NOW).length, 48);
  assert.equal(F.halfHours(null, NOW)[13].label, "6:30 AM");
});

test("Other day stops 59 days out, inside GET /api/events' 60-day window", () => {
  assert.deepEqual(F.otherDayBounds(NOW), { min: "2027-01-11", max: "2027-03-11" });
  assert.equal(F.dayAllowed("2027-03-11", NOW), true);
  assert.equal(F.dayAllowed("2027-03-12", NOW), false);
  assert.equal(F.dayAllowed("2027-01-10", NOW), false);
  // The last day's evening is still on offer.
  assert.equal(F.startChoices("2027-03-11", NOW).every((c) => !c.disabled), true);
});

test("every start the picker offers is inside the window Events lists", () => {
  const nows = [
    NOW,
    at("2027-01-11T05:00:00Z"), // just after midnight in January (the window crosses the March change)
    at("2027-09-10T04:05:00Z"), // 12:05 AM in September: day 59 is past the November change
  ];
  for (const now of nows) {
    const { min, max } = F.otherDayBounds(now);
    let day = min;
    for (let i = 0; i <= F.OTHER_DAY_MAX_DAYS; i += 1) {
      assert.ok(day <= max);
      for (const c of [...F.halfHours(day, now), ...F.startChoices(day, now)]) {
        if (c.disabled) continue;
        assert.ok(F.campusInstant(day, c.min) <= now + F.LIST_HORIZON_MS, `${day} ${c.label} from ${new Date(now).toISOString()}`);
      }
      day = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    }
  }
});

test("Other time leaves out the half hours the March clock change skips", () => {
  const spring = F.halfHours("2027-03-14", NOW);
  assert.equal(spring.length, 46);
  assert.ok(!spring.some((c) => c.label === "2 AM" || c.label === "2:30 AM"));
  assert.ok(spring.some((c) => c.label === "1:30 AM") && spring.some((c) => c.label === "3 AM"));
  assert.equal(F.wallTimeExists("2027-03-14", 150), false);
  assert.equal(F.wallTimeExists("2027-03-15", 150), true);
  // The autumn change repeats 1 AM: every half hour still exists.
  assert.equal(F.halfHours("2027-11-07", NOW).length, 48);
});

test("instants are campus wall times, across the March clock change", () => {
  assert.equal(F.campusInstant("2027-01-14", 19 * 60), at("2027-01-15T00:00:00Z"));
  assert.equal(F.campusInstant("2027-03-14", 19 * 60), at("2027-03-14T23:00:00Z"));
  assert.equal(F.campusMinutes(at("2027-01-15T00:45:00Z")), 19 * 60 + 45);
});

test("the time row's words", () => {
  assert.equal(F.timeRange(at("2027-01-15T00:00:00Z"), at("2027-01-15T01:00:00Z")), "7 to 8 PM");
  assert.equal(F.timeRange(at("2027-01-15T00:30:00Z"), at("2027-01-15T02:00:00Z")), "7:30 to 9 PM");
  assert.equal(F.timeRange(at("2027-01-14T16:00:00Z"), at("2027-01-14T18:00:00Z")), "11 AM to 1 PM");
  assert.equal(F.timeRange(at("2027-01-15T02:00:00Z"), at("2027-01-15T05:00:00Z")), "9 PM to midnight");
  assert.equal(F.timeRange(at("2027-01-16T00:00:00Z"), at("2027-01-17T19:00:00Z")), "Fri 7 PM to Sun 2 PM");
});

test("the end follows the start until it is touched", () => {
  let w: import("./new-event-form").DraftWhen = { ...F.EMPTY_WHEN, dayKey: "2027-01-14" };
  w = F.setStart(w, 19 * 60);
  assert.deepEqual(F.endsLine(w), { end: "9 PM", length: "2 hours" });
  w = F.setStart(w, 18 * 60);
  assert.deepEqual(F.endsLine(w), { end: "8 PM", length: "2 hours" });
  w = F.stepEnd(w, -1);
  w = F.stepEnd(w, -1);
  assert.deepEqual(F.endsLine(w), { end: "7 PM", length: "1 hour" });
  // Touched: a later start keeps the end where it is while that stays 30 min or more.
  w = F.setStart(w, 18 * 60 + 30);
  assert.deepEqual(F.endsLine(w), { end: "7 PM", length: "30 min" });
  // A start past the end keeps the length instead.
  w = F.setStart(w, 20 * 60);
  assert.deepEqual(F.endsLine(w), { end: "8:30 PM", length: "30 min" });
  assert.equal(F.stepEnd(w, -1).lengthMin, 30);
  assert.equal(F.stepEnd({ ...w, lengthMin: F.MAX_LENGTH_MIN }, 1).lengthMin, F.MAX_LENGTH_MIN);
  assert.equal(F.endsLine({ ...w, startMin: 21 * 60, lengthMin: 180 })?.end, "midnight");
});

test("the date tile: the month only from 14 days away", () => {
  assert.deepEqual(F.dateTile(at("2027-01-15T00:00:00Z"), NOW), { weekday: "Thu", day: 14, month: null });
  assert.equal(F.dateTile(at("2027-01-24T20:00:00Z"), NOW).month, null);
  assert.equal(F.dateTile(at("2027-01-25T20:00:00Z"), NOW).month, "Jan");
});

test("relativeDay and countsLine", () => {
  assert.equal(F.relativeDay(at("2027-01-11T23:00:00Z"), NOW), "Tonight");
  assert.equal(F.relativeDay(at("2027-01-11T17:00:00Z"), NOW), "Today");
  assert.equal(F.relativeDay(at("2027-01-12T23:00:00Z"), NOW), "Tomorrow");
  assert.equal(F.relativeDay(at("2027-01-15T00:00:00Z"), NOW), "In 3 days");
  // Began on an earlier day and still running: no word (not "Tonight" beside last week's tile).
  assert.equal(F.relativeDay(at("2027-01-11T00:00:00Z"), NOW), null); // Sun 7 PM
  assert.equal(F.relativeDay(at("2027-01-08T23:00:00Z"), NOW), null); // Fri 6 PM
  assert.equal(F.countsLine(14, 6, false), "14 going · 6 interested.");
  assert.equal(F.countsLine(3, 6, false), "6 interested.");
  assert.equal(F.countsLine(3, 0, true), "3 going.");
  assert.equal(F.countsLine(0, 4, false), null);
});

test("Post one again: distinct titles, newest first, and the day left empty", () => {
  const list = [
    { title: "Thursday night run", starts_at: "2027-01-08T00:00:00Z", ends_at: "2027-01-08T01:00:00Z", location: "The Lantern Bridge" },
    { title: " thursday  NIGHT run", starts_at: "2027-01-01T00:00:00Z", ends_at: "2027-01-01T02:00:00Z", location: "Elsewhere" },
    { title: "Saturday long run", starts_at: "2027-01-09T13:00:00Z", ends_at: "2027-01-09T15:00:00Z", location: null },
    { title: "Third", starts_at: "2027-01-02T13:00:00Z", ends_at: "2027-01-02T15:00:00Z", location: "Riverside Park" },
  ];
  const rows = F.againRows(list);
  assert.deepEqual(rows.map((r) => [r.title, r.line]), [
    ["Thursday night run", "7 to 8 PM · The Lantern Bridge"],
    ["Saturday long run", "8 to 10 AM"],
  ]);
  assert.match(rows[0].spoken, /You pick the day\.$/);
  assert.deepEqual(F.recentPlaces(list), ["The Lantern Bridge", "Elsewhere", "Riverside Park"]);
  const copy = F.copyAgain(list[0]);
  assert.deepEqual(copy, { title: "Thursday night run", when: { dayKey: null, startMin: 19 * 60, lengthMin: 60, endTouched: false }, location: "The Lantern Bridge" });
  assert.equal(F.canPost(copy.title, copy.when), false);
  assert.equal(F.canPost(copy.title, { ...copy.when, dayKey: "2027-01-14" }), true);
});

test("an edit sends only what changed; an untouched start is never re-sent", () => {
  const base = { title: "Run", description: "", location: "Bridge", startMs: 1, endMs: 2, visibility: "everyone" as const };
  assert.deepEqual(F.editChanges(base, { ...base, title: " Run " }), {});
  assert.deepEqual(F.editChanges(base, { ...base, endMs: 60_000, visibility: "members" }), {
    ends_at: new Date(60_000).toISOString(),
    visibility: "members",
  });
  const w = F.whenFromEvent("2027-01-15T00:45:00Z", "2027-01-15T01:30:00Z");
  assert.deepEqual(w, { dayKey: "2027-01-14", startMin: 19 * 60 + 45, lengthMin: 45, endTouched: false });
});

test("refusals keep today's mapping", () => {
  const base = { ok: false as const, status: 400, error: "End time must be after start", message: "Couldn't save." };
  assert.deepEqual(F.eventFormFailure({ ...base, code: "invalid_times" }), { message: "End time must be after start.", field: "times" });
  assert.deepEqual(F.eventFormFailure({ ...base, status: 422, code: "content_blocked", field: "location", error: "x" }), {
    message: "Couldn't save.",
    field: "location",
  });
  assert.equal(F.eventFormFailure({ ...base, status: 403, code: "org_unverified" }).field, null);
});

// ── Who can see it, By request, invited clubs (Dec 11, 2026, design 4.1) ────

test("an edit sends By request and the invite list only when they changed, the list as a set", () => {
  const base = { title: "Run", description: "", location: "Bridge", startMs: 1, endMs: 2, visibility: "everyone" as const };
  // Omitted admission is "open": no change, nothing sent.
  assert.deepEqual(F.editChanges(base, { ...base, admission: "open" }), {});
  assert.deepEqual(F.editChanges(base, { ...base, admission: "request" }), { admission: "request" });
  assert.deepEqual(F.editChanges({ ...base, admission: "request" }, { ...base, admission: "open" }), { admission: "open" });
  // Turning invited on sends the list, sorted, without repeats.
  assert.deepEqual(F.editChanges(base, { ...base, visibility: "invited", invitedOrgIds: ["b", "a", "b"] }), {
    visibility: "invited",
    invited_org_ids: ["a", "b"],
  });
  const invited = { ...base, visibility: "invited" as const, invitedOrgIds: ["a", "b"] };
  // The same clubs in another order: nothing to send.
  assert.deepEqual(F.editChanges(invited, { ...invited, invitedOrgIds: ["b", "a"] }), {});
  assert.deepEqual(F.editChanges(invited, { ...invited, invitedOrgIds: ["a"] }), { invited_org_ids: ["a"] });
  // Leaving invited is the visibility change alone (the route clears the list).
  assert.deepEqual(F.editChanges(invited, { ...invited, visibility: "everyone" }), { visibility: "everyone" });
});

test("audienceNarrows: only a change that takes people out", () => {
  const v = (visibility: "everyone" | "members" | "invited", invitedOrgIds: string[] = []) => ({ visibility, invitedOrgIds });
  assert.equal(F.audienceNarrows(v("everyone"), v("members")), true);
  assert.equal(F.audienceNarrows(v("everyone"), v("invited", ["a"])), true);
  assert.equal(F.audienceNarrows(v("invited", ["a"]), v("members")), true);
  assert.equal(F.audienceNarrows(v("invited", ["a", "b"]), v("invited", ["a"])), true);
  assert.equal(F.audienceNarrows(v("invited", ["a"]), v("invited", ["a", "b"])), false);
  assert.equal(F.audienceNarrows(v("members"), v("invited", ["a"])), false);
  assert.equal(F.audienceNarrows(v("members"), v("everyone")), false);
  assert.equal(F.audienceNarrows(v("everyone"), v("everyone")), false);
});

test("the lines under Who can see it and By request", () => {
  assert.equal(F.audienceHint({ visibility: "everyone", clubName: "Climbing Club", narrowing: false }), "Everyone can see it.");
  assert.equal(F.audienceHint({ visibility: "members", clubName: "Climbing Club", narrowing: false }), "Members only: only members of Climbing Club see it.");
  assert.equal(F.audienceHint({ visibility: "invited", clubName: " Climbing Club ", narrowing: false }), "Only members of Climbing Club and the clubs you invite see it.");
  assert.equal(
    F.audienceHint({ visibility: "invited", clubName: null, narrowing: true }),
    "Only members of the club and the clubs you invite see it. RSVPs and requests from people outside these clubs come off.",
  );
  const by = (o: Partial<Parameters<typeof F.admissionHint>[0]>) =>
    F.admissionHint({ visibility: "everyone", admission: "open", initial: null, clubName: "Climbing Club", ...o });
  const base = "People tap Ask to go, and an officer approves each one. Members of Climbing Club can just go.";
  assert.equal(by({}), base);
  assert.equal(by({ visibility: "members", admission: "request" }), "Members only events don't need it: only members can go.");
  assert.equal(by({ admission: "request", initial: "open" }), `${base} People already going stay going.`);
  assert.equal(by({ admission: "open", initial: "request" }), `${base} Everyone waiting becomes Going and gets a notice.`);
  assert.equal(by({ admission: "request", initial: "request" }), base);
});

test("Members only is never By request, and Clubs you invite needs 1 to 10 clubs", () => {
  assert.equal(F.admissionFor("members", "request"), "open");
  assert.equal(F.admissionFor("everyone", "request"), "request");
  assert.equal(F.admissionFor("invited", "request"), "request");
  assert.equal(F.inviteListOk("everyone", []), true);
  assert.equal(F.inviteListOk("members", []), true);
  assert.equal(F.inviteListOk("invited", []), false);
  assert.equal(F.inviteListOk("invited", ["a", "a"]), true);
  const ten = Array.from({ length: 10 }, (_, i) => `c${i}`);
  assert.equal(F.inviteListOk("invited", ten), true);
  assert.equal(F.inviteListOk("invited", [...ten, "c10"]), false);
});

test("a refusal about who can see it points at the audience controls", () => {
  const base = { ok: false as const, status: 400, error: "Pick 1 to 10 clubs on your campus.", message: "Couldn't save." };
  for (const code of ["invalid_visibility", "invalid_admission", "invalid_invited", "invited_unavailable"]) {
    assert.deepEqual(F.eventFormFailure({ ...base, code }), { message: "Pick 1 to 10 clubs on your campus.", field: "audience" }, code);
  }
});

// ── Post again (Dec 16, 2026): the same weekday and wall time, a week on ────

test("Post again: same weekday and time next week, by campus days across the autumn change", () => {
  // Thu Oct 29, 2026, 7 to 9 PM (EDT) -> Thu Nov 5, 7 PM (EST), not 6 PM.
  const w = F.nextWeekSameTime("2026-10-29T23:00:00Z", "2026-10-30T01:00:00Z", at("2026-10-30T16:00:00Z"));
  assert.deepEqual(w, { dayKey: "2026-11-05", startMin: 19 * 60, lengthMin: 120, endTouched: false });
  assert.equal(F.campusInstant("2026-11-05", 19 * 60), at("2026-11-06T00:00:00Z"));
  // Seven 24-hour blocks would have said 6 PM.
  assert.notEqual(F.campusInstant("2026-11-05", 19 * 60), at("2026-10-29T23:00:00Z") + 7 * 86_400_000);
});

test("Post again: across the March change, 7 PM stays 7 PM", () => {
  const w = F.nextWeekSameTime("2027-03-12T00:00:00Z", "2027-03-12T01:30:00Z", at("2027-03-12T17:00:00Z"));
  assert.deepEqual(w, { dayKey: "2027-03-18", startMin: 19 * 60, lengthMin: 90, endTouched: false });
  assert.equal(F.campusInstant("2027-03-18", 19 * 60), at("2027-03-18T23:00:00Z"));
});

test("Post again: an event five weeks old moves on in whole weeks, to a start at least 30 minutes ahead", () => {
  // Wed Nov 11, 2026, 7 PM. On Wed Dec 16 at noon, tonight's 7 PM is next.
  const start = "2026-11-12T00:00:00Z";
  const end = "2026-11-12T02:00:00Z";
  assert.equal(F.nextWeekSameTime(start, end, at("2026-12-16T17:00:00Z")).dayKey, "2026-12-16");
  // Exactly 30 minutes ahead still counts.
  assert.equal(F.nextWeekSameTime(start, end, at("2026-12-16T23:30:00Z")).dayKey, "2026-12-16");
  // At 6:45 PM tonight's start is too close: the week after.
  assert.equal(F.nextWeekSameTime(start, end, at("2026-12-16T23:45:00Z")).dayKey, "2026-12-23");
  // Years old: still a Wednesday, still one step past now.
  assert.equal(F.nextWeekSameTime("2024-11-14T00:00:00Z", "2024-11-14T02:00:00Z", at("2026-12-16T17:00:00Z")).dayKey, "2026-12-16");
});

test("Post again: an upcoming event goes a week after its own date", () => {
  const w = F.nextWeekSameTime("2026-12-21T00:00:00Z", "2026-12-21T02:00:00Z", at("2026-12-16T17:00:00Z"));
  assert.equal(w.dayKey, "2026-12-27");
  assert.equal(w.startMin, 19 * 60);
});

test("Post again: a 2:30 AM start the March change skips leaves the day for the officer", () => {
  // Sun Mar 7, 2027, 2:30 AM (EST); Sun Mar 14 has no 2:30 AM.
  const w = F.nextWeekSameTime("2027-03-07T07:30:00Z", "2027-03-07T09:30:00Z", at("2027-03-08T17:00:00Z"));
  assert.deepEqual(w, { dayKey: null, startMin: 150, lengthMin: 120, endTouched: false });
  // Once Mar 14 has gone by, the next Sunday has a 2:30 AM again.
  const later = F.nextWeekSameTime("2027-03-07T07:30:00Z", "2027-03-07T09:30:00Z", at("2027-03-15T16:00:00Z"));
  assert.deepEqual(later, { dayKey: "2027-03-21", startMin: 150, lengthMin: 120, endTouched: false });
});

test("Post again: past the picker's last day, odd times, odd lengths, junk", () => {
  // 63 days out: past today + 59, so the officer picks.
  assert.equal(F.nextWeekSameTime("2027-02-11T00:00:00Z", "2027-02-11T02:00:00Z", at("2026-12-16T17:00:00Z")).dayKey, null);
  // 6:45 PM for 45 minutes is kept as it is.
  const odd = F.nextWeekSameTime("2026-12-10T23:45:00Z", "2026-12-11T00:30:00Z", at("2026-12-16T17:00:00Z"));
  assert.deepEqual(odd, { dayKey: "2026-12-17", startMin: 18 * 60 + 45, lengthMin: 45, endTouched: false });
  // No length becomes 30 minutes; an end before the start, the usual 2 hours.
  assert.equal(F.nextWeekSameTime("2026-12-11T00:00:00Z", "2026-12-11T00:00:00Z", at("2026-12-16T17:00:00Z")).lengthMin, 30);
  assert.equal(F.nextWeekSameTime("2026-12-11T00:00:00Z", "2026-12-10T00:00:00Z", at("2026-12-16T17:00:00Z")).lengthMin, 120);
  assert.deepEqual(F.nextWeekSameTime("not a date", "", at("2026-12-16T17:00:00Z")), F.EMPTY_WHEN);
});

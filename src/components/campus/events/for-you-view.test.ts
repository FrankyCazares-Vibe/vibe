/**
 * Tests for `for-you-view.ts`: who is a pick and why, the order (soonest
 * first, never a count), that every kept event lands in exactly one list
 * (the "nothing lives only in For you" promise), which view the tab opens
 * on, and how the following read is parsed.
 *
 * Run with:
 *   node --test src/components/campus/events/for-you-view.test.ts
 *
 * The resolve hook is copied from `tonight/tonight-view.test.ts` L14-45:
 * Node's type stripping doesn't resolve "@/…" or add file extensions. The
 * module only `import type`s campus-home, so React is never loaded here.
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
  throw new Error("for-you-view.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const V = await import("./for-you-view");
type ClubRelations = import("./for-you-view").ClubRelations;
type ForYouModel = import("./for-you-view").ForYouModel;

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();
// Sat Nov 7 2026 on campus (EST, UTC-5). NOW is 4:00 PM there.
const NOW = Date.parse("2026-11-07T21:00:00Z");

type Club = { id: string; name: string };
const MEMBER_CLUB: Club = { id: "org-data", name: "Data Science Club" };
const FOLLOW_CLUB: Club = { id: "org-climb", name: "Climbing Club" };
const STRANGER_CLUB: Club = { id: "org-chess", name: "Chess Club" };

/** A club event starting `inHours` from NOW, 2 h long unless `over` says otherwise. */
function ev(id: string, club: Club | null, inHours: number, over: Partial<CampusEvent> = {}): CampusEvent {
  const start = NOW + inHours * HOUR;
  return {
    id,
    org_id: club ? club.id : null,
    creator_id: "u-1",
    title: `Event ${id}`,
    description: "",
    starts_at: iso(start),
    ends_at: iso(start + 2 * HOUR),
    location: "Campus Center",
    going_count: 0,
    interested_count: 0,
    viewer_status: null,
    is_creator: false,
    viewer_can_manage: false,
    org: club ? { id: club.id, handle: club.id.slice(4), name: club.name, logo_url: null, verified: true } : null,
    creator: null,
    ...over,
  };
}

function rel(members: string[], follows: string[], status: ClubRelations["status"] = "ready"): ClubRelations {
  return { status, memberIds: new Set(members), followIds: new Set(follows) };
}

const READY = rel([MEMBER_CLUB.id], [FOLLOW_CLUB.id]);
const ids = (list: { ev: CampusEvent }[]) => list.map((p) => p.ev.id);
const allIds = (m: ForYouModel) => [...ids(m.yours), ...ids(m.more)];

test("member, follow and stranger events split; members come before follows even when a follow is sooner", () => {
  const events = [
    ev("stranger", STRANGER_CLUB, 1),
    ev("follow-soon", FOLLOW_CLUB, 2),
    ev("member-late", MEMBER_CLUB, 30),
  ];
  const m = V.splitForYou(events, READY, NOW);
  assert.deepEqual(ids(m.yours), ["member-late", "follow-soon"]);
  assert.deepEqual(m.yours.map((p) => p.reason), ["member", "follow"]);
  assert.deepEqual(ids(m.more), ["stranger"]);
  assert.equal(m.more[0].reason, null);
});

test("a club the viewer is in and also follows reads 'Your club' (member wins)", () => {
  const both = rel([MEMBER_CLUB.id], [MEMBER_CLUB.id]);
  assert.equal(V.relationOf(MEMBER_CLUB.id, both), "member");
  const m = V.splitForYou([ev("a", MEMBER_CLUB, 3)], both, NOW);
  assert.equal(m.yours[0].reason, "member");
  assert.equal(V.reasonText(m.yours[0]), "Your club");
});

test("each list is soonest first, and going_count never changes the order", () => {
  const make = (counts: number[]) => [
    ev("m2", MEMBER_CLUB, 20, { going_count: counts[0] }),
    ev("m1", MEMBER_CLUB, 5, { going_count: counts[1] }),
    ev("f2", FOLLOW_CLUB, 9, { going_count: counts[2] }),
    ev("f1", FOLLOW_CLUB, 4, { going_count: counts[3] }),
    ev("s2", STRANGER_CLUB, 40, { going_count: counts[4] }),
    ev("s1", STRANGER_CLUB, 6, { going_count: counts[5] }),
    // Same start as s1: title, then id, decide.
    ev("s0", STRANGER_CLUB, 6, { going_count: counts[6], title: "Event s1" }),
  ];
  const a = V.splitForYou(make([0, 0, 0, 0, 0, 0, 0]), READY, NOW);
  const b = V.splitForYou(make([900, 1, 500, 2, 999, 3, 7]), READY, NOW);
  assert.deepEqual(ids(a.yours), ["m1", "m2", "f1", "f2"]);
  assert.deepEqual(ids(a.more), ["s0", "s1", "s2"]);
  assert.deepEqual(ids(b.yours), ids(a.yours));
  assert.deepEqual(ids(b.more), ids(a.more));
});

test("every kept event appears exactly once across yours and more (the anchor promise)", () => {
  const events = [
    ev("on-now", MEMBER_CLUB, -1),
    ev("since-yesterday", FOLLOW_CLUB, -20, { ends_at: iso(NOW + 4 * HOUR) }),
    ev("today", STRANGER_CLUB, 2),
    ev("day3", MEMBER_CLUB, 3 * 24),
    ev("day12", FOLLOW_CLUB, 12 * 24),
    ev("day59", STRANGER_CLUB, 59 * 24),
    ev("orgless", null, 8),
  ];
  for (const r of [READY, rel([], []), rel([], [], "loading"), rel([], [], "failed")]) {
    const got = allIds(V.splitForYou(events, r, NOW));
    assert.equal(got.length, events.length, `status ${r.status}`);
    assert.deepEqual([...got].sort(), events.map((e) => e.id).sort(), `status ${r.status}`);
  }
});

test("an event with no club goes to 'more' with no reason", () => {
  const orgless = ev("legacy", null, 3);
  // Even a relation set that somehow named its org_id can't make it a pick.
  const m = V.splitForYou([orgless], rel(["anything"], ["else"]), NOW);
  assert.deepEqual(ids(m.yours), []);
  assert.deepEqual(ids(m.more), ["legacy"]);
  assert.equal(m.more[0].reason, null);
  assert.equal(V.reasonText(m.more[0]), null);
});

test("defaultView: null until ready, All events with 0 picks, For you with 1", () => {
  assert.equal(V.defaultView({ ready: false, yoursCount: 3 }), null);
  assert.equal(V.defaultView({ ready: true, yoursCount: 0 }), "all");
  assert.equal(V.defaultView({ ready: true, yoursCount: 1 }), "for-you");
});

test("parseRelations: role null is a follow, member/admin/owner are members, a bad body is failed", () => {
  const r = V.parseRelations({
    ok: true,
    has_more: false,
    orgs: [
      { id: "o-follow", role: null, name: "Follow only", member_count: 12 },
      { id: "o-member", role: "member" },
      { id: "o-admin", role: "admin" },
      { id: "o-owner", role: "owner" },
    ],
  });
  assert.equal(r.status, "ready");
  assert.deepEqual([...r.followIds].sort(), ["o-follow"]);
  assert.deepEqual([...r.memberIds].sort(), ["o-admin", "o-member", "o-owner"]);
  assert.equal(V.parseRelations({ ok: true, orgs: [] }).status, "ready", "no clubs is still an answer");
  for (const bad of [null, undefined, "x", 7, {}, { ok: true }, { ok: true, orgs: "no" }, { ok: false, orgs: [] },
    { ok: true, orgs: [{ role: "member" }] }, { ok: true, orgs: [null] }, { ok: true, orgs: [{ id: "a", role: 3 }] }]) {
    const got = V.parseRelations(bad);
    assert.equal(got.status, "failed", JSON.stringify(bad));
    assert.equal(got.memberIds.size + got.followIds.size, 0);
  }
});

test("reasonText uses the club's own name and never says 'org'", () => {
  const m = V.splitForYou([ev("a", MEMBER_CLUB, 2), ev("b", FOLLOW_CLUB, 3)], READY, NOW);
  const words = m.yours.map((p) => V.reasonText(p));
  assert.deepEqual(words, ["Your club", "You follow Climbing Club"]);
  for (const w of words) assert.doesNotMatch(w ?? "", /\borgs?\b/i);
});

test("an ended event and a bad start are in neither list", () => {
  const ended = ev("ended", MEMBER_CLUB, -3); // 1 PM to 3 PM, NOW is 4 PM
  const endsNow = ev("ends-now", FOLLOW_CLUB, -2); // ends exactly at NOW
  const badStart = ev("bad", MEMBER_CLUB, 2, { starts_at: "not a date" });
  const kept = ev("kept", STRANGER_CLUB, 1);
  const m = V.splitForYou([ended, endsNow, badStart, kept], READY, NOW);
  assert.deepEqual(allIds(m), ["kept"]);
  // The same event leaves For you once the clock passes its end mid-session.
  const later = V.splitForYou([kept], READY, NOW + 4 * HOUR);
  assert.deepEqual(allIds(later), []);
});

test("with the relations read loading or failed, yours is empty and every kept event is in more", () => {
  const events = [ev("m", MEMBER_CLUB, 2), ev("f", FOLLOW_CLUB, 1), ev("s", STRANGER_CLUB, 3)];
  for (const status of ["loading", "failed"] as const) {
    const m = V.splitForYou(events, rel([MEMBER_CLUB.id], [FOLLOW_CLUB.id], status), NOW);
    assert.deepEqual(ids(m.yours), [], status);
    assert.deepEqual(ids(m.more), ["f", "m", "s"], status);
    assert.ok(m.more.every((p) => p.reason === null), status);
  }
  assert.equal(V.LOADING_RELATIONS.status, "loading");
  assert.equal(V.FAILED_RELATIONS.status, "failed");
});

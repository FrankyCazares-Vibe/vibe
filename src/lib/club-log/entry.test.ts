/**
 * cleanEntry (what recordClubLog writes) and foldRuns (one line with a
 * count), Dec 7, 2026.
 *
 * Run with:
 *   node --test src/lib/club-log/entry.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const { cleanEntry } = (await import("./entry")) as typeof import("./entry");
const { foldRuns, FOLD_GAP_MS } = (await import("./fold")) as typeof import("./fold");
const { isClubLogKind, pageFieldsFor } = (await import("./kinds")) as typeof import("./kinds");

const ORG = "11111111-1111-4111-8111-111111111111";
const ME = "22222222-2222-4222-8222-222222222222";
const EV = "33333333-3333-4333-8333-333333333333";

test("kind validation", () => {
  assert.equal(isClubLogKind("post_posted"), true);
  assert.equal(isClubLogKind("rsvp"), false);
  assert.equal(isClubLogKind(undefined), false);
  assert.deepEqual(cleanEntry({ orgId: ORG, actorId: ME, kind: "rsvp" }), { ok: false, reason: "bad_kind" });
  assert.deepEqual(cleanEntry(null), { ok: false, reason: "not_an_entry" });
});

test("ids must be uuids; org and actor are required", () => {
  assert.equal(cleanEntry({ orgId: "x", actorId: ME, kind: "post_posted" }).ok, false);
  assert.equal(cleanEntry({ orgId: ORG, kind: "post_posted" }).ok, false);
  assert.equal(cleanEntry({ orgId: ORG, actorId: ME, kind: "post_posted", subjectId: "nope" }).ok, false);
  const ok = cleanEntry({ orgId: ORG, actorId: ME, kind: "post_posted", subjectId: EV });
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual(ok.row, {
    org_id: ORG, actor_id: ME, kind: "post_posted", subject_id: EV, target_user_id: null, count: null, detail: {},
  });
});

test("never copies words: a post's content passed along is dropped", () => {
  const r = cleanEntry({ orgId: ORG, actorId: ME, kind: "post_edited", detail: { content: "secret words", title: "x" } });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.row.detail, {});
  const b = cleanEntry({ orgId: ORG, actorId: ME, kind: "board_posted", detail: { text: "hi" } as never });
  assert.ok(b.ok);
  if (b.ok) assert.deepEqual(b.row.detail, {});
});

test("counts: counted kinds default to 1, others carry none, bad counts refused", () => {
  const a = cleanEntry({ orgId: ORG, actorId: ME, kind: "people_let_in" });
  assert.ok(a.ok && a.row.count === 1);
  const b = cleanEntry({ orgId: ORG, actorId: ME, kind: "checkin_marked", count: 5, subjectId: EV });
  assert.ok(b.ok && b.row.count === 5);
  assert.equal(cleanEntry({ orgId: ORG, actorId: ME, kind: "people_let_in", count: 0 }).ok, false);
  assert.equal(cleanEntry({ orgId: ORG, actorId: ME, kind: "people_let_in", count: 1.5 }).ok, false);
  const c = cleanEntry({ orgId: ORG, actorId: ME, kind: "post_posted", count: 9 });
  assert.ok(c.ok && c.row.count === null);
});

test("event changed needs a real time or place change; titles are cut", () => {
  const same = { starts_at: "2027-01-07T23:00:00Z", ends_at: null };
  assert.deepEqual(cleanEntry({ orgId: ORG, actorId: ME, kind: "event_changed", detail: { time: { was: same, now: same } } }), {
    ok: false,
    reason: "empty_detail",
  });
  const moved = cleanEntry({
    orgId: ORG,
    actorId: ME,
    kind: "event_changed",
    detail: { title: "  Run  ", place: { was: "A", now: "B" } },
  });
  assert.ok(moved.ok);
  if (moved.ok) assert.deepEqual(moved.row.detail, { title: "Run", place: { was: "A", now: "B" } });
  const long = cleanEntry({ orgId: ORG, actorId: ME, kind: "event_posted", detail: { title: "x".repeat(500) } });
  assert.ok(long.ok && (long.row.detail.title as string).length === 140);
});

test("page changed keeps only known fields, in order; pageFieldsFor maps columns", () => {
  const r = cleanEntry({ orgId: ORG, actorId: ME, kind: "page_changed", detail: { fields: ["join", "bogus", "name"] as never } });
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.row.detail, { fields: ["name", "join"] });
  assert.equal(cleanEntry({ orgId: ORG, actorId: ME, kind: "page_changed", detail: { fields: [] } }).ok, false);
  assert.deepEqual(pageFieldsFor(["logo_url", "description", "audience", "campus_id", "name"]), ["name", "picture", "words", "join"]);
  assert.deepEqual(pageFieldsFor(["campus_id"]), []);
});

test("title changed: null means taken off; long titles cut to 32", () => {
  const off = cleanEntry({ orgId: ORG, actorId: ME, kind: "title_changed", targetUserId: EV, detail: { title: null } });
  assert.ok(off.ok);
  if (off.ok) assert.deepEqual(off.row.detail, { title: null });
  const long = cleanEntry({ orgId: ORG, actorId: ME, kind: "title_changed", detail: { title: "y".repeat(50) } });
  assert.ok(long.ok && (long.row.detail.title as string).length === 32);
});

const row = (id: string, at: string, over: Partial<import("./fold").RawLogRow> = {}) => ({
  id, actor_id: ME, kind: "checkin_marked", subject_id: EV, target_user_id: null, count: 1, detail: {}, created_at: at, ...over,
});

test("foldRuns: one officer's run of marks is one line with the sum", () => {
  const lines = foldRuns([
    row("a", "2027-01-07T23:10:00Z"),
    row("b", "2027-01-07T23:05:00Z"),
    row("c", "2027-01-07T23:00:00Z", { count: 2 }),
    row("d", "2027-01-07T22:50:00Z", { kind: "post_posted", count: null }),
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, "a");
  assert.equal(lines[0].count, 4);
  assert.deepEqual(lines[0].last, { id: "c", created_at: "2027-01-07T23:00:00Z" });
  assert.equal(lines[1].kind, "post_posted");
});

test("foldRuns: a different officer, event, gap or kind breaks the run", () => {
  const OTHER = "44444444-4444-4444-8444-444444444444";
  const gap = new Date(Date.parse("2027-01-07T23:00:00Z") - FOLD_GAP_MS - 1000).toISOString();
  const lines = foldRuns([
    row("a", "2027-01-07T23:10:00Z"),
    row("b", "2027-01-07T23:09:00Z", { actor_id: OTHER }),
    row("c", "2027-01-07T23:08:00Z", { subject_id: OTHER }),
    row("d", "2027-01-07T23:00:00Z", { subject_id: OTHER }),
    row("e", gap, { subject_id: OTHER }),
    row("f", gap, { kind: "people_let_in", subject_id: null }),
    row("g", gap, { kind: "board_posted", subject_id: null }),
    row("h", gap, { kind: "board_posted", subject_id: null }),
  ]);
  assert.deepEqual(lines.map((l) => [l.id, l.count]), [["a", 1], ["b", 1], ["c", 2], ["e", 1], ["f", 1], ["g", 1], ["h", 1]]);
});

test("an update's line keeps the event's title and drops the update's words (Dec 14, 2026)", () => {
  for (const kind of ["event_update_sent", "event_update_removed"] as const) {
    const r = cleanEntry({ orgId: ORG, actorId: ME, kind, subjectId: EV, detail: { title: " Run ", body: "secret words" } });
    assert.ok(r.ok, kind);
    if (r.ok) assert.deepEqual([r.row.detail, r.row.count, r.row.subject_id], [{ title: "Run" }, null, EV]);
  }
  const owner = cleanEntry({ orgId: ORG, actorId: ME, kind: "owner_changed", targetUserId: EV, detail: { title: "x" } });
  assert.ok(owner.ok);
  if (owner.ok) assert.deepEqual([owner.row.detail, owner.row.target_user_id], [{}, EV]);
});

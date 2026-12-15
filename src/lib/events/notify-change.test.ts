/**
 * The event-changed notice (notify-change.ts), Dec 9, 2026, plan 4C: what
 * counts as a change, who hears, the 10-minute collapse, and the send path
 * against a fake service client.
 *
 * Run with: node --test src/lib/events/notify-change.test.ts
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "@/lib/push/dispatch": stub("export function kickPushDrain() { globalThis.__kicks = (globalThis.__kicks ?? 0) + 1; }"),
  "@/lib/notify/insert-notice": stub(
    "export async function insertNotice(service, rows) { return globalThis.__insertNotice(service, rows); }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const M = await import("./notify-change");

const BASE = { starts_at: "2026-12-12T23:00:00.000Z", ends_at: "2026-12-13T01:00:00.000Z", location: "The Lodge", visibility: "everyone" };
const NOW = Date.parse("2026-12-10T15:00:00.000Z");

test("only the day, the time, the place or a switch to Members only count", () => {
  const none = M.eventChangeOf(BASE, { ...BASE });
  assert.deepEqual(none, { timeMoved: false, placeMoved: false, becameMembersOnly: false });
  assert.equal(M.changeSendsNotices(none), false);
  // The same instant written another way is no change.
  assert.equal(M.eventChangeOf(BASE, { ...BASE, starts_at: "2026-12-12T18:00:00-05:00" }).timeMoved, false);
  assert.equal(M.eventChangeOf(BASE, { ...BASE, starts_at: "2026-12-12T23:30:00.000Z" }).timeMoved, true);
  assert.equal(M.eventChangeOf(BASE, { ...BASE, ends_at: "2026-12-13T02:00:00.000Z" }).timeMoved, true);
  // Whitespace around a place is no change; a new place or a cleared one is.
  assert.equal(M.eventChangeOf(BASE, { ...BASE, location: "  The Lodge " }).placeMoved, false);
  assert.equal(M.eventChangeOf(BASE, { ...BASE, location: "The Annex" }).placeMoved, true);
  assert.equal(M.eventChangeOf(BASE, { ...BASE, location: "  " }).placeMoved, true);
  assert.equal(M.eventChangeOf({ ...BASE, location: null }, { ...BASE, location: "" }).placeMoved, false);
  // Members only now and not before; the way back sends nothing.
  assert.equal(M.eventChangeOf(BASE, { ...BASE, visibility: "members" }).becameMembersOnly, true);
  assert.equal(M.eventChangeOf({ ...BASE, visibility: "members" }, BASE).becameMembersOnly, false);
  assert.equal(M.changeSendsNotices(M.eventChangeOf({ ...BASE, visibility: "members" }, BASE)), false);
  // Invited clubs (Dec 11, 2026) narrow like Members only; an unknown value fails closed.
  assert.equal(M.eventChangeOf(BASE, { ...BASE, visibility: "invited" }).becameMembersOnly, true);
  assert.equal(M.eventChangeOf({ ...BASE, visibility: "invited" }, { ...BASE, visibility: "members" }).becameMembersOnly, true);
  assert.equal(M.eventChangeOf({ ...BASE, visibility: "invited" }, { ...BASE, visibility: "invited" }).becameMembersOnly, false);
  assert.equal(M.eventChangeOf(BASE, { ...BASE, visibility: "junk" }).becameMembersOnly, true);
});

test("who hears: RSVPs on a move, the dropped on a switch, never the editor, once each", () => {
  const rsvpIds = ["a", "b", "me"];
  const droppedIds = ["x", "b"];
  const moved = { timeMoved: true, placeMoved: false, becameMembersOnly: false };
  assert.deepEqual(M.changeRecipientIds({ change: moved, rsvpIds, droppedIds, actorId: "me" }), ["a", "b"]);
  const switched = { timeMoved: false, placeMoved: false, becameMembersOnly: true };
  assert.deepEqual(M.changeRecipientIds({ change: switched, rsvpIds, droppedIds, actorId: "me" }), ["x", "b"]);
  const both = { timeMoved: false, placeMoved: true, becameMembersOnly: true };
  assert.deepEqual(M.changeRecipientIds({ change: both, rsvpIds, droppedIds, actorId: "me" }), ["a", "b", "x"]);
});

test("someone heard from in the last 10 minutes gets a refresh, not a new row", () => {
  const recent = [
    { user_id: "a", created_at: new Date(NOW - 9 * 60_000).toISOString() },
    { user_id: "b", created_at: new Date(NOW - 10 * 60_000).toISOString() },
    { user_id: "c", created_at: "not a date" },
    { user_id: 7, created_at: new Date(NOW).toISOString() },
  ];
  assert.deepEqual(M.splitByRecentNotice(["a", "b", "c", "d"], recent, NOW), { fresh: ["b", "c", "d"], refresh: ["a"] });
});

// ── The send, against a fake service client ──────────────────────────────────

type Call = [string, ...unknown[]];
type Q = { table: string; calls: Call[] };
const METHODS = ["select", "eq", "in", "is", "or", "order", "range", "gte", "update", "delete"];
const G = globalThis as unknown as Record<string, unknown>;
const has = (q: Q, m: string, ...args: unknown[]) =>
  q.calls.some((c) => c[0] === m && args.every((a, i) => JSON.stringify(c[i + 1]) === JSON.stringify(a)));

function world(opts: {
  rsvps: Array<{ user_id: string; status: string }>;
  recent?: Array<{ user_id: string; created_at: string }>;
  members?: string[];
  membersFail?: boolean;
  /** Members by club id, for the clubs an invited-clubs event invites. */
  clubs?: Record<string, string[]>;
}) {
  const inserts: Array<Array<{ userId: string; type: string; eventStartsAt?: string }>> = [];
  G.__insertNotice = (rows: Array<{ userId: string; type: string }>) => {
    inserts.push(rows);
    return { ok: true, inserted: rows.length, skipped: 0 };
  };
  const queries: Q[] = [];
  const answer = (q: Q): unknown => {
    if (q.table === "rsvps") return opts.rsvps;
    if (q.table === "org_members") {
      for (const [id, people] of Object.entries(opts.clubs ?? {})) {
        if (has(q, "eq", "org_id", id)) return people.map((user_id) => ({ user_id }));
      }
      // The cancel helper's member check reads several clubs at once.
      const many = q.calls.find((c) => c[0] === "in" && c[1] === "org_id")?.[2] as string[] | undefined;
      if (many) return many.flatMap((id) => (id === "org" ? opts.members ?? [] : opts.clubs?.[id] ?? [])).map((user_id) => ({ user_id }));
      return (opts.members ?? []).map((user_id) => ({ user_id }));
    }
    if (q.table === "notifications" && has(q, "select", "user_id,created_at")) return opts.recent ?? [];
    if (q.table === "notifications" && q.calls.some((c) => c[0] === "update")) return (opts.recent ?? []).map(() => ({ id: "n" }));
    return [];
  };
  const client = {
    from(table: string) {
      const q: Q = { table, calls: [] };
      queries.push(q);
      const b: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          Promise.resolve()
            .then(() =>
              q.table === "org_members" && opts.membersFail ? { data: null, error: { code: "XX" } } : { data: answer(q), error: null },
            )
            .then(ok, bad),
      };
      for (const m of METHODS) b[m] = (...args: unknown[]) => (q.calls.push([m, ...args]), b);
      return b;
    },
  };
  return { client, queries, inserts };
}

const SAVED = { ...BASE, id: "ev", org_id: "org", title: "Rush" };

test("a title-only edit sends nothing and reads nothing", async () => {
  const w = world({ rsvps: [{ user_id: "a", status: "going" }] });
  const res = await M.sendEventChangeNotices(w.client as never, { before: BASE, saved: SAVED, actorId: "me", droppedIds: [] }, NOW);
  assert.deepEqual(res, { sent: 0, refreshed: 0, failed: false });
  assert.equal(w.queries.length, 0);
});

test("a moved time: going and interested hear, 'no' and the editor don't; recent ones are refreshed", async () => {
  const w = world({
    rsvps: [
      { user_id: "a", status: "going" },
      { user_id: "b", status: "maybe" },
      { user_id: "c", status: "no" },
      { user_id: "me", status: "going" },
    ],
    recent: [{ user_id: "b", created_at: new Date(NOW - 60_000).toISOString() }],
  });
  const saved = { ...SAVED, starts_at: "2026-12-12T23:30:00.000Z" };
  const res = await M.sendEventChangeNotices(w.client as never, { before: BASE, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.deepEqual(res, { sent: 1, refreshed: 1, failed: false });
  assert.deepEqual(w.inserts[0].map((r) => [r.userId, r.type, r.eventStartsAt]), [["a", "event_changed", saved.starts_at]]);
  // b's row follows the edit, with no new row (an UPDATE queues no push).
  const upd = w.queries.find((q) => q.calls.some((c) => c[0] === "update") && has(q, "eq", "type", "event_changed"))!;
  assert.ok(has(upd, "update", { event_title: "Rush", event_starts_at: saved.starts_at }));
  assert.ok(has(upd, "in", "user_id", ["b"]));
  // a's older unread change notices for this event come off first.
  const del = w.queries.find((q) => q.calls.some((c) => c[0] === "delete"))!;
  assert.ok(has(del, "is", "read_at", null) && has(del, "eq", "event_id", "ev") && has(del, "in", "user_id", ["a"]));
});

test("the switch to Members only tells only the people it took off", async () => {
  const w = world({ rsvps: [{ user_id: "a", status: "going" }] });
  const saved = { ...SAVED, visibility: "members" };
  const res = await M.sendEventChangeNotices(w.client as never, { before: BASE, saved, actorId: "me", droppedIds: ["x"] }, NOW);
  assert.equal(res.sent, 1);
  assert.deepEqual(w.inserts[0].map((r) => r.userId), ["x"]);
  assert.equal(w.queries.some((q) => q.table === "rsvps"), false, "no RSVP read when only the switch happened");
});

// ── Every copy follows the event (R26, Dec 10) ───────────────────────────────

const copyUpdates = (w: { queries: Q[] }) =>
  w.queries.filter((q) => q.table === "notifications" && has(q, "in", "type", [...M.COPY_NOTICE_TYPES]));

test("copyIsStale: a new start, or a new title read before the write; never an equal instant", () => {
  assert.equal(M.copyIsStale(BASE, { starts_at: BASE.starts_at, title: "Rush" }), false, "no title read before: only the start counts");
  assert.equal(M.copyIsStale(BASE, { starts_at: "2026-12-12T18:00:00-05:00", title: "Rush" }), false);
  assert.equal(M.copyIsStale(BASE, { starts_at: "2026-12-12T23:30:00.000Z", title: "Rush" }), true);
  assert.equal(M.copyIsStale({ ...BASE, title: "Rush" }, { starts_at: BASE.starts_at, title: "Rush" }), false);
  assert.equal(M.copyIsStale({ ...BASE, title: "Rush" }, { starts_at: BASE.starts_at, title: "Rush week" }), true);
});

test("a moved time: the older 'New event' and reminder rows take the new start, for everyone", async () => {
  const w = world({ rsvps: [{ user_id: "a", status: "going" }] });
  const saved = { ...SAVED, starts_at: "2026-12-12T23:30:00.000Z" };
  const res = await M.sendEventChangeNotices(w.client as never, { before: { ...BASE, title: "Rush" }, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.equal(res.failed, false);
  const upd = copyUpdates(w);
  assert.equal(upd.length, 1);
  assert.ok(has(upd[0], "update", { event_title: "Rush", event_starts_at: saved.starts_at }));
  assert.ok(has(upd[0], "eq", "event_id", "ev"));
  assert.deepEqual(M.COPY_NOTICE_TYPES, [
    "event_new", "event_changed", "event_reminder_day", "event_reminder_hour", "event_request", "event_request_approved",
    "event_update",
  ]);
  assert.equal(upd[0].calls.some((c) => c[0] === "in" && c[1] === "user_id"), false, "every reader's row, not only the RSVPs");
  // The copy is fixed before anyone is told.
  assert.ok(w.queries.indexOf(upd[0]) < w.queries.findIndex((q) => q.table === "rsvps"));
});

test("a rename tells nobody, but every earlier notice takes the new title", async () => {
  const w = world({ rsvps: [{ user_id: "a", status: "going" }] });
  const res = await M.sendEventChangeNotices(
    w.client as never,
    { before: { ...BASE, title: "Rush" }, saved: { ...SAVED, title: "Rush week" }, actorId: "me", droppedIds: [] },
    NOW,
  );
  assert.deepEqual(res, { sent: 0, refreshed: 0, failed: false });
  assert.equal(w.inserts.length, 0);
  assert.equal(w.queries.length, 1, "one update, no reads");
  assert.ok(has(copyUpdates(w)[0], "update", { event_title: "Rush week", event_starts_at: BASE.starts_at }));
});

test("a place-only move leaves the copy alone (nothing in it changed)", async () => {
  const w = world({ rsvps: [{ user_id: "a", status: "going" }] });
  const saved = { ...SAVED, location: "The Annex" };
  const res = await M.sendEventChangeNotices(w.client as never, { before: { ...BASE, title: "Rush" }, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.equal(res.sent, 1);
  assert.equal(copyUpdates(w).length, 0);
});

test("a Members only event: only the club's current members' rows take the new copy", async () => {
  // A follower got "New event" while it was open to everyone; then it went
  // Members only, was renamed and moved. Their old row keeps the old copy.
  const w = world({ rsvps: [], members: ["m1", "m2"] });
  const saved = { ...SAVED, visibility: "members", title: "Rush week", starts_at: "2026-12-12T23:30:00.000Z" };
  const before = { ...BASE, visibility: "members", title: "Rush" };
  const res = await M.sendEventChangeNotices(w.client as never, { before, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.equal(res.failed, false);
  const read = w.queries.find((q) => q.table === "org_members")!;
  assert.ok(has(read, "eq", "org_id", "org"));
  const upd = copyUpdates(w);
  assert.equal(upd.length, 1);
  assert.ok(has(upd[0], "update", { event_title: "Rush week", event_starts_at: saved.starts_at }));
  assert.ok(has(upd[0], "in", "user_id", ["m1", "m2"]), "only the members' ids");
});

test("a Members only event whose member read fails: no copy update at all", async () => {
  const w = world({ rsvps: [], membersFail: true });
  const saved = { ...SAVED, visibility: "members", title: "Rush week" };
  const before = { ...BASE, visibility: "members", title: "Rush" };
  const res = await M.sendEventChangeNotices(w.client as never, { before, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.equal(res.failed, true);
  assert.equal(copyUpdates(w).length, 0, "old copy beats a leak");
});

test("a Members only event with no members: nobody's copy changes", async () => {
  const w = world({ rsvps: [], members: [] });
  const saved = { ...SAVED, visibility: "members", title: "Rush week" };
  const before = { ...BASE, visibility: "members", title: "Rush" };
  const res = await M.sendEventChangeNotices(w.client as never, { before, saved, actorId: "me", droppedIds: [] }, NOW);
  assert.equal(res.failed, false);
  assert.equal(copyUpdates(w).length, 0);
});

// ── Invited clubs (Dec 11, 2026) ─────────────────────────────────────────────

test("an invited-clubs event: the club's and the invited clubs' members keep their copy, nobody else", async () => {
  const w = world({ rsvps: [], members: ["m1"], clubs: { c1: ["i1", "m1"], c2: ["i2"] } });
  const saved = { ...SAVED, visibility: "invited", title: "Mixer", starts_at: "2026-12-12T23:30:00.000Z" };
  const before = { ...BASE, visibility: "invited", title: "Rush" };
  const res = await M.sendEventChangeNotices(
    w.client as never,
    { before, saved, actorId: "me", droppedIds: [], invitedOrgIds: ["c1", "c2"] },
    NOW,
  );
  assert.equal(res.failed, false);
  const upd = copyUpdates(w);
  assert.equal(upd.length, 1);
  assert.ok(has(upd[0], "in", "user_id", ["m1", "i1", "i2"]), "the members of all three clubs, once each");
});

test("an invited-clubs event that moved: RSVPs of people in none of the clubs aren't told", async () => {
  const w = world({
    rsvps: [{ user_id: "m1", status: "going" }, { user_id: "i1", status: "maybe" }, { user_id: "gone", status: "going" }],
    members: ["m1"],
    clubs: { c1: ["i1"] },
  });
  const saved = { ...SAVED, visibility: "invited", starts_at: "2026-12-12T23:30:00.000Z" };
  const res = await M.sendEventChangeNotices(
    w.client as never,
    { before: { ...BASE, visibility: "invited" }, saved, actorId: "me", droppedIds: [], invitedOrgIds: ["c1"] },
    NOW,
  );
  assert.equal(res.sent, 2);
  assert.deepEqual(w.inserts[0].map((r) => r.userId).sort(), ["i1", "m1"]);
  const check = w.queries.find((q) => q.table === "org_members" && has(q, "in", "org_id", ["org", "c1"]));
  assert.ok(check, "one member check across the club and its invited clubs");
});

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

function world(opts: { rsvps: Array<{ user_id: string; status: string }>; recent?: Array<{ user_id: string; created_at: string }> }) {
  const inserts: Array<Array<{ userId: string; type: string; eventStartsAt?: string }>> = [];
  G.__insertNotice = (rows: Array<{ userId: string; type: string }>) => {
    inserts.push(rows);
    return { ok: true, inserted: rows.length, skipped: 0 };
  };
  const queries: Q[] = [];
  const answer = (q: Q): unknown => {
    if (q.table === "rsvps") return opts.rsvps;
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
          Promise.resolve().then(() => ({ data: answer(q), error: null })).then(ok, bad),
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
  const upd = w.queries.find((q) => q.calls.some((c) => c[0] === "update"))!;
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

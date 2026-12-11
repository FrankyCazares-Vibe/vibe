/**
 * Tests for `officer-counts.ts` (the club's view, wave 2, C7): the header's
 * counts for officers and the "needs you" line, plus the two head-count reads
 * against a recording fake of the service client.
 *
 * Run with:
 *   node --test src/lib/orgs/officer-counts.test.ts
 *
 * The resolve hook maps "@/x" to "src/x.ts" (the `following.test.ts`
 * pattern); the module loads through dynamic `import()` after it.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("officer-counts.test.ts needs Node >= 22.15");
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

const specifier = "./officer-counts.ts";
const { NEW_FOLLOWER_WINDOW_MS, excludedIdList, headerCount, loadOfficerCounts, needsYouText } = (await import(
  specifier
)) as typeof import("./officer-counts");

// ── The pure parts ───────────────────────────────────────────────────────────

test("headerCount: exact for officers, from 5 up for everyone else, null stays null", () => {
  for (const n of [0, 1, 4, 5, 120]) assert.equal(headerCount(n, true), n);
  for (const n of [0, 1, 4]) assert.equal(headerCount(n, false), null);
  for (const n of [5, 6, 120]) assert.equal(headerCount(n, false), n);
  for (const exact of [true, false]) {
    assert.equal(headerCount(null, exact), null);
    for (const bad of [Number.NaN, Infinity, -1, 2.5]) assert.equal(headerCount(bad, exact), null);
  }
});

test("needsYouText: the line, its plurals, and nothing when there is nothing", () => {
  const t = (pendingRequests: number | null, newFollowersThisWeek: number | null) =>
    needsYouText({ pendingRequests, newFollowersThisWeek });
  assert.equal(t(1, 0), "1 wants to join");
  assert.equal(t(2, 6), "2 want to join · +6 followers this week");
  assert.equal(t(0, 1), "+1 follower this week");
  assert.equal(t(null, 3), "+3 followers this week");
  assert.equal(t(1, null), "1 wants to join");
  assert.equal(t(1, 1), "1 wants to join · +1 follower this week");
  assert.equal(t(1200, 0), "1,200 want to join");
  for (const [p, f] of [[0, 0], [null, null], [0, null], [null, 0]] as const) assert.equal(t(p, f), null);
});

test("needsYouText: asks to go sit between join requests and followers (Dec 11, 2026)", () => {
  const t = (pendingRequests: number | null, pendingEventRequests: number | null, newFollowersThisWeek: number | null) =>
    needsYouText({ pendingRequests, pendingEventRequests, newFollowersThisWeek });
  assert.equal(t(0, 1, 0), "1 asking to go");
  assert.equal(t(2, 3, 6), "2 want to join · 3 asking to go · +6 followers this week");
  assert.equal(t(null, 4, null), "4 asking to go");
  assert.equal(t(1, 0, 1), "1 wants to join · +1 follower this week");
  for (const [p, e, f] of [[0, 0, 0], [null, null, null], [0, null, 0]] as const) assert.equal(t(p, e, f), null);
});

// ── The reads ────────────────────────────────────────────────────────────────

type Call = [string, ...unknown[]];
type Answer = { count?: number | null; data?: unknown; error?: unknown; throws?: boolean };

function fakeService(answers: Record<string, Answer>) {
  const queries: { table: string; calls: Call[] }[] = [];
  const client = {
    from(table: string) {
      const q = { table, calls: [] as Call[] };
      queries.push(q);
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "gte", "gt", "is", "not", "in"]) {
        chain[m] = (...args: unknown[]) => (q.calls.push([m, ...args]), chain);
      }
      chain.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => {
        const a = answers[table] ?? {};
        if (a.throws) return Promise.reject(new Error("network")).then(ok, bad);
        // org_members (the staff read) answers rows; no answer is no officers.
        const data = a.data ?? (table === "org_members" ? [] : null);
        return Promise.resolve({ count: a.count ?? null, data, error: a.error ?? null }).then(ok, bad);
      };
      return chain;
    },
  };
  return { client: client as unknown as Parameters<typeof loadOfficerCounts>[0], queries };
}

const ORG = "11111111-1111-4111-8111-111111111111";
const NOW = Date.parse("2026-10-23T12:00:00Z");
const quietly = async <T,>(fn: () => Promise<T>) => {
  const err = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = err;
  }
};

test("loadOfficerCounts: pending requests and first follows of the last 7 days, head counts only", async () => {
  const { client, queries } = fakeService({ org_join_requests: { count: 2 }, org_followers: { count: 6 } });
  assert.deepEqual(await loadOfficerCounts(client, ORG, NOW), { pendingRequests: 2, pendingEventRequests: null, newFollowersThisWeek: 6 });
  const req = queries.find((q) => q.table === "org_join_requests")!;
  assert.deepEqual(req.calls, [
    ["select", "id", { count: "exact", head: true }],
    ["eq", "org_id", ORG],
    ["eq", "status", "pending"],
  ]);
  const fol = queries.find((q) => q.table === "org_followers")!;
  assert.deepEqual(fol.calls, [
    ["select", "id", { count: "exact", head: true }],
    ["eq", "org_id", ORG],
    ["gte", "first_followed_at", new Date(NOW - NEW_FOLLOWER_WINDOW_MS).toISOString()],
  ]);
  assert.equal(new Date(NOW - NEW_FOLLOWER_WINDOW_MS).toISOString(), "2026-10-16T12:00:00.000Z");
});

test("loadOfficerCounts: a failed read is null, never zero, and the other still answers", async () => {
  const errored = fakeService({ org_join_requests: { error: { message: "boom" } }, org_followers: { count: 0 } });
  assert.deepEqual(await quietly(() => loadOfficerCounts(errored.client, ORG, NOW)), {
    pendingRequests: null,
    pendingEventRequests: null,
    newFollowersThisWeek: 0,
  });
  const thrown = fakeService({ org_join_requests: { count: 1 }, org_followers: { throws: true } });
  assert.deepEqual(await quietly(() => loadOfficerCounts(thrown.client, ORG, NOW)), {
    pendingRequests: 1,
    pendingEventRequests: null,
    newFollowersThisWeek: null,
  });
  const noClock = fakeService({ org_join_requests: { count: 1 }, org_followers: { count: 9 } });
  assert.deepEqual(await loadOfficerCounts(noClock.client, ORG, Number.NaN), { pendingRequests: 1, pendingEventRequests: null, newFollowersThisWeek: null });
  assert.equal(noClock.queries.some((q) => q.table === "org_followers"), false, "no read without a clock");
});

test("loadOfficerCounts: the officer's block pairs are left out of the pending count, uuids only", async () => {
  const a = "22222222-2222-4222-8222-222222222222";
  const b = "33333333-3333-4333-8333-333333333333";
  const { client, queries } = fakeService({ org_join_requests: { count: 0 }, org_followers: { count: 0 } });
  await loadOfficerCounts(client, ORG, NOW, new Set([a, b, a, "x),status.eq.denied"]));
  const req = queries.find((q) => q.table === "org_join_requests")!;
  assert.deepEqual(req.calls.at(-1), ["not", "user_id", "in", `(${a},${b})`]);
  const none = fakeService({});
  await loadOfficerCounts(none.client, ORG, NOW, []);
  assert.equal(none.queries.find((q) => q.table === "org_join_requests")!.calls.some((c) => c[0] === "not"), false);
});

// ── The club's own officers (walk R18, Dec 10, 2026) ─────────────────────────

const OWNER = "44444444-4444-4444-8444-444444444444";
const OFFICER = "55555555-5555-4555-8555-555555555555";

test("loadOfficerCounts: the owner's and officers' own follows are not new followers", async () => {
  const { client, queries } = fakeService({
    org_join_requests: { count: 0 },
    org_followers: { count: 0 },
    org_members: { data: [{ user_id: OWNER }, { user_id: OFFICER }, { user_id: null }] },
  });
  const counts = await loadOfficerCounts(client, ORG, NOW);
  const staff = queries.find((q) => q.table === "org_members")!;
  assert.deepEqual(staff.calls, [
    ["select", "user_id"],
    ["eq", "org_id", ORG],
    ["in", "role", ["owner", "admin"]],
  ]);
  const fol = queries.find((q) => q.table === "org_followers")!;
  assert.deepEqual(fol.calls.at(-1), ["not", "user_id", "in", `(${OWNER},${OFFICER})`]);
  // A club whose only follower is its founder: no needs-you line at all.
  assert.equal(needsYouText(counts), null);
  // The pending count isn't touched by the staff list (an officer never has a request).
  const req = queries.find((q) => q.table === "org_join_requests")!;
  assert.equal(req.calls.some((c) => c[0] === "not"), false);
});

test("loadOfficerCounts: block pairs and officers are left out together, each once", async () => {
  const blocked = "66666666-6666-4666-8666-666666666666";
  const { client, queries } = fakeService({
    org_join_requests: { count: 1 },
    org_followers: { count: 3 },
    org_members: { data: [{ user_id: OWNER }, { user_id: blocked }] },
  });
  assert.deepEqual(await loadOfficerCounts(client, ORG, NOW, [blocked]), { pendingRequests: 1, pendingEventRequests: null, newFollowersThisWeek: 3 });
  const fol = queries.find((q) => q.table === "org_followers")!;
  assert.deepEqual(fol.calls.at(-1), ["not", "user_id", "in", `(${blocked},${OWNER})`]);
});

test("loadOfficerCounts: a failed officers read leaves the follower count null, never counting them", async () => {
  for (const staffAnswer of [{ error: { message: "boom" } }, { throws: true }, { data: "nope" }] as Answer[]) {
    const { client, queries } = fakeService({
      org_join_requests: { count: 2 },
      org_followers: { count: 1 },
      org_members: staffAnswer,
    });
    assert.deepEqual(await quietly(() => loadOfficerCounts(client, ORG, NOW)), {
      pendingRequests: 2,
      pendingEventRequests: null,
      newFollowersThisWeek: null,
    });
    assert.equal(queries.some((q) => q.table === "org_followers"), false, "no follower read without the officers");
  }
});

test("excludedIdList: uuids only, each once, in first-seen order", () => {
  assert.deepEqual(excludedIdList([OWNER, "x),status.eq.denied"], new Set([OFFICER, OWNER])), [OWNER, OFFICER]);
  assert.deepEqual(excludedIdList(), []);
});

test("loadOfficerCounts: waiting asks on the club's upcoming, not deleted events, block pairs left out", async () => {
  const blocked = "77777777-7777-4777-8777-777777777777";
  const { client, queries } = fakeService({ org_join_requests: { count: 0 }, org_followers: { count: 0 }, event_requests: { count: 3 } });
  const counts = await loadOfficerCounts(client, ORG, NOW, [blocked]);
  assert.equal(counts.pendingEventRequests, 3);
  const asks = queries.find((q) => q.table === "event_requests")!;
  assert.deepEqual(asks.calls, [
    ["select", "event_id, events!inner(id)", { count: "exact", head: true }],
    ["eq", "status", "pending"],
    ["eq", "events.org_id", ORG],
    ["gt", "events.ends_at", new Date(NOW).toISOString()],
    ["is", "events.deleted_at", null],
    ["not", "user_id", "in", `(${blocked})`],
  ]);
  assert.equal(needsYouText(counts), "3 asking to go");
  const failed = fakeService({ event_requests: { error: { message: "boom" } } });
  assert.equal((await quietly(() => loadOfficerCounts(failed.client, ORG, NOW))).pendingEventRequests, null);
  const noClock = fakeService({ event_requests: { count: 9 } });
  assert.equal((await loadOfficerCounts(noClock.client, ORG, Number.NaN)).pendingEventRequests, null);
  assert.equal(noClock.queries.some((q) => q.table === "event_requests"), false, "no read without a clock");
});

/**
 * Behaviour tests for the Clubs tab's meeting fields on the club lists
 * (Dec 8 2026), run for real on stand-ins of the two Supabase clients:
 *   - GET /api/orgs?filter=discover|following: every row carries
 *     `meeting_time`, `meeting_day`, `meeting_start_min` and `meeting_place`,
 *     and the answer says `meetingColumns: true`;
 *   - a database without the schedule columns (before 20261208100000) is
 *     read again with `meeting_time` only, one without that either (before
 *     20261023100000) with neither: rows carry null / '', and
 *     `meetingColumns: false`. Any OTHER missing column is still a 500;
 *   - a start time without a day never reaches a screen.
 *
 * Run with:
 *   node --test src/lib/orgs/club-list-meeting-route.test.ts
 *
 * Harness: the one in club-counts-map-routes.test.ts (it lives here for the
 * reason given there). Server-only helpers answer from `globalThis.__cm`.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("club-list-meeting-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__cm";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.cookie; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.service; }`),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse() { return new Response('{}', { status: 422 }); }",
  ),
  "@/lib/safety/hidden-users": stub(
    "export async function loadHiddenUsers() { return { ok: true, hidden: { blocked: new Set(), muted: new Set(), ids: [] } }; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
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

// ── A fake PostgREST client: every chain is recorded and answered whole ──────

type Call = [string, ...unknown[]];
type Query = { client: "cookie" | "service"; table: string; calls: Call[] };
type Answer = { data?: unknown; error?: { code?: string; message?: string } | null };
const METHODS = ["select", "eq", "in", "is", "or", "order", "limit", "neq", "not", "gt"];
type World = { queries: Query[]; cookie: unknown; service: unknown };

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const CHESS = "dddddddd-0000-4000-8000-000000000001";
const CLIMB = "dddddddd-0000-4000-8000-000000000002";
const CAMPUS = "indianapolis";

function fakeClient(kind: Query["client"], world: World, answer: (q: Query) => Answer) {
  const settle = (q: Query, single: boolean) => {
    const a = answer(q);
    const data = single && Array.isArray(a.data) ? (a.data[0] ?? null) : (a.data ?? null);
    return { data, error: a.error ?? null, count: null };
  };
  const chain = (q: Query) => {
    const builder: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(() => settle(q, false)).then(ok, bad),
      maybeSingle: () => (q.calls.push(["maybeSingle"]), Promise.resolve().then(() => settle(q, true))),
    };
    for (const name of METHODS) builder[name] = (...args: unknown[]) => (q.calls.push([name, ...args]), builder);
    return builder;
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table: string) {
      const q: Query = { client: kind, table, calls: [] };
      world.queries.push(q);
      return chain(q);
    },
  };
}

/** Which meeting columns this stand-in database has. */
type Schema = "schedule" | "time" | "none";
const selectOf = (q: Query) => String(q.calls.find((c) => c[0] === "select")?.[1] ?? "");

function row(id: string, over: Record<string, unknown> = {}) {
  return {
    id, handle: `c${id.slice(-1)}`, name: "Club", description: "", logo_url: null, banner_url: null, is_public: true,
    backdrop_preset: "midnight", verified: true, last_activity_at: null, links: [], philanthropy: "", school: "",
    campus_id: CAMPUS, join_policy: "open", audience: "both", members: [{ count: 9 }], followers: [{ count: 0 }], ...over,
  };
}
const MEETS = { meeting_time: "after class", meeting_day: 4, meeting_start_min: 1140, meeting_place: "the Lantern Room" };

function install(schema: Schema, orgRows: Record<string, unknown>[], otherMissing = false): World {
  const world = { queries: [] } as unknown as World;
  const answer = (q: Query): Answer => {
    if (q.table === "users") return { data: [{ school: "", campus_id: CAMPUS, school_system: "iu" }] };
    if (q.table === "org_followers") return { data: [{ org_id: CHESS }, { org_id: CLIMB }] };
    if (q.client === "service" && q.table === "orgs") {
      const sel = selectOf(q);
      if (otherMissing) return { error: { code: "42703", message: "column orgs.mystery does not exist" } };
      if (schema !== "schedule" && sel.includes("meeting_day")) return { error: { code: "42703", message: "column orgs.meeting_day does not exist" } };
      if (schema === "none" && sel.includes("meeting_time")) return { error: { code: "42703", message: "column orgs.meeting_time does not exist" } };
      // Only the columns the select named come back, as PostgREST would answer.
      return {
        data: orgRows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("meeting_") || sel.includes(k)))),
      };
    }
    return { data: [] };
  };
  world.cookie = fakeClient("cookie", world, answer);
  world.service = fakeClient("service", world, answer);
  (globalThis as unknown as { __cm: World }).__cm = world;
  return world;
}

const routeFile = (path: string): string => path;
const orgs = (await import(routeFile("../../app/api/orgs/route.ts"))) as typeof import("../../app/api/orgs/route");
const get = (path: string) => new Request(`https://vibe.test${path}`);
async function json(res: Response) {
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
type Meeting = { id: string; meeting_time: unknown; meeting_day: unknown; meeting_start_min: unknown; meeting_place: unknown };
const meetings = (body: Record<string, unknown>) =>
  (body.orgs as Meeting[]).map((r) => [r.id, r.meeting_time, r.meeting_day, r.meeting_start_min, r.meeting_place]);
const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const quiet = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = quiet;
  }
};

for (const filter of ["discover", "following"] as const) {
  test(`${filter}: rows carry the four meeting fields, and the answer says the columns are there`, async () => {
    install("schedule", [row(CHESS, MEETS), row(CLIMB, { meeting_time: "", meeting_day: null, meeting_start_min: null, meeting_place: "" })]);
    const res = await json(await orgs.GET(get(`/api/orgs?filter=${filter}`)));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.meetingColumns, true);
    assert.deepEqual(meetings(res.body), [
      [CHESS, "after class", 4, 1140, "the Lantern Room"],
      [CLIMB, "", null, null, ""],
    ]);
  });
}

test("before the schedule migration: read again with meeting_time only; rows carry null / ''", async () => {
  const world = install("time", [row(CHESS, MEETS)]);
  const res = await json(await orgs.GET(get("/api/orgs?filter=discover")));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.meetingColumns, false);
  assert.deepEqual(meetings(res.body), [[CHESS, "after class", null, null, ""]]);
  const selects = world.queries.filter((q) => q.client === "service" && q.table === "orgs").map(selectOf);
  assert.equal(selects.length, 2);
  assert.ok(selects[1].includes("meeting_time") && !selects[1].includes("meeting_day"));
});

test("before either migration: read again without any meeting column", async () => {
  install("none", [row(CHESS, MEETS)]);
  const res = await json(await orgs.GET(get("/api/orgs?filter=following")));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.meetingColumns, false);
  assert.deepEqual(meetings(res.body), [[CHESS, "", null, null, ""]]);
});

test("any other missing column is still a failure, in club words", async () => {
  install("schedule", [row(CHESS, MEETS)], true);
  const res = await quietly(async () => json(await orgs.GET(get("/api/orgs?filter=discover"))));
  assert.equal(res.status, 500);
  assert.equal(res.body.code, "load_failed");
  assert.doesNotMatch(String(res.body.error), /\borgs?\b/i);
});

test("a start time without a day, or out-of-range numbers, never reach a screen", async () => {
  install("schedule", [
    row(CHESS, { ...MEETS, meeting_day: null }),
    row(CLIMB, { ...MEETS, meeting_day: 7, meeting_start_min: 2000 }),
  ]);
  const res = await json(await orgs.GET(get("/api/orgs?filter=discover")));
  assert.deepEqual(meetings(res.body), [
    [CHESS, "after class", null, null, "the Lantern Room"],
    [CLIMB, "after class", null, null, "the Lantern Room"],
  ]);
});

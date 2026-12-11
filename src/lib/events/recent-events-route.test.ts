/**
 * The New event sheet's server half (Dec 7, 2026, "New event, one card"):
 *   - GET /api/events/recent?org_id=<uuid>: a club's own events for "Post one
 *     again" and the place offers. Officers of a checked, visible club only;
 *     newest posted first, at most 10; five columns, never creator_id or
 *     cover_key; every answer no-store;
 *   - POST /api/events and the upload-url cover refusals speak the app's
 *     words: the sentences an officer sees say "club" and "checked", never
 *     "org", "verified org", "on behalf of", "attendees" or "Create". The
 *     codes the client maps are unchanged.
 *
 * Run with:
 *   node --test src/lib/events/recent-events-route.test.ts
 *
 * The resolve hook as events-list-route.test.ts: the Supabase clients, the
 * limiter and the moderation gates are data: modules that read their fakes
 * from globalThis; every other "@/" module is the real file.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("recent-events-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__recent.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__recent.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit(key, opts) { globalThis.__recent.limits.push([key, opts]); return { allowed: globalThis.__recent.allowed, retryAfterSec: 60 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse(field) { return new Response(JSON.stringify({ field }), { status: 422 }); }",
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

// Variables, so tsc doesn't read the ".ts" endings (node needs them to load the files).
const recentSpecifier = "../../app/api/events/recent/route.ts";
const eventsSpecifier = "../../app/api/events/route.ts";
const { GET } = (await import(recentSpecifier)) as typeof import("../../app/api/events/recent/route");
const { POST } = (await import(eventsSpecifier)) as typeof import("../../app/api/events/route");

// ── The world: one club, one signed-in student ──────────────────────────────

const ME = "11111111-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-07T18:00:00.000Z");

type Err = { code: string; message: string };
type World = {
  user?: { id: string } | null;
  club?: { id: string; verified: boolean; hidden_at: string | null } | null;
  role?: string | null;
  events?: unknown[];
  clubError?: Err;
  eventsError?: Err;
  allowed?: boolean;
};
type Call = [string, ...unknown[]];
type Read = { table: string; calls: Call[] };

function setup(w: World) {
  const reads: Read[] = [];
  const limits: unknown[] = [];
  const club = w.club === undefined ? { id: ORG, verified: true, hidden_at: null } : w.club;
  const role = w.role === undefined ? "admin" : w.role;
  const answer = (r: Read): { data: unknown; error: unknown } => {
    if (r.table === "orgs") return w.clubError ? { data: null, error: w.clubError } : { data: club, error: null };
    if (r.table === "org_members") return { data: role ? { role } : null, error: null };
    if (r.table === "events") return w.eventsError ? { data: null, error: w.eventsError } : { data: w.events ?? [], error: null };
    throw new Error(`unexpected service read of ${r.table}`);
  };
  const service = {
    from: (table: string) => {
      const r: Read = { table, calls: [] };
      reads.push(r);
      const builder: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "limit", "insert", "single"]) {
        builder[m] = (...args: unknown[]) => {
          r.calls.push([m, ...args]);
          return builder;
        };
      }
      builder.maybeSingle = () => Promise.resolve().then(() => answer(r));
      builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve().then(() => answer(r)).then(resolve, reject);
      return builder;
    },
  };
  const cookie = {
    auth: { getUser: async () => ({ data: { user: w.user === undefined ? { id: ME } : w.user }, error: null }) },
    from: () => {
      throw new Error("the cookie client reads nothing here");
    },
  };
  (globalThis as unknown as { __recent: unknown }).__recent = { cookie, service, limits, allowed: w.allowed ?? true };
  return { reads, limits, eventReads: () => reads.filter((r) => r.table === "events") };
}

const get = (qs = `?org_id=${ORG}`) => GET(new Request(`http://vibe.test/api/events/recent${qs}`));
type Body = { ok: boolean; events?: Record<string, unknown>[]; error?: string; code?: string };
const body = async (res: Response) => (await res.json()) as Body;

/** The route's error logs are kept to check. */
function quiet(t: TestContext): unknown[][] {
  const seen: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    seen.push(args);
  });
  return seen;
}

const row = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `eeeeeeee-0000-4000-8000-00000000000${n}`,
  title: `Night run ${n}`,
  starts_at: "2026-12-01T00:00:00+00:00",
  ends_at: "2026-12-01T01:00:00+00:00",
  location: n === 2 ? null : "The canal",
  ...extra,
});

// ── GET /api/events/recent ──────────────────────────────────────────────────

test("an officer gets the club's own events: newest posted first, at most 10, five columns, no-store", async (t) => {
  quiet(t);
  for (const role of ["owner", "admin"]) {
    const { eventReads, limits } = setup({ role, events: [row(1), row(2)] });
    const res = await get(`?org_id=${ORG.toUpperCase()}`);
    assert.equal(res.status, 200, role);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    const reads = eventReads();
    assert.equal(reads.length, 1);
    assert.deepEqual(reads[0]?.calls, [
      ["select", "id,title,starts_at,ends_at,location"],
      ["eq", "org_id", ORG],
      ["is", "deleted_at", null],
      ["order", "created_at", { ascending: false }],
      ["limit", 10],
    ]);
    const b = await body(res);
    assert.equal(b.ok, true);
    assert.deepEqual(b.events, [row(1), row(2)]);
    assert.deepEqual(limits, [[`event-recent:${ME}`, { limit: 120, windowSec: 600 }]]);
  }
});

test("only the five keys leave, whatever the read returned (never creator_id or cover_key)", async (t) => {
  quiet(t);
  setup({ events: [row(1, { creator_id: ME, cover_key: `orgs/${ORG}/events/x.jpg`, description: "x" })] });
  const b = await body(await get());
  assert.deepEqual(Object.keys(b.events?.[0] ?? {}), ["id", "title", "starts_at", "ends_at", "location"]);
});

test("a club with no events yet answers an empty list (the sheet shows no Post one again)", async (t) => {
  quiet(t);
  setup({ events: [] });
  assert.deepEqual(await body(await get()), { ok: true, events: [] });
});

test("refusals: same people as posting, in the app's words, every one no-store and reading no event", async (t) => {
  quiet(t);
  const cases: [World, string, number, string, string][] = [
    [{ user: null }, `?org_id=${ORG}`, 401, "unauthorized", "Unauthorized"],
    [{}, "", 400, "org_required", "Pick a club for this event."],
    [{}, "?org_id=not-a-uuid", 400, "org_required", "Pick a club for this event."],
    [{ club: null }, `?org_id=${ORG}`, 404, "not_found", "That club isn't available."],
    [{ club: { id: ORG, verified: true, hidden_at: "2026-11-01T00:00:00Z" } }, `?org_id=${ORG}`, 404, "not_found", "That club isn't available."],
    [{ role: "member" }, `?org_id=${ORG}`, 403, "org_role_required", "You can't post events for that club."],
    [{ role: "moderator" }, `?org_id=${ORG}`, 403, "org_role_required", "You can't post events for that club."],
    [{ role: null }, `?org_id=${ORG}`, 403, "org_role_required", "You can't post events for that club."],
    // A stranger hears "not yours" before "unchecked": nothing more about the club.
    [{ role: null, club: { id: ORG, verified: false, hidden_at: null } }, `?org_id=${ORG}`, 403, "org_role_required", "You can't post events for that club."],
    [{ club: { id: ORG, verified: false, hidden_at: null } }, `?org_id=${ORG}`, 403, "org_unverified", "Only a checked club can post events."],
  ];
  for (const [w, qs, status, code, error] of cases) {
    const { eventReads } = setup(w);
    const res = await get(qs);
    assert.equal(res.status, status, code);
    assert.equal(res.headers.get("Cache-Control"), "no-store", code);
    assert.deepEqual(await body(res), { ok: false, error, code }, code);
    assert.equal(eventReads().length, 0, code);
  }
});

test("over the limit: 429, no-store, nothing read", async (t) => {
  quiet(t);
  const { reads } = setup({ allowed: false });
  const res = await get();
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.equal(reads.length, 0);
});

test("a failed club or events read is 500 request_failed, logged with codes only", async (t) => {
  const seen = quiet(t);
  const err = { code: "57014", message: `timeout for ${ORG}` };
  for (const w of [{ clubError: err }, { eventsError: err }]) {
    seen.length = 0;
    setup(w);
    const res = await get();
    assert.equal(res.status, 500);
    assert.deepEqual(await body(res), { ok: false, error: "Request failed", code: "request_failed" });
    assert.equal(JSON.stringify(seen).includes(ORG), false, "no ids in the log");
    assert.equal(JSON.stringify(seen).includes("57014"), true);
  }
});

// ── POST /api/events: the officer-facing refusals ───────────────────────────

const postBody = (extra: Record<string, unknown> = {}) => ({
  title: "Night run",
  starts_at: "2026-12-08T00:00:00.000Z",
  ends_at: "2026-12-08T02:00:00.000Z",
  org_id: ORG,
  ...extra,
});
const post = (b: unknown) =>
  POST(new Request("http://vibe.test/api/events", { method: "POST", body: JSON.stringify(b) }));

test("POST refusals keep their codes and say them plainly", async (t) => {
  quiet(t);
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const cases: [World, Record<string, unknown>, number, string, string][] = [
    [{}, postBody({ org_id: undefined }), 400, "org_required", "Pick a club for this event."],
    [{}, postBody({ org_id: "nope" }), 400, "org_required", "Pick a club for this event."],
    [{ club: null }, postBody(), 404, "not_found", "That club isn't available."],
    [{ club: { id: ORG, verified: false, hidden_at: null } }, postBody(), 403, "org_unverified", "Only a checked club can post events."],
    [{ role: "member" }, postBody(), 403, "org_role_required", "You can't post events for that club."],
  ];
  for (const [w, b, status, code, error] of cases) {
    const { eventReads } = setup(w);
    const res = await post(b);
    assert.equal(res.status, status, code);
    assert.deepEqual(await res.json(), { ok: false, error, code }, code);
    assert.equal(eventReads().length, 0, `${code}: nothing written`);
  }
});

// ── The words ───────────────────────────────────────────────────────────────

/** The quoted sentences a route hands to fail() or puts in `error:`. */
function refusalSentences(file: string): string[] {
  const src = readFileSync(new URL(file, SRC_ROOT), "utf8");
  const out: string[] = [];
  for (const m of src.matchAll(/fail\(\s*\d+\s*,\s*"[a-z_]+"\s*,\s*"([^"]*)"/g)) out.push(m[1]!);
  for (const m of src.matchAll(/error:\s*"([^"]*)"/g)) out.push(m[1]!);
  for (const m of src.matchAll(/^const [A-Z_]+ = "([^"]*)";$/gm)) out.push(m[1]!);
  return out;
}

test("no refusal an officer can read uses the banned words", () => {
  const banned = [/on behalf of/i, /verified org/i, /\borgs?\b/i, /attendees/i, /\bCreate/];
  const files = [
    "app/api/events/route.ts",
    "app/api/events/[id]/route.ts",
    "app/api/events/recent/route.ts",
    "app/api/orgs/[slug]/upload-url/route.ts",
  ];
  let count = 0;
  for (const file of files) {
    for (const sentence of refusalSentences(file)) {
      count += 1;
      for (const word of banned) assert.doesNotMatch(sentence, word, `${file}: "${sentence}"`);
    }
  }
  assert.ok(count >= 20, `read ${count} sentences`);
});

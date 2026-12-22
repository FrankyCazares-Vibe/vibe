/**
 * Friends going through the real routes (Dec 16, 2026; SPEC section 2):
 *   - GET / PUT /api/me/friends-going: off unless turned on (no row = off),
 *     the service client for the signed-in person only, a rate limit and the
 *     account-restriction gate on PUT, `on` must be true or false.
 *   - GET /api/events/friends-going?ids=: 401 signed out, up to 60 uuids,
 *     rate limited, `event_friends_going` on the VIEWER's client (never the
 *     service client), no account ids in the answer.
 *
 *   node --test src/lib/events/friends-going-routes.test.ts
 *
 * WHY THE RESOLVE HOOK (as requests-routes.test.ts): the routes import
 * "next/server" and the Supabase clients; each resolves to a small data:
 * module that reads its fake from globalThis. The service fake refuses any
 * read of event_checkins (service_role has no grant on it).
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("friends-going-routes.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const LIMITED = "({ allowed: !globalThis.__fg.limited, retryAfterSec: 30, reason: globalThis.__fg.limited ? 'limited' : null })";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body, headers: (init && init.headers) || {} }; } };",
  ),
  "@/lib/supabase/server": dataModule("export async function createSupabaseServerClient() { return globalThis.__fg.cookie; }"),
  "@/lib/supabase/service": dataModule("export function createSupabaseServiceClient() { return globalThis.__fg.service; }"),
  "@/lib/rate-limit": dataModule(
    `export async function rateLimit(key, opts) { globalThis.__fg.limits.push(key); return ${LIMITED}; }\n` +
      "export function tooManyRequests(result, message) { return { status: 429, body: { ok: false, error: message || 'Too many' }, headers: {} }; }",
  ),
  "@/lib/limits/budgets": dataModule(`export async function limitFor(name, id) { globalThis.__fg.limits.push(name + ':' + id); return ${LIMITED}; }`),
  "@/lib/moderation/access": dataModule(
    "export async function requireNotRestricted() { return globalThis.__fg.restricted ? { status: 403, body: { ok: false, code: 'account_restricted' } } : null; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

type Res = { status: number; body: Record<string, unknown>; headers: Record<string, string> };
type Answer = { data?: unknown; error?: unknown };
type Call = { table: string; calls: unknown[][] };

const ME = "11111111-1111-4111-8111-111111111111";
const E1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const E2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const E3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/** A PostgREST stand-in: every chain resolves to `answer(table, calls)`. */
function fakeClient(answer: (table: string, calls: unknown[][]) => Answer, userId: string | null = ME, opts: { service?: boolean } = {}) {
  const log: Call[] = [];
  const chain = (table: string, calls: unknown[][]) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "limit", "insert", "upsert", "delete", "update", "order", "single", "maybeSingle"]) {
      b[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve()
        .then(() => {
          const a = answer(table, calls);
          return { data: a.data ?? null, error: a.error ?? null };
        })
        .then(resolve, reject);
    return b;
  };
  return {
    log,
    client: {
      auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
      from(table: string) {
        if (opts.service && table === "event_checkins") throw new Error("service_role has no grant on event_checkins");
        const calls: unknown[][] = [];
        log.push({ table, calls });
        return chain(table, calls);
      },
      rpc(fn: string, args: unknown) {
        const calls: unknown[][] = [["rpc", args]];
        log.push({ table: `rpc:${fn}`, calls });
        return chain(`rpc:${fn}`, calls);
      },
    },
  };
}

type World = { cookie: unknown; service: unknown; restricted: boolean; limited: boolean; limits: string[] };
function install(cookie: ReturnType<typeof fakeClient>, service: ReturnType<typeof fakeClient>, o: Partial<World> = {}): World {
  const w: World = { cookie: cookie.client, service: service.client, restricted: false, limited: false, limits: [], ...o };
  (globalThis as unknown as { __fg: World }).__fg = w;
  return w;
}
const nobody = () => ({});
const put = (body: string) => new Request("http://x/api/me/friends-going", { method: "PUT", headers: { "content-type": "application/json" }, body });
const ask = (ids: string | null) => new Request(`http://x/api/events/friends-going${ids === null ? "" : `?ids=${ids}`}`);

const prefs = (await import("../../app/api/me/friends-going/route.ts" as string)) as { GET: () => Promise<Res>; PUT: (r: Request) => Promise<Res> };
const going = (await import("../../app/api/events/friends-going/route.ts" as string)) as { GET: (r: Request) => Promise<Res> };

// ── /api/me/friends-going ─────────────────────────────────────────────────────

test("GET: signed out is 401 and reads nothing", async () => {
  const service = fakeClient(nobody, null, { service: true });
  install(fakeClient(nobody, null), service);
  const res = await prefs.GET();
  assert.equal(res.status, 401);
  assert.equal(service.log.length, 0);
});

test("GET: no row is off; only a saved true is on; read for the signed-in person with the service client", async () => {
  for (const [data, on] of [[null, false], [{ show_going: false }, false], [{ show_going: true }, true], [{ show_going: "yes" }, false]] as const) {
    const service = fakeClient(() => ({ data }), ME, { service: true });
    install(fakeClient(nobody), service);
    const res = await prefs.GET();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true, on });
    assert.equal(service.log[0].table, "friends_going_prefs");
    assert.deepEqual(service.log[0].calls.find((c) => c[0] === "eq"), ["eq", "user_id", ME]);
  }
});

test("GET: a failed read is a 500, not a guess", async () => {
  install(fakeClient(nobody), fakeClient(() => ({ error: { code: "XX", message: "down" } }), ME, { service: true }));
  const res = await prefs.GET();
  assert.equal(res.status, 500);
});

test("PUT: signed out 401; rate limited 429; restricted 403; none of them write", async () => {
  for (const [cookieUser, o, status] of [[null, {}, 401], [ME, { limited: true }, 429], [ME, { restricted: true }, 403]] as const) {
    const service = fakeClient(nobody, ME, { service: true });
    const w = install(fakeClient(nobody, cookieUser), service, o);
    const res = await prefs.PUT(put(JSON.stringify({ on: true })));
    assert.equal(res.status, status);
    assert.equal(service.log.length, 0, `no write on ${status}`);
    if (status !== 401) assert.deepEqual(w.limits, [`prefs:${ME}`]);
  }
});

test("PUT: `on` must be true or false", async () => {
  for (const body of ["not json", JSON.stringify({ on: "true" }), JSON.stringify({})]) {
    const service = fakeClient(nobody, ME, { service: true });
    install(fakeClient(nobody), service);
    const res = await prefs.PUT(put(body));
    assert.equal(res.status, 400);
    assert.equal(service.log.length, 0);
  }
});

test("PUT: saves the signed-in person's switch, one row each", async () => {
  for (const on of [true, false]) {
    const service = fakeClient(nobody, ME, { service: true });
    install(fakeClient(nobody), service);
    const res = await prefs.PUT(put(JSON.stringify({ on, user_id: "someone-else" })));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true, on });
    const [call] = service.log;
    assert.equal(call.table, "friends_going_prefs");
    const upsert = call.calls.find((c) => c[0] === "upsert")!;
    const row = upsert[1] as Record<string, unknown>;
    assert.equal(row.user_id, ME);
    assert.equal(row.show_going, on);
    assert.equal(typeof row.updated_at, "string");
    assert.deepEqual(upsert[2], { onConflict: "user_id" });
  }
});

// ── /api/events/friends-going ─────────────────────────────────────────────────

test("events: signed out is 401 whatever was asked, and asks the database nothing", async () => {
  for (const ids of [E1, "nope", null]) {
    const cookie = fakeClient(nobody, null);
    install(cookie, fakeClient(nobody, ME, { service: true }));
    const res = await going.GET(ask(ids));
    assert.equal(res.status, 401);
    assert.ok(!cookie.log.some((c) => c.table.startsWith("rpc:")));
  }
});

test("events: anything but up to 60 uuids is a 400", async () => {
  const many = Array.from({ length: 61 }, (_, i) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, "0")}`);
  for (const ids of [`${E1},nope`, `${E1},1 or 1=1`, many.join(",")]) {
    const cookie = fakeClient(nobody);
    install(cookie, fakeClient(nobody, ME, { service: true }));
    const res = await going.GET(ask(encodeURIComponent(ids)));
    assert.equal(res.status, 400);
    assert.equal(cookie.log.length, 0);
  }
});

test("events: rate limited per account is a 429 before the read", async () => {
  const cookie = fakeClient(nobody);
  const w = install(cookie, fakeClient(nobody, ME, { service: true }), { limited: true });
  const res = await going.GET(ask(E1));
  assert.equal(res.status, 429);
  assert.deepEqual(w.limits, [`friends-going-read:${ME}`]);
  assert.equal(cookie.log.length, 0);
});

test("events: no ids is an empty answer without a read", async () => {
  const cookie = fakeClient(nobody);
  install(cookie, fakeClient(nobody, ME, { service: true }));
  const res = await going.GET(ask(null));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, events: {} });
  assert.equal(cookie.log.length, 0);
});

test("events: the function runs on the viewer's own client; the answer is grouped, asked-for only, no account ids", async () => {
  const rows = [
    { event_id: E1, user_id: "u1", handle: "maya", display_name: "Maya Lee", avatar_url: "https://img.example/a.jpg", friends_total: 4 },
    { event_id: E1, user_id: "u2", handle: "sam", display_name: "Sam", avatar_url: "javascript:alert(1)", friends_total: 4 },
    { event_id: E3, user_id: "u3", handle: "ana", display_name: "Ana", avatar_url: null, friends_total: 1 },
  ];
  const cookie = fakeClient((table) => (table === "rpc:event_friends_going" ? { data: rows } : {}));
  const service = fakeClient(() => {
    throw new Error("the service client has no viewer");
  }, ME, { service: true });
  install(cookie, service);
  const res = await going.GET(ask(`${E1.toUpperCase()},${E2}`));
  assert.equal(res.status, 200);
  assert.equal(service.log.length, 0);
  const rpc = cookie.log.find((c) => c.table === "rpc:event_friends_going")!;
  assert.deepEqual(rpc.calls[0], ["rpc", { p_event_ids: [E1, E2] }]);
  assert.deepEqual(res.body, {
    ok: true,
    events: {
      [E1]: {
        total: 4,
        people: [
          { handle: "maya", name: "Maya Lee", avatar: "https://img.example/a.jpg" },
          { handle: "sam", name: "Sam", avatar: null },
        ],
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(res.body), /u1|u2|user_id/);
  assert.equal(res.headers["cache-control"], "no-store");
});

test("events: a failed read is a 500", async () => {
  install(fakeClient(() => ({ error: { code: "XX", message: "down" } })), fakeClient(nobody, ME, { service: true }));
  const res = await going.GET(ask(E1));
  assert.equal(res.status, 500);
});

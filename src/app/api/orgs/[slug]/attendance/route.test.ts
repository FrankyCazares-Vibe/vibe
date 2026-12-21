/**
 * GET /api/orgs/[slug]/attendance (Dec 16, 2026; design call c), run for
 * real on in-memory stand-ins: who gets an answer, that the counts come from
 * the VIEWER's client, and that the service client is never asked for a
 * check-in. What `club_term_attendance` itself decides is checked in SQL.
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/attendance/route.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__att";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.viewerClient; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.serviceClient; }`),
  "@/lib/rate-limit": stub(
    `export async function rateLimit(key) { ${W}.limits.push(key); return { allowed: !${W}.busy, retryAfterSec: 30 }; }\n` +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = uuid(1);
const OFFICER = uuid(2);
const MAYA = uuid(3);
const SAM = uuid(4);
const STRANGER = uuid(5);
const ORG = uuid(10);

type Row = Record<string, unknown>;
type DbErr = { code: string; message?: string };
type World = {
  user: string | null;
  busy: boolean;
  hidden: boolean;
  /** What the database function counts: user -> came. */
  came: Record<string, number>;
  rpcError: DbErr | null;
  rpc: unknown[];
  serviceReads: string[];
  limits: string[];
  viewerClient: unknown;
  serviceClient: unknown;
};

const ROLES: Record<string, string> = { [OWNER]: "owner", [OFFICER]: "admin", [MAYA]: "member", [SAM]: "member" };

/** The service client: `orgs` and `org_members` only. Any read of event_checkins, or any rpc, is refused loudly. */
function serviceClient(w: World) {
  return {
    from(table: string) {
      w.serviceReads.push(table);
      if (table === "event_checkins") throw new Error("service_role has no grant on event_checkins");
      const tests: ((r: Row) => boolean)[] = [];
      const rows = (): Row[] =>
        table === "orgs"
          ? [{ id: ORG, handle: "chess", hidden_at: w.hidden ? "2026-12-01T00:00:00Z" : null }]
          : table === "org_members"
            ? Object.entries(ROLES).map(([user_id, role]) => ({ org_id: ORG, user_id, role }))
            : [];
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
        maybeSingle: async () => ({ data: rows().find((r) => tests.every((t) => t(r))) ?? null, error: null }),
      };
      return b;
    },
    rpc() {
      throw new Error("the service client must not run the attendance function");
    },
  };
}

/** The viewer's client, with the database function's own rule standing in for it. */
function viewerClient(w: World) {
  return {
    auth: { getUser: async () => ({ data: { user: w.user ? { id: w.user } : null }, error: null }) },
    from(table: string) {
      throw new Error(`the route reads ${table} on the viewer's client`);
    },
    async rpc(name: string, args: Record<string, unknown>) {
      w.rpc.push([name, args]);
      if (w.rpcError) return { data: null, error: w.rpcError };
      const role = w.user ? ROLES[w.user] : undefined;
      const all = Object.keys(ROLES).map((id) => ({ user_id: id, came: w.came[id] ?? 0 }));
      const data = role === "owner" || role === "admin" ? all : role ? all.filter((r) => r.user_id === w.user) : [];
      return { data, error: null };
    },
  };
}

function world(s: Partial<Pick<World, "user" | "busy" | "hidden" | "came" | "rpcError">> = {}): World {
  const w: World = {
    user: s.user === undefined ? OWNER : s.user,
    busy: s.busy ?? false,
    hidden: s.hidden ?? false,
    came: s.came ?? { [OWNER]: 4, [OFFICER]: 2, [MAYA]: 3, [SAM]: 0 },
    rpcError: s.rpcError ?? null,
    rpc: [],
    serviceReads: [],
    limits: [],
    viewerClient: null,
    serviceClient: null,
  };
  w.viewerClient = viewerClient(w);
  w.serviceClient = serviceClient(w);
  (globalThis as unknown as { __att: World }).__att = w;
  return w;
}

const file = (path: string): string => path;
const route = (await import(file("./route.ts"))) as typeof import("./route");
const get = async (slug = "chess") => {
  const res = await route.GET(new Request("http://x/"), { params: Promise.resolve({ slug }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test("an officer gets every member's number, from the viewer's client, since the term's start", async () => {
  for (const user of [OWNER, OFFICER]) {
    const w = world({ user });
    const { status, body } = await get();
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.available, true);
    assert.match(String(body.since_label), /^(Aug|Jan) 1$/);
    assert.deepEqual(body.rows, [
      { user_id: OWNER, came: 4 },
      { user_id: OFFICER, came: 2 },
      { user_id: MAYA, came: 3 },
      { user_id: SAM, came: 0 },
    ]);
    assert.equal(body.mine, user === OWNER ? 4 : 2);
    assert.equal(w.rpc.length, 1);
    const [name, args] = w.rpc[0] as [string, Record<string, unknown>];
    assert.equal(name, "club_term_attendance");
    assert.equal(args.p_org_id, ORG);
    // Midnight Aug 1 or Jan 1 in Indianapolis: 04:00 or 05:00 UTC, never in the future.
    assert.match(String(args.p_since), /^\d{4}-(08|01)-01T0[45]:00:00\.000Z$/);
    assert.ok(Date.parse(String(args.p_since)) <= Date.now());
    assert.ok(!w.serviceReads.includes("event_checkins"));
    assert.deepEqual(w.limits, [`org-attendance:${user}`]);
  }
});

test("a member gets their own row only; at 0 the number is still 0", async () => {
  world({ user: MAYA });
  assert.deepEqual((await get()).body.rows, [{ user_id: MAYA, came: 3 }]);
  assert.equal((await get()).body.mine, 3);
  world({ user: SAM });
  const sam = await get();
  assert.deepEqual(sam.body.rows, [{ user_id: SAM, came: 0 }]);
  assert.equal(sam.body.mine, 0);
});

test("signed out 401, nothing read; a stranger 403, or 404 on a hidden club; no club 404", async () => {
  let w = world({ user: null });
  assert.equal((await get()).status, 401);
  assert.equal(w.rpc.length, 0);
  assert.equal(w.serviceReads.length, 0);
  w = world({ user: STRANGER });
  assert.deepEqual([(await get()).status, (await get()).body.code], [403, "members_only"]);
  assert.equal(w.rpc.length, 0);
  world({ user: STRANGER, hidden: true });
  assert.deepEqual([(await get()).status, (await get()).body.code], [404, "not_found"]);
  world({ user: MAYA });
  assert.equal((await get("nope")).status, 404);
});

test("rate limited: 429 before any read", async () => {
  const w = world({ busy: true });
  assert.equal((await get()).status, 429);
  assert.equal(w.serviceReads.length, 0);
  assert.equal(w.rpc.length, 0);
});

test("before the migration: no rows and available false; any other failure 500", async () => {
  for (const code of ["42883", "PGRST202"]) {
    world({ rpcError: { code } });
    const r = await get();
    assert.equal(r.status, 200);
    assert.deepEqual([r.body.available, r.body.rows, r.body.mine], [false, [], null]);
  }
  world({ rpcError: { code: "XX000" } });
  assert.deepEqual([(await get()).status, (await get()).body.code], [500, "load_failed"]);
});

test("the stand-in refuses a service-role read of event_checkins", () => {
  const w = world();
  const service = w.serviceClient as { from: (t: string) => unknown; rpc: () => unknown };
  assert.throws(() => service.from("event_checkins"), /no grant on event_checkins/);
  assert.throws(() => service.rpc(), /must not run/);
});

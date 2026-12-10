/**
 * POST and GET /api/orgs/[slug]/verify-request, run for real on stand-ins
 * ("Ask Vibe to verify", Dec 9, 2026):
 *
 *  - the owner or an officer asks: one `org_verify_asked` notice to every Vibe
 *    admin (`users.is_platform_admin`), never to the asker;
 *  - at most one ask a day per club, whoever asks: a notice in the last 24
 *    hours means nothing is sent and the answer says `already`;
 *  - a member who isn't staff is 403, a hidden club is 404 to a non-member,
 *    a verified club sends nothing;
 *  - GET gives the button its first state.
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/verify-request/route.test.ts'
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
const W = "globalThis.__vr";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub("export function tooManyRequests() { return new Response('{}', { status: 429 }); }"),
  "@/lib/limits/budgets": stub(`export async function limitFor(name, id) { ${W}.limits.push(name + ":" + id); return { allowed: true, retryAfterSec: 0 }; }`),
  "@/lib/moderation/access": stub("export async function requireNotRestricted() { return null; }"),
  "@/lib/notify/insert-notice": stub(`export async function insertNotice(n, opts) { if (!opts || !opts.service) throw new Error("pass the service client"); if (${W}.sendFails) return { ok: false, reason: "schema_behind", inserted: 0, skipped: 1 }; ${W}.notices.push(...[n].flat()); return { ok: true, inserted: [n].flat().length, skipped: 0 }; }`),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

type Call = [string, ...unknown[]];
type Query = { table: string; calls: Call[] };
type Answer = { data?: unknown; error?: { code?: string } | null };
const METHODS = ["select", "eq", "gte", "order", "limit"];
type World = { queries: Query[]; notices: Record<string, unknown>[]; limits: string[]; client: unknown; sendFails?: boolean };

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uuid(1);
const ADMIN_A = uuid(7);
const ADMIN_B = uuid(8);
const ORG = "dddddddd-0000-4000-8000-000000000001";

type Setup = { role?: string | null; verified?: boolean; hidden?: boolean; askedRecently?: boolean; admins?: string[] };

function install({ role = "admin", verified = false, hidden = false, askedRecently = false, admins = [ADMIN_A, ADMIN_B, ME] }: Setup = {}): World {
  const w: World = { queries: [], notices: [], limits: [], client: null };
  const answer = (q: Query): Answer => {
    if (q.table === "orgs") return { data: [{ id: ORG, verified, hidden_at: hidden ? "2026-12-01T00:00:00Z" : null }] };
    if (q.table === "org_members") return { data: role ? [{ role }] : [] };
    if (q.table === "notifications") return { data: askedRecently ? [{ created_at: "2026-12-09T10:00:00Z" }] : [] };
    if (q.table === "users") return { data: admins.map((id) => ({ id })) };
    throw new Error(`unexpected read of ${q.table}`);
  };
  const settle = (q: Query, single: boolean) => {
    const a = answer(q);
    return { data: single && Array.isArray(a.data) ? (a.data[0] ?? null) : (a.data ?? null), error: a.error ?? null };
  };
  const chain = (q: Query) => {
    const b: Record<string, unknown> = {
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(() => settle(q, false)).then(ok, bad),
      maybeSingle: () => Promise.resolve().then(() => settle(q, true)),
    };
    for (const name of METHODS) b[name] = (...args: unknown[]) => (q.calls.push([name, ...args]), b);
    return b;
  };
  w.client = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from(table: string) {
      const q: Query = { table, calls: [] };
      w.queries.push(q);
      return chain(q);
    },
  };
  (globalThis as unknown as { __vr: World }).__vr = w;
  return w;
}

const routeFile = (path: string): string => path;
const route = (await import(routeFile("./route.ts"))) as typeof import("./route");
const call = async (method: "GET" | "POST") => {
  const handler = method === "GET" ? route.GET : route.POST;
  const res: Response = await handler(new Request("https://vibe.test/", { method }), { params: Promise.resolve({ slug: "chess" }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test("an officer asks: every admin but the asker gets org_verify_asked for the club", async () => {
  const w = install();
  assert.deepEqual(await call("POST"), { status: 200, body: { ok: true, asked: true } });
  assert.deepEqual(w.notices, [
    { userId: ADMIN_A, type: "org_verify_asked", actorId: ME, orgId: ORG },
    { userId: ADMIN_B, type: "org_verify_asked", actorId: ME, orgId: ORG },
  ]);
  const admins = w.queries.find((q) => q.table === "users");
  assert.deepEqual(admins?.calls.find((c) => c[0] === "eq"), ["eq", "is_platform_admin", true]);
  assert.deepEqual(w.limits, [`orgOfficer:${ME}`]);
});

test("once a day per club: an ask in the last 24 hours sends nothing and says already", async () => {
  const w = install({ askedRecently: true });
  assert.deepEqual(await call("POST"), { status: 200, body: { ok: true, asked: true, already: true } });
  assert.deepEqual(w.notices, []);
  const read = w.queries.find((q) => q.table === "notifications");
  assert.ok(read);
  assert.deepEqual(read.calls.filter((c) => c[0] === "eq"), [["eq", "type", "org_verify_asked"], ["eq", "org_id", ORG]]);
  const since = Date.parse(String(read.calls.find((c) => c[0] === "gte")?.[2]));
  assert.ok(Math.abs(Date.now() - since - 24 * 3600 * 1000) < 60_000, "the window is one day");
});

test("the owner may ask; a plain member is 403; a hidden club is 404 to a non-member; verified sends nothing", async () => {
  const owner = install({ role: "owner" });
  assert.equal((await call("POST")).status, 200);
  assert.equal(owner.notices.length, 2);

  const member = install({ role: "member" });
  const refused = await call("POST");
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error, "Only the owner and officers can ask.");
  assert.deepEqual(member.notices, []);

  const hidden = install({ role: null, hidden: true });
  assert.equal((await call("POST")).status, 404);
  assert.deepEqual(hidden.notices, []);

  const done = install({ verified: true });
  assert.deepEqual(await call("POST"), { status: 200, body: { ok: true, verified: true } });
  assert.deepEqual(done.notices, []);
});

test("nothing landed (the migration not in yet): 500, so the officer can ask again", async () => {
  const w = install();
  w.sendFails = true;
  const res = await call("POST");
  assert.deepEqual([res.status, res.body.error], [500, "Couldn't send. Try again."]);
});

test("GET: the button's first state, staff only, and it never sends", async () => {
  install();
  assert.deepEqual(await call("GET"), { status: 200, body: { ok: true, verified: false, asked: false } });
  const asked = install({ askedRecently: true });
  assert.deepEqual(await call("GET"), { status: 200, body: { ok: true, verified: false, asked: true } });
  assert.deepEqual(asked.notices, []);
  install({ verified: true });
  assert.equal((await call("GET")).body.verified, true);
  install({ role: "member" });
  assert.equal((await call("GET")).status, 403);
});

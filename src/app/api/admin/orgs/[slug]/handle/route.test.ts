/**
 * POST /api/admin/orgs/[slug]/handle, run for real on stand-ins (Dec 9, 2026):
 * an admin gives a club a new handle, under the Start a club rules, and the
 * rename is logged in the admin trail with the old and new handle.
 *
 * Run with:
 *   node --test 'src/app/api/admin/orgs/[[]slug]/handle/route.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__hr";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    `export async function rateLimit(key) { ${W}.limits.push(key); return { allowed: true, retryAfterSec: 0 }; }\n` +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/auth/require-platform-admin": stub(
    "export const ADMIN_WRITE_LIMIT = { limit: 60, windowSec: 600 };\n" +
      "export function adminWriteKey(id) { return 'admin-write:' + id; }\n" +
      "export function adminFail(status, code, error) { return Response.json({ ok: false, error, code }, { status }); }\n" +
      `export async function requirePlatformAdmin() { return ${W}.admin ? { ok: true, userId: "admin-1" } : { ok: false, response: Response.json({ ok: false }, { status: 404 }) }; }\n` +
      `export async function logModerationAction(_s, entry) { ${W}.logs.push(entry); return true; }`,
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

type Call = [string, ...unknown[]];
type Query = { table: string; calls: Call[] };
const METHODS = ["select", "eq", "is", "gt", "limit", "update"];
type World = { queries: Query[]; logs: Record<string, unknown>[]; limits: string[]; admin: boolean; client: unknown };
const ORG = "dddddddd-0000-4000-8000-000000000001";

type Setup = { admin?: boolean; exists?: boolean; takenBy?: "club" | "link" | null; updateError?: string };

function install({ admin = true, exists = true, takenBy = null, updateError }: Setup = {}): World {
  const w: World = { queries: [], logs: [], limits: [], admin, client: null };
  const answer = (q: Query) => {
    const updating = q.calls.some((c) => c[0] === "update");
    if (q.table === "orgs" && updating) {
      if (updateError) return { data: null, error: { code: updateError } };
      return { data: [{ id: ORG, handle: (q.calls.find((c) => c[0] === "update")?.[1] as { handle: string }).handle }] };
    }
    if (q.table === "orgs") {
      const asked = q.calls.find((c) => c[0] === "eq" && c[1] === "handle")?.[2];
      if (asked === "chess") return { data: exists ? [{ id: ORG, handle: "chess" }] : [] };
      return { data: takenBy === "club" ? [{ id: "other" }] : [] };
    }
    if (q.table === "club_links") return { data: takenBy === "link" ? [{ id: "link" }] : [] };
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
    from(table: string) {
      const q: Query = { table, calls: [] };
      w.queries.push(q);
      return chain(q);
    },
  };
  (globalThis as unknown as { __hr: World }).__hr = w;
  return w;
}

const routeFile = (path: string): string => path;
const route = (await import(routeFile("./route.ts"))) as typeof import("./route");
const rename = async (body: unknown) => {
  const res = await route.POST(
    new Request("https://vibe.test/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ slug: "chess" }) },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const renames = (w: World) => w.queries.filter((q) => q.table === "orgs" && q.calls.some((c) => c[0] === "update"));

test("an admin renames: the write is by id and old handle, and the trail has both handles", async () => {
  const w = install();
  const res = await rename({ handle: "  @Chess_Club " });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.org, { id: ORG, handle: "chess_club" });
  const [write] = renames(w);
  assert.deepEqual(write.calls.find((c) => c[0] === "update"), ["update", { handle: "chess_club" }]);
  assert.deepEqual(write.calls.filter((c) => c[0] === "eq"), [["eq", "id", ORG], ["eq", "handle", "chess"]]);
  assert.deepEqual(w.logs, [{ actorId: "admin-1", action: "org_handle_change", targetType: "org", targetId: ORG, meta: { from: "chess", to: "chess_club" } }]);
  assert.deepEqual(w.limits, ["admin-write:admin-1"]);
});

test("not an admin: the gate's answer, nothing read", async () => {
  const w = install({ admin: false });
  assert.equal((await rename({ handle: "chessclub" })).status, 404);
  assert.equal(w.queries.length, 0);
});

test("the Start a club rules: shape, same handle, another club's, a live setup link's, a race", async () => {
  for (const handle of ["ab", "-chess", "chess club", "x".repeat(32), 42]) {
    const w = install();
    assert.equal((await rename({ handle })).status, 400, String(handle));
    assert.equal(renames(w).length, 0);
  }
  assert.equal((await rename({ handle: "chess" })).body.code, "same_handle");
  for (const takenBy of ["club", "link"] as const) {
    const w = install({ takenBy });
    const res = await rename({ handle: "chessclub" });
    assert.deepEqual([res.status, res.body.code], [409, "handle_taken"], takenBy);
    assert.equal(renames(w).length, 0);
    assert.deepEqual(w.logs, []);
  }
  const raced = install({ updateError: "23505" });
  assert.deepEqual((await rename({ handle: "chessclub" })).body.code, "handle_taken");
  assert.deepEqual(raced.logs, []);
  install({ exists: false });
  assert.equal((await rename({ handle: "chessclub" })).status, 404);
});

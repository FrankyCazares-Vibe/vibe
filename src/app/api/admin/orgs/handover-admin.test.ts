/**
 * The admin desk and the club hand-over (Dec 14, 2026), both routes run for
 * real on an in-memory stand-in:
 *  - POST /api/admin/orgs/[slug]/hide ends the club's offer (its notice goes
 *    with it, in the database, so nothing here drops one); unhiding touches
 *    neither, and a failed hide keeps the offer;
 *  - GET /api/admin/orgs says when a club last changed owners, and still
 *    lists every club before that column is in place.
 *
 * Run with:
 *   node --test src/app/api/admin/orgs/handover-admin.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("handover-admin.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__ha";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true }; }\nexport function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/auth/require-platform-admin": stub(
    "export const ADMIN_READ_LIMIT = {};\n" +
      "export const requirePlatformAdmin = async () => ({ ok: true, userId: 'admin' });\n" +
      "export const logModerationAction = async () => true;\n" +
      "export const adminFail = (status, code, error) => Response.json({ ok: false, code, error }, { status });",
  ),
  "@/lib/orgs/handover-notices": stub(
    `export async function dropHandoverOffer(service, n) { ${W}.dropped.push(n); }\nexport async function sendHandoverNotice() {}`,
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

type Row = Record<string, unknown>;
type World = { client: unknown; dropped: Row[]; tables: Record<string, Row[]> };

/** `fail(table, op, columns)`: the error code that call answers, if any. */
function world(opts: { hidden?: boolean; changedAt?: string | null; fail?: (table: string, op: string, cols: string) => string | undefined } = {}): World {
  const tables: Record<string, Row[]> = {
    orgs: [
      { id: "o1", handle: "chess", name: "Chess", verified: true, hidden_at: opts.hidden ? "2026-12-01T00:00:00Z" : null, owner_changed_at: opts.changedAt ?? null },
      { id: "o2", handle: "film", name: "Film", verified: true, hidden_at: null, owner_changed_at: null },
    ],
    org_handovers: [{ id: "h1", org_id: "o1" }, { id: "h2", org_id: "o2" }],
    org_invites: [],
  };
  const from = (table: string) => {
    const tests: ((r: Row) => boolean)[] = [];
    let op = "select";
    let cols = "";
    let patch: Row = {};
    const run = () => {
      const code = opts.fail?.(table, op, cols);
      if (code) return { data: null, error: { code } };
      const hit = tables[table].filter((r) => tests.every((t) => t(r)));
      if (op === "update") hit.forEach((r) => Object.assign(r, patch));
      if (op === "delete") tables[table] = tables[table].filter((r) => !hit.includes(r));
      return { data: hit.map((r) => ({ ...r })), error: null };
    };
    const one = async () => {
      const r = run();
      return { data: r.data?.[0] ?? null, error: r.error };
    };
    const b: Record<string, unknown> = {
      select: (c?: string) => ((cols = c ?? ""), b),
      update: (p: Row) => ((op = "update"), (patch = p), b),
      delete: () => ((op = "delete"), b),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
      not: (c: string) => (tests.push((r) => r[c] !== null), b),
      order: () => b,
      limit: () => b,
      single: one,
      maybeSingle: one,
      then: (ok: (v: unknown) => unknown) => Promise.resolve().then(run).then(ok),
    };
    return b;
  };
  const w: World = { client: { from }, dropped: [], tables };
  (globalThis as unknown as { __ha: World }).__ha = w;
  return w;
}

/** Specifiers in variables, so the type checker leaves the `.ts` paths alone. */
const file = (path: string): string => path;
const list = (await import(file("./route.ts"))) as typeof import("./route");
const hideRoute = (await import(file("./[slug]/hide/route.ts"))) as typeof import("./[slug]/hide/route");
const hide = (hidden: boolean) =>
  hideRoute.POST(new Request("http://x/", { method: "POST", body: JSON.stringify({ hidden }) }), { params: Promise.resolve({ slug: "chess" }) });
const offers = (w: World) => w.tables.org_handovers.map((r) => r.id);

test("hiding a club ends its offer (the database takes its notice); another club's stays", async () => {
  for (const hidden of [false, true]) {
    const w = world({ hidden }); // hidden already: a second tap sweeps again
    assert.equal((await hide(true)).status, 200);
    assert.deepEqual(offers(w), ["h2"]);
    assert.deepEqual(w.dropped, []);
  }
});

test("unhiding ends nothing, a hide that failed ends nothing, and no offers table is no problem", async () => {
  const un = world({ hidden: true });
  assert.equal((await hide(false)).status, 200);
  assert.deepEqual([offers(un), un.dropped], [["h1", "h2"], []]);
  const broken = world({ fail: (table, op) => (table === "orgs" && op === "update" ? "XX000" : undefined) });
  assert.equal((await hide(true)).status, 500);
  assert.deepEqual([offers(broken), broken.dropped], [["h1", "h2"], []]);
  world({ fail: (table) => (table === "org_handovers" ? "PGRST205" : undefined) });
  assert.equal((await hide(true)).status, 200);
});

test("the clubs list says when a club last changed owners, and loads without the column", async () => {
  const read = async () => ((await (await list.GET()).json()) as { orgs: Row[] }).orgs.map((o) => [o.handle, o.owner_changed_at]);
  world({ changedAt: "2026-12-14T12:00:00Z" });
  assert.deepEqual(await read(), [["chess", "2026-12-14T12:00:00Z"], ["film", null]]);
  world({ fail: (_table, _op, cols) => (cols.includes("owner_changed_at") ? "42703" : undefined) });
  assert.deepEqual(await read(), [["chess", null], ["film", null]]);
});

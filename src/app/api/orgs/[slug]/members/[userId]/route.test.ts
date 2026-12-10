/**
 * PATCH /api/orgs/[slug]/members/[userId], run for real on stand-ins (Dec 9,
 * 2026): D8 and the role notice.
 *
 *  - member → officer: the member's school email is read first; unconfirmed
 *    (join first only) is 409 `school_email_unconfirmed` with no link and
 *    nothing written; confirmed is one `org_role_given` notice to them;
 *  - officer → member reads nothing about the email and sends nothing;
 *  - titles send no notice (the role notice's words say "officer", which a
 *    title is not); first, changed, removed and your own title alike.
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/members/[[]userId]/route.test.ts'
 *
 * The resolve hook (club-model-routes.test.ts's pattern): server-only helpers
 * answer from `globalThis.__mr`; join-state, join-copy, hidden-gate, pgrest
 * and club-flair are the real files.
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
const W = "globalThis.__mr";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub("export function tooManyRequests() { return new Response('{}', { status: 429 }); }"),
  "@/lib/limits/budgets": stub("export async function limitFor() { return { allowed: true, retryAfterSec: 0 }; }"),
  "@/lib/moderation/access": stub(
    "export async function requireNotRestricted() { return null; }\n" +
      "export function contentBlockedResponse() { return new Response('{}', { status: 422 }); }",
  ),
  "@/lib/moderation/text-filter": stub("export function checkChangedText() { return { ok: true }; }"),
  "@/lib/orgs/membership": stub("export async function recordOrgRemoval() { return { ok: true }; }\nexport async function forgetOrgRemoval() {}"),
  "@/lib/club-log/record": stub(`export async function recordClubLog(_s, e) { ${W}.logged.push(e.kind); return true; }`),
  "@/lib/notify/insert-notice": stub(`export async function insertNotice(n, opts) { if (!opts || !opts.service) throw new Error("pass the service client"); ${W}.notices.push(...[n].flat()); return { ok: true, inserted: 1, skipped: 0 }; }`),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

// ── A fake PostgREST client: every chain recorded, answered whole ────────────

type Call = [string, ...unknown[]];
type Query = { table: string; calls: Call[] };
type Answer = { data?: unknown; error?: { code?: string; message?: string } | null };
const METHODS = ["select", "eq", "in", "update", "insert"];
type World = { queries: Query[]; notices: Record<string, unknown>[]; logged: string[]; client: unknown };

function install(answer: (q: Query) => Answer): World {
  const w: World = { queries: [], notices: [], logged: [], client: null };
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
  (globalThis as unknown as { __mr: World }).__mr = w;
  return w;
}

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = uuid(1);
const PEER = uuid(3);
const ORG = "dddddddd-0000-4000-8000-000000000001";

/** The owner (me) acting on PEER, who holds `targetRole` and `title`. */
function world(targetRole: string, opts: { title?: string | null; newTitle?: string; email?: Answer } = {}) {
  return install((q) => {
    if (q.table === "orgs") return { data: [{ id: ORG, owner_id: ME, hidden_at: null }] };
    if (q.table === "users") return opts.email ?? { data: [{ school_verified: true }] };
    if (q.table === "org_members" && q.calls.some((c) => c[0] === "update")) {
      return { data: [{ user_id: PEER, title: opts.newTitle ?? null }] };
    }
    if (q.table === "org_members") {
      const who = q.calls.find((c) => c[0] === "eq" && c[1] === "user_id")?.[2];
      return { data: [{ role: who === ME ? "owner" : targetRole, title: who === ME ? null : (opts.title ?? null) }] };
    }
    throw new Error(`unexpected read of ${q.table}`);
  });
}

const routeFile = (path: string): string => path;
const route = (await import(routeFile("./route.ts"))) as typeof import("./route");
const patch = async (target: string, body: unknown) => {
  const res = await route.PATCH(
    new Request("https://vibe.test/", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ slug: "chess", userId: target }) },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const updates = (w: World) => w.queries.filter((q) => q.table === "org_members" && q.calls.some((c) => c[0] === "update"));
const emailReads = (w: World) => w.queries.filter((q) => q.table === "users");

test("member → officer, school email confirmed: one org_role_given notice to them, and the log line", async () => {
  const w = world("member");
  assert.deepEqual(await patch(PEER, { role: "admin" }), { status: 200, body: { ok: true } });
  assert.equal(emailReads(w).length, 1);
  assert.deepEqual(emailReads(w)[0].calls.find((c) => c[0] === "eq"), ["eq", "id", PEER], "their email, not the owner's");
  assert.deepEqual(w.notices, [{ userId: PEER, type: "org_role_given", actorId: ME, orgId: ORG }]);
  assert.deepEqual(w.logged, ["officer_made"]);
});

test("member → officer, join first only: 409 school_email_unconfirmed, no link, nothing written or sent", async () => {
  for (const email of [{ data: [{ school_verified: false }] }, { data: [] }]) {
    const w = world("member", { email });
    const res = await patch(PEER, { role: "admin" });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "school_email_unconfirmed");
    assert.equal(res.body.error, "They need to confirm their school email before they can be an officer.");
    assert.equal(res.body.href, undefined);
    assert.equal(updates(w).length, 0);
    assert.deepEqual(w.notices, []);
  }
});

test("member → officer, the email read fails: 500, nothing written", async () => {
  const w = world("member", { email: { error: { code: "XX000", message: "down" } } });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await patch(PEER, { role: "admin" })).status, 500);
  } finally {
    console.error = quiet;
  }
  assert.equal(updates(w).length, 0);
});

test("officer → member: no email read, no notice", async () => {
  const w = world("admin");
  assert.equal((await patch(PEER, { role: "member" })).status, 200);
  assert.equal(emailReads(w).length, 0);
  assert.deepEqual(w.notices, []);
});

test("titles send no notice: org_role_given says 'made you an officer', which a title is not", async () => {
  const first = world("member", { title: null, newTitle: "Treasurer" });
  assert.equal((await patch(PEER, { title: "Treasurer" })).status, 200);
  assert.deepEqual(first.notices, [], "a member given a title is not told they are an officer");

  const changed = world("member", { title: "Treasurer", newTitle: "President" });
  assert.equal((await patch(PEER, { title: "President" })).status, 200);
  assert.deepEqual(changed.notices, []);

  const removed = world("member", { title: "Treasurer" });
  assert.equal((await patch(PEER, { title: null })).status, 200);
  assert.deepEqual(removed.notices, []);

  const own = world("member", { newTitle: "President" });
  assert.equal((await patch(ME, { title: "President" })).status, 200);
  assert.deepEqual(own.notices, [], "nobody is told about their own tap");
  assert.equal(emailReads(own).length, 0, "titles never read the email");
});

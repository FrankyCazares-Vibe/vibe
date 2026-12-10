/**
 * PATCH /api/orgs/[slug]/members/[userId], run for real on stand-ins (Dec 9,
 * 2026): D8 and the role notice.
 *
 *  - member → officer: the member's school email is read first; unconfirmed
 *    (join first only) is 403 `school_email_required` naming their @handle,
 *    with no link and nothing written; the database's own refusal
 *    ([vibe:officer_needs_school_email]) gets the same answer; confirmed is
 *    one `org_role_given` notice to them;
 *  - officer → member reads nothing about the email and sends nothing;
 *  - the FIRST title given to someone (their row never stamped) sends the
 *    same `org_role_given` ("<club> gave you a new role", Dec 10, 2026); a
 *    changed, removed or re-given title, and your own, send nothing;
 *  - made an officer and given a title in the same sitting is ONE role
 *    notice (R28): neither path sends a second within 10 minutes.
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/members/[[]userId]/route.test.ts'
 *
 * The resolve hook (club-model-routes.test.ts's pattern): server-only helpers
 * answer from `globalThis.__mr`; join-state, officer-school-email,
 * hidden-gate, pgrest and club-flair are the real files.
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
const METHODS = ["select", "eq", "in", "update", "insert", "gte", "limit"];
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
const STAMP = "2026-12-01T18:00:00.000Z";

/** The owner (me) acting on PEER, who holds `targetRole` and `title`. */
function world(
  targetRole: string,
  opts: {
    title?: string | null;
    stampedAt?: string | null;
    newTitle?: string;
    email?: Answer;
    recentRole?: Answer;
    updateError?: Answer["error"];
  } = {},
) {
  return install((q) => {
    // R28: "gave you a new role" from this club in the last 10 minutes.
    if (q.table === "notifications") return opts.recentRole ?? { data: [] };
    if (q.table === "orgs") return { data: [{ id: ORG, owner_id: ME, hidden_at: null }] };
    if (q.table === "users") return opts.email ?? { data: [{ school_verified: true, handle: "peer_one" }] };
    if (q.table === "org_members" && q.calls.some((c) => c[0] === "update")) {
      if (opts.updateError) return { error: opts.updateError };
      return { data: [{ user_id: PEER, title: opts.newTitle ?? null }] };
    }
    if (q.table === "org_members") {
      const who = q.calls.find((c) => c[0] === "eq" && c[1] === "user_id")?.[2];
      const title = who === ME ? null : (opts.title ?? null);
      // A titled row is always stamped (org_members_title_stamped).
      const stamped = opts.stampedAt !== undefined ? opts.stampedAt : title ? STAMP : null;
      return { data: [{ role: who === ME ? "owner" : targetRole, title, title_set_at: who === ME ? null : stamped }] };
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

test("member → officer, join first only: 403 school_email_required by @handle, no link, nothing written or sent", async () => {
  const cases: Array<[Answer, string]> = [
    [{ data: [{ school_verified: false, handle: "peer_one" }] }, "@peer_one needs to confirm their school email before they can be an officer."],
    [{ data: [{ school_verified: null, handle: null }] }, "They need to confirm their school email before they can be an officer."],
    [{ data: [] }, "They need to confirm their school email before they can be an officer."],
  ];
  for (const [email, words] of cases) {
    const w = world("member", { email });
    const res = await patch(PEER, { role: "admin" });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "school_email_required");
    assert.equal(res.body.error, words);
    assert.equal(res.body.href, undefined);
    assert.equal(updates(w).length, 0);
    assert.deepEqual(w.notices, []);
    assert.deepEqual(w.logged, []);
  }
});

test("member → officer, the database refuses (its trigger): the same 403, no notice, no log line", async () => {
  const w = world("member", {
    updateError: { code: "P0001", message: "[vibe:officer_needs_school_email] confirm a school email to run a club" },
  });
  const res = await patch(PEER, { role: "admin" });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "school_email_required");
  assert.equal(res.body.error, "@peer_one needs to confirm their school email before they can be an officer.");
  assert.deepEqual(w.notices, []);
  assert.deepEqual(w.logged, []);
});

test("member → officer, any other database error is still a 500", async () => {
  world("member", { updateError: { code: "XX000", message: "down" } });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await patch(PEER, { role: "admin" })).status, 500);
  } finally {
    console.error = quiet;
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

test("the first title given to someone sends org_role_given; later titles and your own send nothing", async () => {
  const first = world("member", { title: null, newTitle: "Treasurer" });
  assert.equal((await patch(PEER, { title: "Treasurer" })).status, 200);
  assert.deepEqual(first.notices, [{ userId: PEER, type: "org_role_given", actorId: ME, orgId: ORG }]);
  const selects = first.queries.flatMap((q) => q.calls.filter((c) => c[0] === "select").map((c) => String(c[1])));
  assert.ok(selects.some((cols) => /\btitle_set_at\b/.test(cols)), "the stamp is read");

  const officer = world("admin", { title: null, newTitle: "President" });
  assert.equal((await patch(PEER, { title: "President" })).status, 200);
  assert.equal(officer.notices.length, 1, "an officer's first title is a first title too");

  const changed = world("member", { title: "Treasurer", newTitle: "President" });
  assert.equal((await patch(PEER, { title: "President" })).status, 200);
  assert.deepEqual(changed.notices, []);

  const removed = world("member", { title: "Treasurer" });
  assert.equal((await patch(PEER, { title: null })).status, 200);
  assert.deepEqual(removed.notices, []);

  const regiven = world("member", { title: null, stampedAt: STAMP, newTitle: "Treasurer" });
  assert.equal((await patch(PEER, { title: "Treasurer" })).status, 200);
  assert.deepEqual(regiven.notices, [], "a title taken off and given again is not a first");

  const cleared = world("member", { title: null });
  assert.equal((await patch(PEER, { title: null })).status, 200);
  assert.deepEqual(cleared.notices, [], "clearing nothing is no title");

  const own = world("member", { newTitle: "President" });
  assert.equal((await patch(ME, { title: "President" })).status, 200);
  assert.deepEqual(own.notices, [], "nobody is told about their own tap");
  assert.equal(emailReads(own).length, 0, "titles never read the email");
});

// ── R28: one role notice for officer + title in the same sitting ─────────────

const roleChecks = (w: World) => w.queries.filter((q) => q.table === "notifications");

test("R28: a role notice from this club in the last 10 minutes covers the next, on either path", async () => {
  const recent = { data: [{ id: "n1" }] };
  const titled = world("admin", { title: null, newTitle: "Treasurer", recentRole: recent });
  assert.equal((await patch(PEER, { title: "Treasurer" })).status, 200);
  assert.deepEqual(titled.notices, [], "made officer a moment ago: the title sends no second row");
  const check = roleChecks(titled)[0];
  assert.ok(check, "the check is made");
  for (const c of [["eq", "user_id", PEER], ["eq", "org_id", ORG], ["eq", "type", "org_role_given"]]) {
    assert.ok(check.calls.some((x) => JSON.stringify(x) === JSON.stringify(c)), JSON.stringify(c));
  }
  const since = Date.parse(String(check.calls.find((c) => c[0] === "gte" && c[1] === "created_at")?.[2]));
  assert.ok(Math.abs(Date.now() - 10 * 60 * 1000 - since) < 5000, "a 10-minute window");

  const officer = world("member", { recentRole: recent });
  assert.equal((await patch(PEER, { role: "admin" })).status, 200);
  assert.deepEqual(officer.notices, [], "titled a moment ago: making them officer sends no second row");
  assert.deepEqual(officer.logged, ["officer_made"], "the Club log still gets its line");
});

test("R28: nothing recent, or the check can't be read: the notice goes", async () => {
  const fresh = world("member", { title: null, newTitle: "Treasurer" });
  assert.equal((await patch(PEER, { title: "Treasurer" })).status, 200);
  assert.equal(fresh.notices.length, 1);

  const quiet = console.error;
  console.error = () => {};
  try {
    const broken = world("member", { recentRole: { error: { code: "XX000" } } });
    assert.equal((await patch(PEER, { role: "admin" })).status, 200);
    assert.equal(broken.notices.length, 1, "a second row is better than none");
  } finally {
    console.error = quiet;
  }
});

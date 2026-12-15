/**
 * POST /api/me/reports on an event and its updates (Dec 14, 2026), run for
 * real on stand-ins: the first report keeps the updates the reporter can
 * read; the same person reporting it again while that one is open adds the
 * ones sent since and tells the admins again, and stays one row.
 *
 * Run with:
 *   node --test src/app/api/me/reports/event-updates.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("event-updates.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__rp";
const none = (...names: string[]) => stub(names.map((n) => `export function ${n}() { throw new Error("${n} must not be called"); }`).join("\n"));
const STUBS: Record<string, string> = {
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.cookie; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.service; }`),
  "@/lib/rate-limit": stub("export async function rateLimit() { return { allowed: true }; }\nexport function tooManyRequests() {}"),
  "@/lib/moderation/access": stub("export async function requireNotRestricted() { return null; }\nexport function getActiveRestriction() {}"),
  "@/lib/moderation/alerts": stub(`export async function alertAdminsOfReport(a) { ${W}.alerts.push(a); }`),
  "@/lib/events/event-updates-server": stub(
    `export async function updatesForReport(_s, event, who) { ${W}.asked.push([event, who]); return ${W}.updates; }`,
  ),
  "@/lib/chat/cards/snapshot": none("snapshotCard"),
  "@/lib/orgs/hidden-org-access": none("orgContentAccessAsService", "postAccessForCaller"),
  "@/lib/safety/pair-block": none("loadPairBlock"),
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
const routeSpecifier = "./route.ts";
const { POST } = (await import(routeSpecifier)) as { POST: (req: Request) => Promise<Response> };

const EVENT = "eeeeeeee-0000-4000-8000-000000000001";
const ME = "11111111-0000-4000-8000-000000000001";
const CREATOR = "22222222-0000-4000-8000-000000000002";
const update = (id: string, day: number) => ({ id, body: `Words ${id}`, created_at: `2026-12-${day}T10:00:00Z`, sent_by: CREATOR });

type Report = { id: string; status: string; target_snapshot: Record<string, unknown> } & Record<string, unknown>;

function setup(t: TestContext) {
  t.mock.method(console, "error", () => {});
  const reports: Report[] = [];
  const world = {
    reports,
    alerts: [] as Record<string, unknown>[],
    asked: [] as unknown[],
    updates: [] as ReturnType<typeof update>[] | null,
    cookie: {
      auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
      from: (table: string) => {
        const data = table === "events" ? { id: EVENT, title: "Formal", creator_id: CREATOR } : null;
        const q: Record<string, unknown> = { maybeSingle: async () => ({ data, error: null }) };
        q.select = q.eq = () => q;
        return q;
      },
    },
    service: {
      from(table: string) {
        assert.equal(table, "reports");
        const eqs: [string, unknown][] = [];
        let patch: Record<string, unknown> | null = null;
        const hits = () => reports.filter((r) => eqs.every(([c, v]) => r[c] === v));
        const q: Record<string, unknown> = {
          select: () => q,
          limit: () => q,
          eq: (c: string, v: unknown) => (eqs.push([c, v]), q),
          update: (p: Record<string, unknown>) => ((patch = p), q),
          insert: (r: Record<string, unknown>) => {
            const made = { ...r, id: `r${reports.length + 1}`, status: "open" } as Report;
            reports.push(made);
            return { select: () => ({ single: async () => ({ data: { id: made.id }, error: null }) }) };
          },
          then: (ok: (v: unknown) => unknown) => {
            if (patch) for (const r of hits()) Object.assign(r, patch);
            return Promise.resolve({ data: hits(), count: hits().length, error: null }).then(ok);
          },
        };
        return q;
      },
    },
  };
  (globalThis as Record<string, unknown>).__rp = world;
  return world;
}
const file = async () => {
  const res = await POST(
    new Request("http://vibe.test/", {
      method: "POST",
      body: JSON.stringify({ target_type: "event", target_id: EVENT, reason_code: "harassment", reason: "" }),
    }),
  );
  return { status: res.status, body: await res.json() };
};
const OK = { status: 200, body: { ok: true } };

test("an update sent after the first report reaches the open one, and the admins hear again", async (t) => {
  const w = setup(t);
  assert.deepEqual(await file(), OK);
  assert.deepEqual([w.reports.length, w.reports[0].target_snapshot.updates, w.alerts.length], [1, [], 1]);

  w.updates = [update("u1", 15)];
  assert.deepEqual(await file(), OK, "the same thanks: the reporter never learns there are two");
  assert.equal(w.reports.length, 1, "still one row");
  assert.deepEqual(w.reports[0].target_snapshot, { id: EVENT, title: "Formal", creator_id: CREATOR, updates: [update("u1", 15)] });
  assert.equal(w.alerts.length, 2);
  assert.deepEqual([w.alerts[1].reportId, w.alerts[1].targetId, w.alerts[1].openCount], ["r1", EVENT, 1]);
  assert.deepEqual(w.asked, [[EVENT, ME], [EVENT, ME]], "only what this reporter can read");
});

test("nothing new, or a failed read: the first report stands as it was and nobody is emailed", async (t) => {
  const w = setup(t);
  w.updates = [update("u1", 15)];
  await file();
  const before = structuredClone(w.reports);
  for (const updates of [[update("u1", 15)], [], null]) {
    w.updates = updates;
    assert.deepEqual(await file(), OK);
  }
  assert.deepEqual(w.reports, before);
  assert.equal(w.alerts.length, 1);
});

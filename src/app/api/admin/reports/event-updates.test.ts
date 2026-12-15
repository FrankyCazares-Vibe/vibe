/**
 * GET /api/admin/reports and a reported event's updates (Dec 14, 2026), run
 * for real on stand-ins: the group carries every update its reports kept,
 * each once, with the sender's handle (never the id) and whether it's still
 * up; a failed look says "unknown"; any other report has no `updates` at all.
 *
 * Run with:
 *   node --test src/app/api/admin/reports/event-updates.test.ts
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
const STUBS: Record<string, string> = {
  "@/lib/auth/require-platform-admin": stub(
    "export const ADMIN_READ_LIMIT = {};\nexport function adminFail(status) { return new Response('{}', { status }); }\n" +
      "export async function requirePlatformAdmin() { return { ok: true, userId: 'admin' }; }",
  ),
  "@/lib/moderation/access": stub("export async function getActiveRestriction() { return { ok: true, restriction: null }; }"),
  "@/lib/orgs/following": stub(
    "export const decodeFollowCursor = () => ({ ok: true, cursor: null });\nexport const encodeFollowCursor = () => '';\nexport const followKeysetOrFilter = () => '';",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true }; }\nexport function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/supabase/service": stub("export function createSupabaseServiceClient() { return globalThis.__ar; }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});
const routeSpecifier = "./route.ts";
const { GET } = (await import(routeSpecifier)) as { GET: (req: Request) => Promise<Response> };

const EVENT = "eeeeeeee-0000-4000-8000-000000000001";
const POST_ID = "eeeeeeee-0000-4000-8000-000000000002";
const CREATOR = "11111111-0000-4000-8000-000000000001";
const SENDER = "22222222-0000-4000-8000-000000000002";
const kept = (id: string, day: number) => ({ id, body: `Words ${id}`, created_at: `2026-12-${day}T10:00:00Z`, sent_by: SENDER });
const report = (id: string, day: number, type: string, target: string, snapshot: unknown) => ({
  id, reporter_id: null, target_type: type, target_id: target, reason_code: "harassment", reason: "",
  created_at: `2026-12-${day}T12:00:00Z`, status: "open", target_owner_id: CREATOR, target_snapshot: snapshot,
});
const REPORTS = [
  report("r3", 14, "event", EVENT, { title: "Formal", updates: [] }),
  report("r2", 13, "event", EVENT, { title: "Formal", updates: [kept("u2", 12), kept("u1", 11)] }),
  report("r1", 12, "post", POST_ID, { content: "Hi" }),
];

function setup(t: TestContext, updates: { data: unknown; error: unknown }) {
  t.mock.method(console, "error", () => {});
  const tables: Record<string, unknown> = {
    events: [{ id: EVENT, creator_id: CREATOR, org_id: null }],
    users: [{ id: CREATOR, handle: "creator", name: "C" }, { id: SENDER, handle: "sender", name: "S" }],
  };
  (globalThis as Record<string, unknown>).__ar = {
    from(table: string) {
      const eqs: Record<string, unknown> = {};
      const q: Record<string, unknown> = { eq: (c: string, v: unknown) => ((eqs[c] = v), q) };
      for (const m of ["select", "in", "or", "order", "limit"]) q[m] = () => q;
      q.then = (ok: (v: unknown) => unknown) => {
        if (table === "event_updates") return Promise.resolve(updates).then(ok);
        const data = table === "reports" ? (eqs.reason_code ? [] : REPORTS) : (tables[table] ?? []);
        return Promise.resolve({ data, error: null }).then(ok);
      };
      return q;
    },
  };
}
type Group = { target: { type: string; updates?: unknown[] } };
const groups = async () => ((await (await GET(new Request("http://vibe.test/api/admin/reports"))).json()) as { groups: Group[] }).groups;

test("a reported event carries what its reports kept, who sent each, and which are still up", async (t) => {
  setup(t, { data: [{ id: "u2", removed_at: null }], error: null });
  const [event, post] = await groups();
  assert.deepEqual(event.target.updates, [
    { id: "u2", body: "Words u2", createdAt: "2026-12-12T10:00:00Z", senderHandle: "sender", state: "up" },
    // Gone with its event, or removed: down either way.
    { id: "u1", body: "Words u1", createdAt: "2026-12-11T10:00:00Z", senderHandle: "sender", state: "down" },
  ]);
  assert.equal(post.target.type, "post");
  assert.ok(!("updates" in post.target));
});

test("a failed look says unknown, never up or down", async (t) => {
  setup(t, { data: null, error: { message: "down" } });
  const [event] = await groups();
  assert.deepEqual((event.target.updates as { state: string }[]).map((u) => u.state), ["unknown", "unknown"]);
});

/**
 * POST /api/events writes the Club log's "posted an event" (Dec 7, 2026;
 * design ROUND4.md): after the insert, with the new event's id and its title
 * as a snapshot, and never for a refused or failed insert. The answer is the
 * same as before.
 *
 * Run with:
 *   node --test src/lib/events/event-post-club-log.test.ts
 *
 * The resolve hook is events-list-route.test.ts's: the two Supabase clients,
 * the limiter, the publishing gate and the Club log writer are stand-ins;
 * everything else (validate.ts, event-item.ts) is the real code.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("event-post-club-log.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REAL_CLUB_NOTICE = new URL("lib/notify/club-notice.ts", SRC_ROOT).href;
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__ep.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__ep.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse(field) { return new Response(JSON.stringify({ field }), { status: 422 }); }",
  ),
  "@/lib/club-log/record": stub(
    "export async function recordClubLog(service, entry) { const w = globalThis.__ep; w.log.push('clubLog:' + entry.kind); w.clubLog.push(entry); return true; }",
  ),
  // The new-event notice (Dec 9, 2026): recorded, never sent. The audience
  // mapping is the real one.
  "@/lib/notify/club-notice": stub(
    `export { audienceForEvent } from ${JSON.stringify(REAL_CLUB_NOTICE)};\n` +
      "export async function sendClubNotice(service, input) { const w = globalThis.__ep; w.log.push('notice:' + input.kind); w.notices.push(input); return { loud: 0, quiet: 0, failed: false }; }",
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

// A variable, so tsc doesn't read the ".ts" ending (node needs it to load the file).
const routeSpecifier = "../../app/api/events/route.ts";
const { POST } = (await import(routeSpecifier)) as typeof import("../../app/api/events/route");

const ME = "11111111-0000-4000-8000-000000000001";
const CLUB = "dddddddd-0000-4000-8000-000000000001";
const NEW_EVENT = "eeeeeeee-0000-4000-8000-000000000009";
const TITLE = "Thursday night run";

type Row = Record<string, unknown>;
function setup(w: { role?: string | null; insertFails?: boolean } = {}) {
  const log: string[] = [];
  const clubLog: Row[] = [];
  const notices: Row[] = [];
  const answer = (table: string, calls: unknown[][]): { data: unknown; error: unknown } => {
    if (table === "orgs") return { data: { id: CLUB, verified: true, hidden_at: null }, error: null };
    if (table === "org_members") return { data: w.role === null ? null : { role: w.role ?? "admin" }, error: null };
    if (table === "events" && calls[0]?.[0] === "insert") {
      log.push("event:insert");
      if (w.insertFails) return { data: null, error: { code: "XX000", message: "boom" } };
      return { data: { ...(calls[0][1] as Row), id: NEW_EVENT, created_at: "2026-12-07T20:00:00Z" }, error: null };
    }
    throw new Error(`unexpected service read of ${table}`);
  };
  const chain = (table: string) => {
    const calls: unknown[][] = [];
    const settle = () => Promise.resolve(answer(table, calls));
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "insert", "in"]) {
      b[m] = (...a: unknown[]) => {
        calls.push([m, ...a]);
        return b;
      };
    }
    b.maybeSingle = settle;
    b.single = settle;
    b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => settle().then(ok, bad);
    return b;
  };
  (globalThis as unknown as { __ep: unknown }).__ep = {
    cookie: { auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) } },
    service: { from: chain },
    log,
    clubLog,
    notices,
  };
  return { log, clubLog, notices };
}

const day = 24 * 60 * 60 * 1000;
const body = () => ({
  org_id: CLUB,
  title: TITLE,
  starts_at: new Date(Date.now() + day).toISOString(),
  ends_at: new Date(Date.now() + day + 2 * 60 * 60 * 1000).toISOString(),
  location: "The canal",
});
const post = (b: unknown) => POST(new Request("http://vibe.test/api/events", { method: "POST", body: JSON.stringify(b) }));

test("POST: 'posted an event' after the insert, with the new id and the title as a snapshot", async () => {
  const { log, clubLog } = setup();
  const res = await post(body());
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(((await res.json()) as { event: { id: string } }).event.id, NEW_EVENT);
  assert.deepEqual(log, ["event:insert", "clubLog:event_posted", "notice:event_new"]);
  assert.deepEqual(clubLog, [{ orgId: CLUB, actorId: ME, kind: "event_posted", subjectId: NEW_EVENT, detail: { title: TITLE } }]);
});

test("POST: a failed insert or a member who isn't an officer writes no line", async (t) => {
  t.mock.method(console, "error", () => {});
  const failed = setup({ insertFails: true });
  assert.equal((await post(body())).status, 500);
  assert.deepEqual(failed.clubLog, []);
  assert.deepEqual(failed.notices, [], "no notice for an event that wasn't saved");
  const member = setup({ role: "member" });
  assert.equal((await post(body())).status, 403);
  assert.deepEqual(member.clubLog, []);
  assert.deepEqual(member.log, []);
  assert.deepEqual(member.notices, []);
});

test("POST: the new-event notice goes out after the save: Everyone to members and followers, Members only to members", async () => {
  for (const [visibility, audience] of [
    ["everyone", "members_and_followers"],
    ["members", "members"],
    [undefined, "members_and_followers"],
  ] as const) {
    const { notices } = setup();
    const b = { ...body(), ...(visibility ? { visibility } : {}) };
    const res = await post(b);
    assert.equal(res.status, 200, await res.clone().text());
    assert.deepEqual(
      notices,
      [{ kind: "event_new", orgId: CLUB, authorId: ME, audience, eventId: NEW_EVENT, eventTitle: TITLE, eventStartsAt: b.starts_at }],
      String(visibility),
    );
  }
});

/**
 * Event updates, the routes (Dec 14, 2026; SPEC.md part A): GET and POST
 * /api/events/[id]/updates and DELETE .../[updateId], run for real with the
 * real event-updates-server.ts, budgets.ts and word filter, on stand-ins for
 * the two clients, the gates, the role read and the two logs. The rules:
 *
 *  - who reads: officers (with `reached`, `reach`, `left`, `limit`), people
 *    Going whom the database still lets take part (the words only); anyone
 *    else gets an empty list, never an error, and no update is even read;
 *  - who sent one never leaves the server, and every answer is no-store;
 *  - a send checks the account and the words, then one database function
 *    decides; each of its words has one answer;
 *  - the same id twice is one send: ok again; with other words it is
 *    refused, never passed off as sent;
 *  - the Club log lines for a send and an officer's removal are the
 *    database's (written with the update): the routes write none;
 *  - the words behind a notice are asked for again by the same rule (Otto);
 *  - a removal by a moderator is in the moderation log; the words never are.
 *
 * Run with:
 *   node --test src/lib/events/event-updates-route.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("event-updates-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__eu";
const refusal = (status: number, code: string) =>
  `new Response(JSON.stringify({ ok: false, code: '${code}' }), { status: ${status} })`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.cookie; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.service; }`),
  "@/lib/rate-limit": stub(
    `export async function rateLimit(key, opts) { ${W}.log.push('limit:' + key); return { allowed: ${W}.allow, retryAfterSec: 60, reason: null }; }\n` +
      `export function tooManyRequests() { return ${refusal(429, "limited")}; }`,
  ),
  "@/lib/moderation/access": stub(
    `export async function requireCanPublish() { ${W}.log.push('gate:publish'); return ${W}.gate ? ${refusal(403, "school_email_required")} : null; }\n` +
      `export async function requireNotRestricted() { ${W}.log.push('gate:restricted'); return ${W}.gate ? ${refusal(403, "account_restricted")} : null; }\n` +
      `export function accountRestrictedResponse() { return ${refusal(403, "account_restricted")}; }\n` +
      `export function schoolEmailRequiredResponse() { return ${refusal(403, "school_email_required")}; }\n` +
      `export function contentBlockedResponse(field) { return new Response(JSON.stringify({ ok: false, code: 'content_blocked', field }), { status: 422 }); }`,
  ),
  "@/lib/orgs/following": stub(
    `export async function loadOrgRole() { return ${W}.role === 'fails' ? { ok: false, error: {} } : { ok: true, role: ${W}.role }; }`,
  ),
  "@/lib/club-log/record": stub(`export async function recordClubLog(_s, entry) { ${W}.clubLog.push(entry); return true; }`),
  "@/lib/auth/require-platform-admin": stub(
    `export async function logModerationAction(_s, entry) { ${W}.modLog.push(entry); return true; }`,
  ),
  "@/lib/push/dispatch": stub(`export function kickPushDrain() { ${W}.log.push('push'); }`),
  "@/lib/events/checkin-route": stub("export function noStore(res) { res.headers.set('Cache-Control', 'no-store'); return res; }"),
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

const listSpecifier = "../../app/api/events/[id]/updates/route.ts";
const oneSpecifier = "../../app/api/events/[id]/updates/[updateId]/route.ts";
type Ctx = { params: Promise<Record<string, string>> };
type Handler = (req: Request, ctx: Ctx) => Promise<Response>;
const { GET, POST } = (await import(listSpecifier)) as { GET: Handler; POST: Handler };
const { DELETE } = (await import(oneSpecifier)) as { DELETE: Handler };
const serverSpecifier = "./event-updates-server.ts";
const { updatesForReport, updateTextsFor } = (await import(serverSpecifier)) as typeof import("./event-updates-server");

// ── The world: one club event with three updates, the second taken down ──────

const EVENT = "eeeeeeee-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const ME = "11111111-0000-4000-8000-000000000001";
const OFFICER = "22222222-0000-4000-8000-000000000002";
const up = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;
const row = (n: number, removed = false) => ({
  id: up(n),
  event_id: EVENT,
  org_id: ORG,
  sent_by: OFFICER,
  body: `Words ${n}`,
  reached: 20 + n,
  created_at: `2026-12-1${n}T21:10:00+00:00`,
  removed_at: removed ? "2026-12-13T22:00:00+00:00" : null,
});

type World = {
  signedOut?: boolean;
  allow?: boolean;
  gate?: boolean;
  role?: "owner" | "admin" | "member" | "fails" | null;
  event?: Record<string, unknown> | null;
  rsvp?: string | null;
  partState?: string;
  rows?: ReturnType<typeof row>[];
  reach?: number;
  send?: unknown;
  remove?: unknown;
  rpcError?: boolean;
  orgHidden?: boolean;
  /** What the caller's own client sees of the event (row security). */
  visible?: boolean;
};

function setup(t: TestContext, w: World = {}) {
  t.mock.method(console, "error", () => {});
  const log: string[] = [];
  const clubLog: Record<string, unknown>[] = [];
  const modLog: Record<string, unknown>[] = [];
  const rpcs: [string, unknown][] = [];
  const event =
    w.event === undefined ? { id: EVENT, org_id: ORG, title: "Fall Formal", deleted_at: null } : w.event;
  const answer = (table: string, filters: [string, unknown][], columns: string): unknown => {
    log.push(`read:${table}`);
    switch (table) {
      case "events":
        return event ? [event] : [];
      case "rsvps":
        assert.deepEqual(filters, [["event_id", EVENT], ["user_id", ME]], "only your own RSVP");
        return w.rsvp ? [{ status: w.rsvp }] : [];
      case "orgs":
        return [{ hidden_at: w.orgHidden ? "2026-12-12T00:00:00+00:00" : null }];
      case "event_updates": {
        const wanted = columns.split(",").map((c) => c.trim());
        return (w.rows ?? [row(3), row(2, true), row(1)])
          .filter((r) =>
            filters.every(([c, v]) => {
              const has = (r as Record<string, unknown>)[c];
              return Array.isArray(v) ? v.includes(has) : has === v;
            }),
          )
          .map((r) => Object.fromEntries(wanted.map((c) => [c, (r as Record<string, unknown>)[c]])));
      }
      default:
        throw new Error(`unexpected read of ${table}`);
    }
  };
  const chain = (table: string, read: typeof answer) => {
    const filters: [string, unknown][] = [];
    let columns = "";
    const q: Record<string, unknown> = {
      select: (c: string) => ((columns = c), q),
      eq: (c: string, v: unknown) => (filters.push([c, v]), q),
      is: (c: string, v: unknown) => (filters.push([c, v]), q),
      in: (c: string, v: unknown[]) => (filters.push([c, v]), q),
      order: () => q,
      maybeSingle: async () => ({ data: (read(table, filters, columns) as unknown[])[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve().then(() => ({ data: read(table, filters, columns), error: null })).then(ok, bad),
    };
    return q;
  };
  const rpc = (name: string, args: unknown, opts?: unknown) => {
    rpcs.push([name, args]);
    if (name === "event_part_state") return Promise.resolve({ data: w.partState ?? "ok", error: null });
    if (name === "event_update_audience") {
      assert.deepEqual(opts, { count: "exact" });
      return { limit: async (n: number) => (assert.equal(n, 1), { data: [ME], count: w.reach ?? 23, error: null }) };
    }
    if (w.rpcError) return Promise.resolve({ data: null, error: { code: "XX000", message: "down" } });
    if (name === "event_update_send") return Promise.resolve({ data: w.send ?? { word: "sent", reached: 23, left: 1 }, error: null });
    if (name === "event_update_remove") return Promise.resolve({ data: w.remove ?? "removed", error: null });
    throw new Error(`unexpected rpc ${name}`);
  };
  const service = { from: (table: string) => chain(table, answer), rpc };
  (globalThis as Record<string, unknown>).__eu = {
    log, clubLog, modLog, service,
    allow: w.allow ?? true,
    gate: w.gate ?? false,
    role: w.role === undefined ? "admin" : w.role,
    cookie: {
      auth: { getUser: async () => ({ data: { user: w.signedOut ? null : { id: ME } }, error: null }) },
      from: (table: string) => chain(table, () => (w.visible === false ? [] : [event])),
    },
  };
  return { log, clubLog, modLog, rpcs, service };
}

const ctx = (extra: Record<string, string> = {}): Ctx => ({ params: Promise.resolve({ id: EVENT, ...extra }) });
async function read(res: Response) {
  assert.equal(res.headers.get("cache-control"), "no-store", "every answer is no-store");
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}
const get = async () => read(await GET(new Request("http://vibe.test/"), ctx()));
const post = async (body: unknown) =>
  read(await POST(new Request("http://vibe.test/", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), ctx()));
const del = async (updateId = up(1)) =>
  read(await DELETE(new Request("http://vibe.test/", { method: "DELETE" }), ctx({ updateId })));

// ── GET ──────────────────────────────────────────────────────────────────────

test("GET, an officer: the live ones newest first, how many each reached, the reach now and what's left", async (t) => {
  const { rpcs } = setup(t, { role: "owner", rows: [row(2, true), row(1)] });
  assert.deepEqual(await get(), {
    status: 200,
    body: {
      ok: true,
      updates: [{ id: up(1), body: "Words 1", created_at: "2026-12-11T21:10:00+00:00", reached: 21 }],
      reach: 23,
      left: 1, // the removed one still counts
      limit: 3,
    },
  });
  assert.deepEqual(rpcs, [["event_update_audience", { p_event: EVENT, p_officer: ME }]]);
});

test("GET, somebody Going outside the club: the words and the time, nothing else, and never who sent them", async (t) => {
  setup(t, { role: null, rsvp: "going" });
  const { status, body } = await get();
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ["ok", "updates"]);
  assert.deepEqual(body.updates, [
    { id: up(3), body: "Words 3", created_at: "2026-12-13T21:10:00+00:00" },
    { id: up(1), body: "Words 1", created_at: "2026-12-11T21:10:00+00:00" },
  ]);
  assert.ok(!JSON.stringify(body).includes(OFFICER));
});

test("GET, anyone else: an empty list, never an error, and no update is read", async (t) => {
  const others: World[] = [
    { role: null, rsvp: null },
    { role: "member", rsvp: "maybe" },
    { role: null, rsvp: "no" },
    { role: null, rsvp: "going", partState: "kept_out" },
    { role: null, rsvp: "going", partState: "ask" },
    { role: null, rsvp: "going", partState: "outside" },
    { event: null },
    { event: { id: EVENT, org_id: null, title: "Mine", deleted_at: null } },
    { event: { id: EVENT, org_id: ORG, title: "Gone", deleted_at: "2026-12-14T00:00:00+00:00" } },
  ];
  for (const w of others) {
    const { log } = setup(t, w);
    assert.deepEqual(await get(), { status: 200, body: { ok: true, updates: [] } }, JSON.stringify(w));
    assert.ok(!log.includes("read:event_updates"), JSON.stringify(w));
  }
});

test("GET: signed out 401, over the budget 429, a role that can't be read 500", async (t) => {
  setup(t, { signedOut: true });
  assert.equal((await get()).status, 401);
  const { log } = setup(t, { allow: false });
  assert.equal((await get()).status, 429);
  assert.deepEqual(log, [`limit:budget-eventUpdatesRead:${ME}`]);
  setup(t, { role: "fails" });
  assert.equal((await get()).status, 500);
});

// ── POST ─────────────────────────────────────────────────────────────────────

const SEND = { id: up(7), body: "  The door moved.\r\nUse 11th Street.  " };
/** SEND went out before, after another update by the same officer (since taken down) and one by somebody else. */
const AGAIN: World = {
  send: { word: "already", reached: 23, left: 1 },
  rows: [{ ...row(7), sent_by: ME, body: "The door moved.\nUse 11th Street." }, { ...row(2, true), sent_by: ME }, row(1)],
};

test("POST: the words trimmed with their line breaks, one function call, a push kick, and no Club log line here", async (t) => {
  const { rpcs, log, clubLog } = setup(t);
  assert.deepEqual(await post(SEND), { status: 200, body: { ok: true, reached: 23, left: 1 } });
  assert.deepEqual(rpcs, [
    ["event_update_send", { p_officer: ME, p_event: EVENT, p_id: up(7), p_body: "The door moved.\nUse 11th Street." }],
  ]);
  assert.deepEqual(log, [`limit:budget-eventUpdateSend:${ME}`, "gate:publish", "read:events", "push"]);
  assert.deepEqual(clubLog, [], "event_update_send wrote it with the update");
});

test("POST, the same id again: ok with the first answer, its words read once, no Club log line", async (t) => {
  const { clubLog, log } = setup(t, AGAIN);
  assert.deepEqual(await post(SEND), { status: 200, body: { ok: true, reached: 23, left: 1 } });
  assert.deepEqual(clubLog, []);
  assert.deepEqual(log.filter((l) => l.startsWith("read:")), ["read:events", "read:event_updates"]);
  assert.ok(log.includes("push"), "the first try may have stopped before it did");
});

test("POST, the same id with other words: never answered as sent", async (t) => {
  const { clubLog } = setup(t, AGAIN);
  const got = await post({ id: up(7), body: "The door is on Michigan Street." });
  assert.deepEqual([got.status, got.body.code, got.body.ok], [409, "already_sent", false]);
  assert.equal(got.body.error, "Your first try did go out. Sending this is a new update.");
  assert.deepEqual(clubLog, []);
  // Another officer's update under that id is not this officer's first try.
  setup(t, { ...AGAIN, rows: [{ ...row(7), body: "The door moved.\nUse 11th Street." }] });
  assert.equal((await post(SEND)).status, 500);
  // What went out can't be read: not "sent", and the same try is safe again.
  setup(t, { ...AGAIN, rows: [] });
  assert.equal((await post(SEND)).status, 500);
});

test("POST: each refusal from the database has its answer, and nothing is logged or pushed", async (t) => {
  const cases: [World, number, string][] = [
    [{ send: { word: "ended" } }, 409, "event_ended"],
    [{ send: { word: "limit", left: 0 } }, 409, "limit"],
    [{ send: { word: "nobody" } }, 409, "nobody"],
    [{ send: { word: "not_found" } }, 404, "not_found"],
    [{ send: { word: "restricted" } }, 403, "account_restricted"],
    [{ send: { word: "unverified" } }, 403, "org_unverified"],
    [{ send: { word: "unverified" }, orgHidden: true }, 403, "org_hidden"],
    [{ send: { word: "forbidden" }, role: null }, 403, "org_role_required"],
    // An officer the function refuses is one whose school email isn't confirmed.
    [{ send: { word: "forbidden" }, role: "admin" }, 403, "school_email_required"],
    // An event they can't see reads as gone, not as "you don't run it".
    [{ send: { word: "forbidden" }, role: null, visible: false }, 404, "not_found"],
    [{ event: null }, 404, "not_found"],
    [{ send: { word: "what" } }, 500, "request_failed"],
    [{ send: { word: "sent" } }, 500, "request_failed"],
    [{ rpcError: true }, 500, "request_failed"],
  ];
  for (const [w, status, code] of cases) {
    const { log, clubLog } = setup(t, w);
    const got = await post(SEND);
    assert.deepEqual([got.status, got.body.code], [status, code], JSON.stringify(w));
    assert.ok(!log.includes("push"));
    assert.deepEqual(clubLog, []);
  }
});

test("POST: bad words stop before the database", async (t) => {
  const long = "é".repeat(280);
  const cases: [unknown, number, string][] = [
    ["not json", 400, "invalid_json"],
    [[], 400, "invalid_json"],
    [{ body: "Hi" }, 400, "invalid_id"],
    [{ id: up(7), body: " \n " }, 400, "empty"],
    [{ id: up(7) }, 400, "empty"],
    [{ id: up(7), body: `${long}x` }, 400, "too_long"],
  ];
  for (const [body, status, code] of cases) {
    const { rpcs } = setup(t);
    const got = await post(body);
    assert.deepEqual([got.status, got.body.code], [status, code]);
    assert.deepEqual(rpcs, []);
  }
  // 280 characters is fine, an emoji counting as one (as the database counts).
  setup(t);
  assert.equal((await post({ id: up(7), body: "🎉".repeat(280) })).status, 200);
});

test("POST: signed out, over the budget, or an account that may not post never reaches the words", async (t) => {
  for (const [w, status] of [[{ signedOut: true }, 401], [{ allow: false }, 429], [{ gate: true }, 403]] as const) {
    const { rpcs, log } = setup(t, w);
    assert.equal((await post(SEND)).status, status);
    assert.deepEqual(rpcs, []);
    assert.ok(!log.some((l) => l.startsWith("read:")));
  }
});

// ── DELETE ───────────────────────────────────────────────────────────────────

test("DELETE by an officer: removed; the Club log line is the database's, so neither log is written here", async (t) => {
  for (const role of ["admin", "owner"] as const) {
    const { rpcs, clubLog, modLog, log } = setup(t, { role });
    assert.deepEqual(await del(), { status: 200, body: { ok: true } });
    assert.deepEqual(rpcs, [["event_update_remove", { p_user: ME, p_update: up(1) }]]);
    assert.deepEqual(clubLog, []);
    assert.deepEqual(modLog, []);
    assert.ok(!log.includes("read:events"), "no title to read: the function names the event");
  }
});

test("DELETE by a moderator who doesn't run the club: the moderation log, never the Club log", async (t) => {
  for (const role of [null, "member", "fails"] as const) {
    const { clubLog, modLog } = setup(t, { role });
    assert.equal((await del()).status, 200);
    assert.deepEqual(clubLog, []);
    assert.equal(modLog.length, 1);
    assert.deepEqual([modLog[0].action, modLog[0].targetType, modLog[0].targetId], ["report_action", "event", EVENT]);
    assert.ok(!JSON.stringify(modLog).includes("Words"));
  }
});

test("DELETE: already down is ok and writes no line; the refusals; another event's update is 404 before the function", async (t) => {
  const { clubLog } = setup(t, { remove: "already" });
  assert.deepEqual(await del(), { status: 200, body: { ok: true } });
  assert.deepEqual(clubLog, []);
  for (const [remove, status] of [["forbidden", 403], ["not_found", 404], ["what", 500]] as const) {
    setup(t, { remove });
    assert.equal((await del()).status, status, remove);
  }
  const { rpcs } = setup(t);
  assert.equal((await del(up(9))).status, 404);
  assert.equal((await del("nope")).status, 404);
  assert.deepEqual(rpcs, []);
  setup(t, { gate: true });
  assert.equal((await del()).status, 403);
});

// ── A report's evidence ──────────────────────────────────────────────────────

test("a report keeps the live updates with who sent them, only for a reporter who could read them", async (t) => {
  type Service = Parameters<typeof updatesForReport>[0];
  const going = setup(t, { role: null, rsvp: "going" });
  assert.deepEqual(await updatesForReport(going.service as unknown as Service, EVENT, ME), [
    { id: up(3), body: "Words 3", created_at: "2026-12-13T21:10:00+00:00", sent_by: OFFICER },
    { id: up(1), body: "Words 1", created_at: "2026-12-11T21:10:00+00:00", sent_by: OFFICER },
  ]);
  const passing = setup(t, { role: null, rsvp: "maybe" });
  assert.deepEqual(await updatesForReport(passing.service as unknown as Service, EVENT, ME), []);
  const failing = setup(t, { role: "fails" });
  assert.equal(await updatesForReport(failing.service as unknown as Service, EVENT, ME), null);
});

// ── The words behind a notice (Otto) ─────────────────────────────────────────

test("a notice's words: only while the person may still read them, removed ones out", async (t) => {
  type Service = Parameters<typeof updateTextsFor>[0];
  const texts = async (w: World, ids = [up(1), up(2)]) => {
    const { service, log } = setup(t, w);
    return { got: [...(await updateTextsFor(service as unknown as Service, ME, ids))], log };
  };
  const words = [[up(1), "Words 1"]];
  assert.deepEqual((await texts({ role: null, rsvp: "going" })).got, words);
  assert.deepEqual((await texts({ role: "admin", rsvp: null })).got, words);
  for (const w of [
    { role: null, rsvp: null }, // no longer Going: the notice is still there
    { role: null, rsvp: "maybe" },
    { role: null, rsvp: "going", partState: "kept_out" },
    { role: "fails", rsvp: "going" },
  ] as World[]) {
    assert.deepEqual((await texts(w)).got, [], JSON.stringify(w));
  }
  assert.deepEqual((await texts({ role: null, rsvp: "going" }, [])).log, [], "no ids, no read");
});

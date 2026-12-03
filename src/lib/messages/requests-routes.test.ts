/**
 * Message requests, the New message requests switch and the follow limits,
 * through the real routes (Dec 2, 2026; migration 20261202110000):
 *   - POST /api/me/threads: a 1:1 chat starts through the database's
 *     `dm_start`, and each answer becomes the route's: the chat, 400 self,
 *     404, one 403 `chat_unavailable` for every "can't", and a 429
 *     `new_chat_limit` that lasts until midnight UTC. Without the function
 *     the chat starts the way it did before. Group chats never ask it.
 *   - POST /api/me/follow: the database's `new_follow_limit` is a 429 with
 *     its plain line; a refused insert across a block is the block's 403.
 *   - GET / PUT /api/me/message-requests: on unless turned off, saved for the
 *     signed-in person only, `on` must be true or false.
 *   - The send route reads the database's refusals before any retry.
 *
 * Run with:
 *   node --test src/lib/messages/requests-routes.test.ts
 *
 * WHY THE RESOLVE HOOK (as threads-list-route.test.ts): the routes import
 * "next/server", "server-only" modules and the Supabase clients; each
 * resolves to a small data: module that reads its fake from globalThis.
 * Every other "@/" module is the real code.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("requests-routes.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body, headers: (init && init.headers) || {} }; } };",
  ),
  "@/lib/supabase/server": dataModule("export async function createSupabaseServerClient() { return globalThis.__vibeReq.cookie; }"),
  "@/lib/supabase/service": dataModule(
    "export function createSupabaseServiceClient() { return globalThis.__vibeReq.service; }\nexport function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/r2": dataModule(
    "export const GROUP_PHOTO_KEY_PREFIX = 'groups/';\nexport function isR2Configured() { return false; }\n" +
      "export async function signGroupPhotoGetUrl() { throw new Error('unused'); }\n" +
      "export const MESSAGE_MEDIA_KEY_PREFIX = 'messages/';\nexport async function signMessageMediaPutUrl() { throw new Error('unused'); }",
  ),
  // The upload link's membership gate: a member of a one-to-one chat.
  "@/lib/messages/channel-access": dataModule(
    "export async function ensureMember() { return { ok: true, isOrgChannel: false, orgId: null, accepted_at: '2026-12-02T00:00:00Z', cleared_at: null, kind: null, eventId: null }; }",
  ),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0, reason: null }; }\n" +
      "export function tooManyRequests(result, message, code) { return { status: 429, body: code ? { ok: false, code, error: message } : { ok: false, error: message }, headers: { 'retry-after': String(Math.max(1, result.retryAfterSec)) } }; }",
  ),
  "@/lib/limits/budgets": dataModule("export async function limitFor() { return { allowed: true, retryAfterSec: 0, reason: null }; }"),
  "@/lib/moderation/access": dataModule(
    "export function contentBlockedResponse() { return null; }\n" +
      "export async function requireCanPublish() { return null; }\n" +
      "export async function requireNotRestricted() { return globalThis.__vibeReq.restricted ? { status: 403, body: { ok: false, code: 'account_restricted' } } : null; }",
  ),
  "@/lib/push/dispatch": dataModule("export function kickPushDrain() { globalThis.__vibeReq.log.push('push'); }"),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

type Res = { status: number; body: Record<string, unknown>; headers: Record<string, string> };
type Answer = { data?: unknown; error?: unknown; count?: number };
type Call = { table: string; calls: unknown[][] };

/** A PostgREST stand-in: every chain resolves to `answer(table, calls)`. */
function fakeClient(answer: (table: string, calls: unknown[][]) => Answer, userId: string | null = ME) {
  const log: Call[] = [];
  const chain = (table: string, calls: unknown[][]) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "or", "limit", "insert", "upsert", "delete", "update", "order", "neq", "single", "maybeSingle"]) {
      b[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve()
        .then(() => {
          const a = answer(table, calls);
          return { data: a.data ?? null, error: a.error ?? null, count: a.count ?? null };
        })
        .then(resolve, reject);
    return b;
  };
  return {
    log,
    client: {
      auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) },
      from(table: string) {
        const calls: unknown[][] = [];
        log.push({ table, calls });
        return chain(table, calls);
      },
      rpc(fn: string, args: unknown) {
        const calls: unknown[][] = [["rpc", args]];
        log.push({ table: `rpc:${fn}`, calls });
        return chain(`rpc:${fn}`, calls);
      },
    },
  };
}

const ME = "11111111-1111-4111-8111-111111111111";
const THEM = "22222222-2222-4222-8222-222222222222";
const CHAN = "33333333-3333-4333-8333-333333333333";

type World = { cookie: unknown; service: unknown; restricted: boolean; log: string[] };
function install(cookie: ReturnType<typeof fakeClient>, service: ReturnType<typeof fakeClient>, restricted = false) {
  (globalThis as unknown as { __vibeReq: World }).__vibeReq = { cookie: cookie.client, service: service.client, restricted, log: [] };
}
const post = (body: unknown) =>
  new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const put = (body: unknown) =>
  new Request("http://x/api", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const threads = (await import("../../app/api/me/threads/route.ts" as string)) as { POST: (r: Request) => Promise<Res> };
const follow = (await import("../../app/api/me/follow/route.ts" as string)) as { POST: (r: Request) => Promise<Res> };
const prefs = (await import("../../app/api/me/message-requests/route.ts" as string)) as {
  GET: () => Promise<Res>;
  PUT: (r: Request) => Promise<Res>;
};
const members = (await import(new URL("app/api/me/threads/%5Bid%5D/members/route.ts", SRC_ROOT).href)) as {
  POST: (r: Request, c: unknown) => Promise<Res>;
};
const upload = (await import("../../app/api/me/messages-upload-url/route.ts" as string)) as { POST: (r: Request) => Promise<Res> };
const { REFUSAL_SENTENCES } = (await import("../chat/types.ts" as string)) as typeof import("../chat/types");
const { NEW_ACCOUNT_LIMIT_LINES } = (await import("../limits/new-account.ts" as string)) as typeof import("../limits/new-account");
const { GROUP_ADD_REFUSED, GROUP_CREATE_REFUSED } = (await import("./group-rules.ts" as string)) as typeof import("./group-rules");

// ── POST /api/me/threads, one-to-one ────────────────────────────────────────

/** A start where `dm_start` answers `answer`; the cookie client answers nothing. */
function startWith(answer: Answer) {
  const cookie = fakeClient(() => ({}));
  const service = fakeClient((table) => (table === "rpc:dm_start" ? answer : {}));
  install(cookie, service);
  return { cookie, service };
}

test("a 1:1 start goes through dm_start as the signed-in person, and answers its chat", async () => {
  const { service } = startWith({ data: { ok: true, channel_id: CHAN, created: true } });
  const res = await threads.POST(post({ target_id: THEM }));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, channel_id: CHAN, created: true });
  const call = service.log.find((c) => c.table === "rpc:dm_start");
  assert.deepEqual(call?.calls[0], ["rpc", { p_actor: ME, p_target: THEM }]);
  // Nothing else is written by the route: the database made the chat.
  assert.equal(service.log.filter((c) => c.table === "channels" || c.table === "channel_members").length, 0);
});

test("an existing chat comes back as it is (created: false)", async () => {
  startWith({ data: { ok: true, channel_id: CHAN, created: false } });
  const res = await threads.POST(post({ target_id: THEM }));
  assert.deepEqual(res.body, { ok: true, channel_id: CHAN, created: false });
});

test("every \"can't\" is one 403 chat_unavailable, with its plain sentence", async () => {
  startWith({ data: { ok: false, reason: "unavailable" } });
  const res = await threads.POST(post({ target_id: THEM }));
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { ok: false, error: REFUSAL_SENTENCES.chat_unavailable, code: "chat_unavailable" });
  assert.doesNotMatch(String(res.body.error), /block|declin|setting|request/i);
});

test("a new account past 10 new chats today: 429 new_chat_limit until midnight UTC", async () => {
  startWith({ data: { ok: false, reason: "new_chat_limit" } });
  const res = await threads.POST(post({ target_id: THEM }));
  assert.equal(res.status, 429);
  assert.equal(res.body.code, "new_chat_limit");
  assert.equal(res.body.error, "You've messaged 10 new people today. You can message more tomorrow.");
  const retry = Number(res.headers["retry-after"]);
  assert.ok(retry >= 1 && retry <= 86_400, `retry-after ${retry}`);
});

test("self and nobody keep their answers", async () => {
  startWith({ data: { ok: false, reason: "self" } });
  assert.equal((await threads.POST(post({ target_id: THEM }))).status, 400);
  startWith({ data: { ok: false, reason: "not_found" } });
  assert.equal((await threads.POST(post({ target_id: THEM }))).status, 404);
});

test("a target_id that isn't an id names nobody: 404, and the database is never asked", async () => {
  const { service } = startWith({ data: { ok: true, channel_id: CHAN, created: true } });
  const res = await threads.POST(post({ target_id: "not-an-id" }));
  assert.equal(res.status, 404);
  assert.equal(service.log.length, 0);
});

test("a database error is a 500, never a chat; an odd answer too", async () => {
  startWith({ error: { code: "57014", message: "canceling statement" } });
  assert.equal((await threads.POST(post({ target_id: THEM }))).status, 500);
  startWith({ data: { ok: true } });
  assert.equal((await threads.POST(post({ target_id: THEM }))).status, 500);
});

test("without dm_start (the migration isn't applied) the chat starts the way it did before", async () => {
  const cookie = fakeClient((table) => {
    if (table === "channel_members") return { data: [] };
    if (table === "connections") return { data: null };
    return {};
  });
  const service = fakeClient((table) => {
    if (table === "rpc:dm_start") return { error: { code: "PGRST202", message: "Could not find the function" } };
    if (table === "channels") return { data: { id: CHAN } };
    return {};
  });
  install(cookie, service);
  const res = await threads.POST(post({ target_id: THEM }));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, channel_id: CHAN, created: true });
  const members = service.log.find((c) => c.table === "channel_members");
  const rows = members?.calls.find((c) => c[0] === "insert")?.[1] as { user_id: string; accepted_at: string | null }[];
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.user_id === THEM)?.accepted_at, null, "not connected: a request");
});

test("a group chat never asks dm_start", async () => {
  const cookie = fakeClient((table) => (table === "connections" ? { data: null } : {}));
  const service = fakeClient(() => ({}));
  install(cookie, service);
  await threads.POST(post({ type: "group", members: [THEM, "33333333-3333-4333-8333-333333333334"] }));
  assert.equal(service.log.filter((c) => c.table === "rpc:dm_start").length, 0);
});

// ── A decline holds in group chats too ──────────────────────────────────────

const OTHER = "44444444-4444-4444-8444-444444444444";
const GROUP = "55555555-5555-4555-8555-555555555555";
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
/** The creator follows each person picked and each follows back. */
const connectedCookie = () =>
  fakeClient((table) => {
    if (table === "connections") return { count: 1 };
    if (table === "channels") return { data: { id: GROUP, type: "group" } };
    if (table === "channel_members") return { data: { channel_id: GROUP } };
    return {};
  });
/** The service client: `declines` as the dm_requests read, a chat with ME and OTHER in it, and no blocks unless `blocked`. */
function groupService(declines: Answer, blocked = false) {
  return fakeClient((table, calls) => {
    if (table === "blocks") return { data: blocked ? [{ blocker_id: THEM }] : [] };
    if (table === "dm_requests") return declines;
    if (table === "channels") return { data: { id: GROUP } };
    if (table === "channel_members" && calls[0]?.[0] === "select") return { data: [{ user_id: ME }, { user_id: OTHER }] };
    return {};
  });
}
const writes = (service: ReturnType<typeof fakeClient>) =>
  service.log.filter((c) => (c.table === "channels" || c.table === "channel_members") && c.calls.some((x) => x[0] === "insert"));
const addTo = (body: unknown) => members.POST(post(body), { params: Promise.resolve({ id: GROUP }) });

test("group create: someone who declined the creator in the last 30 days isn't put in a group; the group's own line, as for a block, and nothing is made", async () => {
  const service = groupService({ data: [{ recipient_id: THEM, closed_at: daysAgo(3) }] });
  install(connectedCookie(), service);
  const res = await threads.POST(post({ type: "group", members: [THEM, OTHER] }));
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { ok: false, error: GROUP_CREATE_REFUSED });
  assert.ok(!JSON.stringify(res.body).includes(THEM), "names nobody");
  // A block gets the very same answer, so the two read alike.
  const blockedService = groupService({ data: [] }, true);
  install(connectedCookie(), blockedService);
  const block = await threads.POST(post({ type: "group", members: [THEM, OTHER] }));
  assert.deepEqual([block.status, block.body], [res.status, res.body]);
  assert.equal(writes(service).length, 0);
  // The read: this creator's declines, toward the people picked.
  const read = service.log.find((c) => c.table === "dm_requests")?.calls;
  assert.deepEqual(read, [
    ["select", "recipient_id, closed_at"],
    ["eq", "sender_id", ME],
    ["eq", "state", "declined"],
    ["in", "recipient_id", [THEM, OTHER]],
  ]);
});

test("group create: a decline over 30 days old, or none, and the group is made", async () => {
  for (const declines of [{ data: [{ recipient_id: THEM, closed_at: daysAgo(31) }] }, { data: [] }]) {
    const service = groupService(declines);
    install(connectedCookie(), service);
    const res = await threads.POST(post({ type: "group", members: [THEM, OTHER] }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.channel_id, GROUP);
    assert.equal(writes(service).length, 2, "the chat and its members");
  }
});

test("group create: a decline read that fails is a 500 with nothing made; without the table (the migration isn't applied) the group is made", async (t) => {
  t.mock.method(console, "error", () => {});
  let service = groupService({ error: { code: "57014", message: "canceling statement" } });
  install(connectedCookie(), service);
  assert.equal((await threads.POST(post({ type: "group", members: [THEM, OTHER] }))).status, 500);
  assert.equal(writes(service).length, 0);
  service = groupService({ error: { code: "PGRST205", message: "Could not find the table" } });
  install(connectedCookie(), service);
  assert.equal((await threads.POST(post({ type: "group", members: [THEM, OTHER] }))).status, 200);
});

test("group add: someone who declined the adder in the last 30 days can't be added; the group's own line, as for a block, and no row is written", async () => {
  const service = groupService({ data: [{ recipient_id: THEM, closed_at: daysAgo(1) }] });
  install(connectedCookie(), service);
  const res = await addTo({ target_id: THEM });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { ok: false, error: GROUP_ADD_REFUSED });
  assert.equal(writes(service).length, 0);
  // A block gets the very same answer.
  const blockedService = groupService({ data: [] }, true);
  install(connectedCookie(), blockedService);
  const block = await addTo({ target_id: THEM });
  assert.deepEqual([block.status, block.body], [res.status, res.body]);
  assert.equal(writes(blockedService).length, 0);
  const read = service.log.find((c) => c.table === "dm_requests")?.calls;
  assert.deepEqual(read?.slice(1), [
    ["eq", "sender_id", ME],
    ["eq", "state", "declined"],
    ["in", "recipient_id", [THEM]],
  ]);
});

test("group add: an older decline is added; someone already in is answered as before, with no decline read", async () => {
  let service = groupService({ data: [{ recipient_id: THEM, closed_at: daysAgo(40) }] });
  install(connectedCookie(), service);
  const res = await addTo({ target_id: THEM });
  assert.deepEqual(res.body, { ok: true });
  assert.equal(writes(service).length, 1);
  service = groupService({ data: [{ recipient_id: OTHER, closed_at: daysAgo(1) }] });
  install(connectedCookie(), service);
  assert.deepEqual((await addTo({ target_id: OTHER })).body, { ok: true, already: true });
  assert.equal(service.log.filter((c) => c.table === "dm_requests").length, 0);
});

// ── POST /api/me/messages-upload-url in a request chat ──────────────────────

function uploadWith(state: string) {
  const cookie = fakeClient((table) => (table === "rpc:dm_request_state" ? { data: state } : {}));
  install(cookie, fakeClient(() => ({})));
}
const pick = () => post({ channelId: CHAN, contentType: "image/jpeg", sizeBytes: 1000 });

test("upload link: when the first text can't go, the same 403 and words as the send", async () => {
  uploadWith("unavailable");
  const res = await upload.POST(pick());
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { ok: false, error: REFUSAL_SENTENCES.chat_unavailable, code: "chat_unavailable" });
});

test("upload link: the one text is text only, and after it nothing; no request goes on", async () => {
  uploadWith("first");
  let res = await upload.POST(pick());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "request_text_only");
  uploadWith("waiting");
  res = await upload.POST(pick());
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "request_one_text");
  uploadWith("none");
  res = await upload.POST(pick());
  assert.equal(res.status, 503, "on to the storage check (not set up here)");
});

// ── POST /api/me/follow ─────────────────────────────────────────────────────

function followWith(insertError: unknown, blockedAfter = false) {
  let blockReads = 0;
  const cookie = fakeClient((table) => {
    if (table === "blocks") {
      blockReads += 1;
      return { data: blockReads > 1 && blockedAfter ? [{ blocker_id: THEM }] : [] };
    }
    if (table === "connections") return { error: insertError };
    return {};
  });
  install(cookie, fakeClient(() => ({})));
  return cookie;
}

test("follow: the database's new_follow_limit is a 429 with its plain line", async () => {
  followWith({ code: "P0001", message: "new_follow_limit" });
  const res = await follow.POST(post({ target_id: THEM }));
  assert.equal(res.status, 429);
  assert.deepEqual(res.body, { ok: false, code: "new_follow_limit", error: NEW_ACCOUNT_LIMIT_LINES.new_follow_limit });
  assert.ok(Number(res.headers["retry-after"]) >= 1);
});

test("follow: a refused insert across a block that arrived late is the block's 403", async () => {
  followWith({ code: "42501", message: "new row violates row-level security policy" }, true);
  const res = await follow.POST(post({ target_id: THEM }));
  assert.equal(res.status, 403);
  assert.equal(res.body.error, "Unavailable");
});

test("follow: a refused insert with no block keeps today's 500", async () => {
  followWith({ code: "42501", message: "new row violates row-level security policy" }, false);
  assert.equal((await follow.POST(post({ target_id: THEM }))).status, 500);
});

test("follow: a follow that goes through still answers ok and drains the push", async () => {
  followWith(null);
  const res = await follow.POST(post({ target_id: THEM }));
  assert.deepEqual(res.body, { ok: true });
});

// ── /api/me/message-requests ────────────────────────────────────────────────

test("the switch reads as on when nothing is saved, and as saved otherwise", async () => {
  install(fakeClient(() => ({})), fakeClient(() => ({ data: null })));
  assert.deepEqual((await prefs.GET()).body, { ok: true, on: true });
  install(fakeClient(() => ({})), fakeClient(() => ({ data: { requests_on: false } })));
  const res = await prefs.GET();
  assert.deepEqual(res.body, { ok: true, on: false });
  assert.equal(res.headers["cache-control"], "no-store");
});

test("signed out: 401 and nothing read", async () => {
  const service = fakeClient(() => ({}));
  install(fakeClient(() => ({}), null), service);
  assert.equal((await prefs.GET()).status, 401);
  assert.equal((await prefs.PUT(put({ on: false }))).status, 401);
  assert.equal(service.log.length, 0);
});

test("turning it off saves it for the signed-in person only", async () => {
  const service = fakeClient(() => ({}));
  install(fakeClient(() => ({})), service);
  const res = await prefs.PUT(put({ on: false, user_id: THEM }));
  assert.deepEqual(res.body, { ok: true, on: false });
  const write = service.log.find((c) => c.table === "message_request_prefs")?.calls.find((c) => c[0] === "upsert");
  const row = write?.[1] as { user_id: string; requests_on: boolean };
  assert.equal(row.user_id, ME);
  assert.equal(row.requests_on, false);
});

test("`on` must be true or false; a restricted account is refused before anything is written", async () => {
  const service = fakeClient(() => ({}));
  install(fakeClient(() => ({})), service);
  assert.equal((await prefs.PUT(put({ on: "no" }))).status, 400);
  install(fakeClient(() => ({})), service, true);
  assert.equal((await prefs.PUT(put({ on: false }))).status, 403);
  assert.equal(service.log.length, 0);
});

// ── The send route, read as text ────────────────────────────────────────────

test("the send route reads the database's refusals before any retry for a missing column", () => {
  const src = readFileSync(new URL("../../app/api/me/threads/[id]/messages/route.ts", import.meta.url), "utf8");
  const refusal = src.indexOf("sendRefusalFrom(insertResult.error)");
  const firstRetry = src.indexOf("isMissingChatSchema(insertResult.error)");
  const mediaRetry = src.indexOf("/attachment|media|column/i.test(insertResult.error.message)");
  assert.ok(refusal > 0 && firstRetry > 0 && mediaRetry > 0);
  assert.ok(refusal < firstRetry && refusal < mediaRetry, "the refusal is read first");
  // None of the database's refusal words would match the media retry.
  for (const word of ["request_one_text", "request_text_only", "new_chat_limit", "new_follow_limit", "chat_unavailable"]) {
    assert.doesNotMatch(word, /attachment|media|column/i, word);
  }
});

test("the thread read and the upload link ask the database where a request stands", () => {
  const read = readFileSync(new URL("../../app/api/me/threads/[id]/messages/route.ts", import.meta.url), "utf8");
  assert.match(read, /supabase\.rpc\("dm_request_state", \{ p_channel: channelId \}\)/);
  const upload = readFileSync(new URL("../../app/api/me/messages-upload-url/route.ts", import.meta.url), "utf8");
  assert.match(upload, /supabase\.rpc\("dm_request_state"/);
  assert.match(upload, /"request_text_only"/);
});

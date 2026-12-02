/**
 * The send route and a message request's refusals (Dec 2, 2026; migration
 * 20261202110000): `POST /api/me/threads/[id]/messages` in a one-to-one chat
 * turns each refusal of the database's message trigger into its own status,
 * code and plain sentence, and never sends the message again as something
 * less. `chat_unavailable` is the first text of a request to someone who has
 * since turned off New message requests.
 *
 * Run with:
 *   node --test src/lib/messages/request-send-route.test.ts
 *
 * It lives here because a path with `[id]` in it never matches `node --test`'s
 * globs. The route's imports resolve to small data: modules (STUBS below);
 * `requests.ts`, `types.ts` and `message-read.ts` stay real.
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as { registerHooks: (h: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void };
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const REAL_READ = new URL("lib/chat/message-read.ts", SRC_ROOT).href;
const G = "globalThis.__s";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule("export const NextResponse = { json(body, init) { return { status: (init && init.status) || 200, body }; } };"),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${G}.cookie; }`),
  "@/lib/supabase/service": dataModule(`export function createSupabaseServiceClient() { return ${G}.cookie; }\nexport function isSupabaseServiceConfigured() { return true; }`),
  "@/lib/chat/blocks": dataModule(`export async function blockedIdsFor() { return new Set(); }`),
  "@/lib/chat/message-read": dataModule(
    `export { MESSAGE_SELECT, MESSAGE_SELECT_BEFORE_ROOMS, VIEWER_OUTSIDE_ROOMS, cleanAfterParam, clampReadLimit, followerInRoom, viewerInRoom } from ${JSON.stringify(REAL_READ)};\n` +
    `export async function readChatMessages() { throw new Error("unused"); }\n` +
    `export async function describeRoom() { throw new Error("unused"); }\n` +
    `export async function roomOf() { return { room: null, failed: false }; }\n` +
    `export async function toChatMessages(_s, rows) { return rows; }`),
  "@/lib/chat/rooms": dataModule(
    `export async function canPostAnswer() { throw new Error("a dm never asks the club gate"); }\n` +
    `export async function clubRoleAnswer() { throw new Error("a dm has no club role"); }\n` +
    `export async function filterRoomReaders() { return []; }`),
  "@/lib/mentions": dataModule(`export function extractMentionHandles() { return []; }\nexport async function resolveMentionedUserIds() { return []; }\nexport async function insertMentionNotifications() { return { inserted: 0 }; }`),
  "@/lib/messages/channel-access": dataModule(
    `export async function ensureMember() { return { ok: true, isOrgChannel: false, orgId: null, accepted_at: "2026-12-02T00:00:00Z", cleared_at: null, kind: null, eventId: null }; }\n` +
    `export function isChannelMessageMediaKey() { return false; }\nexport function messageMediaProxyUrl(c, m) { return "/m/" + c + "/" + m; }`),
  "@/lib/push/dispatch": dataModule(`export function enqueueMessagePush() { ${G}.pushed += 1; }\nexport function kickPushDrain() {}`),
  "@/lib/moderation/access": dataModule(`export async function requireCanPublish() { return null; }\nexport function contentBlockedResponse() { return { status: 400, body: {} }; }`),
  "@/lib/moderation/text-filter": dataModule(`export function checkText() { return { ok: true }; }`),
  "@/lib/rate-limit": dataModule(
    `export async function rateLimit() { return { allowed: true }; }\n` +
    `export function tooManyRequests(r, error, code) { return { status: 429, body: { ok: false, error, code }, retryAfterSec: r.retryAfterSec }; }`),
  "@/lib/safety/pair-block": dataModule(`export async function dmSendBlocked() { return { ok: true, blocked: false }; }`),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try { return nextResolve(specifier, context); } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

type Res = { status: number; body: Record<string, unknown> };
const route = (await import(new URL("app/api/me/threads/%5Bid%5D/messages/route.ts", SRC_ROOT).href)) as {
  POST: (r: Request, c: unknown) => Promise<Res>;
};
const { REFUSAL_SENTENCES } = (await import("../chat/types.ts" as string)) as typeof import("../chat/types");

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const CH = "cccccccc-0000-4000-8000-000000000001";
const ctx = { params: Promise.resolve({ id: CH }) };

type World = { cookie: unknown; inserts: number; pushed: number };
const s: World = { cookie: null, inserts: 0, pushed: 0 };
(globalThis as unknown as { __s: World }).__s = s;

/** The sender's own client: every insert into messages answers `refusal`. */
function senderWhoseInsertIs(refusal: { code: string; message: string }) {
  s.inserts = 0;
  s.pushed = 0;
  s.cookie = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "update", "in"]) b[m] = () => b;
      b.insert = () => {
        if (table === "messages") s.inserts += 1;
        return { select: () => ({ single: async () => ({ data: null, error: refusal }) }) };
      };
      return b;
    },
  };
}
const send = (body: unknown) => new Request("http://x/", { method: "POST", body: JSON.stringify(body) });

test("the first text to someone who has since turned requests off: 403 chat_unavailable, its plain sentence, sent once", async (t) => {
  t.mock.method(console, "error", () => {});
  senderWhoseInsertIs({ code: "P0001", message: "chat_unavailable" });
  const res = await route.POST(send({ content: "hi, saw your profile" }), ctx);
  assert.deepEqual(res, {
    status: 403,
    body: { ok: false, error: "You can't message this person right now.", code: "chat_unavailable" },
  });
  assert.equal(res.body.error, REFUSAL_SENTENCES.chat_unavailable);
  assert.equal(s.inserts, 1, "never sent again as something less");
  assert.equal(s.pushed, 0, "nothing pushed");
});

test("the other request refusals keep their own status and sentence", async (t) => {
  t.mock.method(console, "error", () => {});
  for (const [code, status] of [
    ["request_one_text", 409],
    ["request_text_only", 409],
  ] as const) {
    senderWhoseInsertIs({ code: "P0001", message: code });
    const res = await route.POST(send({ content: "hello again" }), ctx);
    assert.deepEqual(res, { status, body: { ok: false, error: REFUSAL_SENTENCES[code], code } }, code);
    assert.equal(s.inserts, 1, code);
  }
  senderWhoseInsertIs({ code: "P0001", message: "new_chat_limit" });
  const limit = await route.POST(send({ content: "hello" }), ctx);
  assert.equal(limit.status, 429);
  assert.equal(limit.body.code, "new_chat_limit");
});

test("a refusal the route doesn't know stays a 500, never a 403", async (t) => {
  t.mock.method(console, "error", () => {});
  senderWhoseInsertIs({ code: "P0001", message: "something_else" });
  const res = await route.POST(send({ content: "hi" }), ctx);
  assert.equal(res.status, 500);
});

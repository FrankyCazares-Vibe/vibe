/**
 * The Club log lines the post routes write (Dec 7, 2026; design ROUND4.md):
 *   POST   /api/orgs/[slug]/posts  -> post_posted
 *   PATCH  /api/posts/[id]         -> none: the database writes post_edited
 *   DELETE /api/posts/[id]         -> none: the database writes post_deleted
 *
 * PATCH and DELETE write on the viewer's own client, which a session can also
 * do straight through the API; so those two lines are written by triggers in
 * 20261207120000_club_log.sql (club_log_post_edited / club_log_post_deleted),
 * and a route-side line would be a second one. What it proves: POST writes its
 * line only after the insert really happened, with the post's id and never
 * its words; PATCH and DELETE write none and answer as before.
 *
 * Run with:
 *   node --test src/lib/posts/post-club-log-routes.test.ts
 *
 * It lives here, not next to the routes: `node --test` reads its arguments as
 * globs, and `[id]` never matches (the post-read-route.test.ts placement).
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
if (typeof registerHooks !== "function") throw new Error("post-club-log-routes.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse extends Response {\n" +
      "  static json(body, init = {}) { return new NextResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } }); }\n" +
      "}",
  ),
  "@/lib/supabase/server": dataModule("export async function createSupabaseServerClient() { return globalThis.__cl.client('cookie'); }"),
  "@/lib/supabase/service": dataModule(
    "export function createSupabaseServiceClient() { return globalThis.__cl.client('service'); }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/club-log/record": dataModule(
    "export async function recordClubLog(service, entry) { const w = globalThis.__cl; w.log.push('clubLog:' + entry.kind); w.clubLog.push(entry); return true; }",
  ),
  "@/lib/moderation/access": dataModule(
    "export function contentBlockedResponse() { return new Response('{}', { status: 422 }); }\n" +
      "export async function requireCanPublish() { return null; }\n" +
      "export async function requireNotRestricted() { return null; }",
  ),
  "@/lib/moderation/text-filter": dataModule("export function checkText() { return { ok: true }; }"),
  "@/lib/mentions": dataModule(
    "export function extractMentionHandles() { return []; }\n" +
      "export async function insertMentionNotifications() { return { inserted: 0 }; }\n" +
      "export async function resolveMentionedUserIds() { return []; }",
  ),
  "@/lib/orgs/following": dataModule(
    "export async function loadOrgRole() { const w = globalThis.__cl; w.log.push('role'); return { ok: true, role: w.role }; }",
  ),
  "@/lib/orgs/hidden-org-access": dataModule("export async function orgContentAccessAsService() { return { allowed: true, hidden: false }; }"),
  "@/lib/posts/delete-media-store": dataModule("export async function purgeDeletedPostMedia() { globalThis.__cl.log.push('purge'); }"),
  "@/lib/posts/honest-views": dataModule("export async function loadHonestViewRows() { return []; }"),
  "@/lib/posts/post-tag-filter": dataModule("export function firstBlockedPostTag() { return null; }"),
  "@/lib/push/dispatch": dataModule("export function kickPushDrain() {}"),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0, reason: null }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/app/api/admin/images/_lib/removed-picture-store": dataModule("export async function checkRemovedPicture() { return 'clear'; }"),
};
/** The only "@/" modules that load for real. */
const REAL = new Set([
  "@/app/api/admin/images/_lib/removed-picture",
  "@/lib/db/missing-column",
  "@/lib/org-asset-url",
  "@/lib/orgs/hidden-gate",
  "@/lib/orgs/join-state",
  "@/lib/posts/club-voice",
  "@/lib/post-media-url",
  "@/lib/posts/edit",
  "@/lib/posts/engagement-counts",
  "@/lib/posts/viewer-can-delete",
  "@/lib/safety/pair-block",
]);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) {
      if (!REAL.has(specifier)) throw new Error(`post-club-log-routes.test.ts: add a stand-in for ${specifier}`);
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    }
    const parent = (context as { parentURL?: string } | undefined)?.parentURL;
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier) && parent?.startsWith(SRC_ROOT.href)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const postSpecifier = "../../app/api/posts/[id]/route.ts";
const orgPostsSpecifier = "../../app/api/orgs/[slug]/posts/route.ts";
const postRoute = (await import(postSpecifier)) as typeof import("../../app/api/posts/[id]/route");
const orgPosts = (await import(orgPostsSpecifier)) as typeof import("../../app/api/orgs/[slug]/posts/route");

const POST_ID = "bbbbbbbb-0000-4000-8000-000000000001";
const NEW_POST = "bbbbbbbb-0000-4000-8000-000000000002";
const ME = "11111111-0000-4000-8000-000000000001";
const AUTHOR = "22222222-0000-4000-8000-000000000001";
const CLUB = "cccccccc-0000-4000-8000-000000000001";
const WORDS = "Run club meets at the canal tonight";

type Row = Record<string, unknown>;
type Call = [string, ...unknown[]];
type World = {
  /** The caller's role in the club (loadOrgRole and the org route's own read). */
  role?: "owner" | "admin" | "member" | null;
  /** Who wrote the post; a club's post unless `personal`. */
  authorId?: string;
  personal?: boolean;
  /** What the cookie client's delete returns (an RLS refusal is []). */
  deleteRows?: Row[];
  /** The UPDATE found no row (the policy refused it). */
  updateNone?: boolean;
  /** The service insert of a club post fails. */
  insertFails?: boolean;
};

function setup(w: World = {}) {
  const log: string[] = [];
  const clubLog: Row[] = [];
  const post: Row = {
    id: POST_ID,
    user_id: w.authorId ?? ME,
    org_id: w.personal ? null : CLUB,
    type: "post",
    status: "published",
    content: WORDS,
    tags: [],
    media_url: null,
    media_thumbnail_url: null,
    created_at: "2026-12-06T20:00:00Z",
    edited_at: null,
    removed_at: null,
  };
  const answer = (who: string, table: string, calls: Call[]): { data: unknown; error: unknown } => {
    const first = calls[0]?.[0];
    if (table === "posts" && first === "insert") {
      log.push("post:insert");
      if (w.insertFails) return { data: null, error: { code: "XX000", message: "boom" } };
      return { data: { ...(calls[0][1] as Row), id: NEW_POST, created_at: "2026-12-07T20:00:00Z" }, error: null };
    }
    if (table === "posts" && first === "delete") {
      log.push("post:delete");
      return { data: w.deleteRows ?? [{ id: POST_ID }], error: null };
    }
    if (table === "posts" && first === "update") {
      log.push("post:update");
      return { data: w.updateNone ? null : { ...post, ...(calls[0][1] as Row) }, error: null };
    }
    if (table === "posts") return { data: post, error: null };
    if (table === "orgs") return { data: { id: CLUB, hidden_at: null }, error: null };
    if (table === "org_members") return { data: w.role ? { role: w.role } : null, error: null };
    throw new Error(`unexpected ${who} ${String(first)} on ${table}`);
  };
  const chain = (who: string, table: string) => {
    const calls: Call[] = [];
    const settle = () => Promise.resolve(answer(who, table, calls));
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "insert", "update", "delete", "in", "abortSignal"]) {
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
  const client = (who: string) => ({
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from: (table: string) => chain(who, table),
  });
  (globalThis as unknown as { __cl: unknown }).__cl = {
    log,
    clubLog,
    role: w.role === undefined ? "admin" : w.role,
    client,
  };
  return { log, clubLog };
}

const ctx = { params: Promise.resolve({ id: POST_ID }) };
const del = () => postRoute.DELETE(new Request("http://vibe.test/", { method: "DELETE" }), ctx);
const edit = (content: string) =>
  postRoute.PATCH(new Request("http://vibe.test/", { method: "PATCH", body: JSON.stringify({ content }) }), ctx);
const clubPost = (content: string) =>
  orgPosts.POST(new Request("http://vibe.test/", { method: "POST", body: JSON.stringify({ content }) }), {
    params: Promise.resolve({ slug: "canalrun" }),
  });
const line = (kind: string, subjectId = POST_ID) => [{ orgId: CLUB, actorId: ME, kind, subjectId }];
/** No entry ever carries a post's words. */
const noWords = (entries: Row[]) => assert.equal(JSON.stringify(entries).includes("canal"), false);

// ── POST /api/orgs/[slug]/posts ─────────────────────────────────────────────

test("club POST: 'posted to the page' after the insert, with the new post's id only", async () => {
  const { log, clubLog } = setup({ role: "admin" });
  const res = await clubPost(WORDS);
  assert.equal(res.status, 201, await res.clone().text());
  assert.deepEqual(log, ["post:insert", "clubLog:post_posted"]);
  assert.deepEqual(clubLog, line("post_posted", NEW_POST));
  noWords(clubLog);
});

test("club POST: a failed insert or a member who isn't an officer writes no line", async () => {
  const failed = setup({ role: "owner", insertFails: true });
  assert.equal((await clubPost(WORDS)).status, 500);
  assert.deepEqual(failed.clubLog, []);
  const member = setup({ role: "member" });
  assert.equal((await clubPost(WORDS)).status, 403);
  assert.deepEqual(member.clubLog, []);
});

// ── PATCH /api/posts/[id] ───────────────────────────────────────────────────

test("PATCH: the route writes no line (the database does), whatever the edit", async () => {
  const changed = setup({ role: "owner" });
  const res = await edit("Run club moved to the bridge");
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(changed.log, ["role", "post:update"]);
  assert.deepEqual(changed.clubLog, []);
  const same = setup({ role: "owner" });
  assert.equal((await edit(WORDS)).status, 200);
  assert.deepEqual(same.clubLog, []);
  const personal = setup({ personal: true });
  assert.equal((await edit("New words")).status, 200);
  assert.deepEqual(personal.clubLog, []);
  const refused = setup({ role: "admin", updateNone: true });
  assert.equal((await edit("New words")).status, 404);
  assert.deepEqual(refused.clubLog, []);
});

// ── DELETE /api/posts/[id] ──────────────────────────────────────────────────

test("DELETE: the route writes no line (the database does) and reads no extra role; same answer", async () => {
  const other = setup({ role: "admin", authorId: AUTHOR });
  assert.equal((await del()).status, 200);
  assert.deepEqual(other.log, ["role", "post:delete", "purge"]);
  assert.deepEqual(other.clubLog, []);
  const own = setup({ role: "owner" });
  assert.equal((await del()).status, 200);
  assert.deepEqual(own.log, ["post:delete", "purge"]);
  assert.deepEqual(own.clubLog, []);
  const exOfficer = setup({ role: "member" });
  const res = await del();
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual(exOfficer.clubLog, []);
  const personal = setup({ personal: true });
  assert.equal((await del()).status, 200);
  assert.deepEqual(personal.clubLog, []);
  assert.equal(personal.log.includes("role"), false, "a personal post never asks for a club role");
  const refused = setup({ role: "admin", deleteRows: [] });
  assert.equal((await del()).status, 404);
  assert.deepEqual(refused.clubLog, []);
});

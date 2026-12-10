/**
 * POST /api/posts/[id]/repost tells the post's author (Dec 9, 2026), driven
 * end to end against fakes:
 *   - a new repost writes ONE `repost` notice to the author, through
 *     insertNotice, with the reposter as actor and the post;
 *   - never for your own post;
 *   - never across a block (the post gate's 404 comes first: no upsert, no
 *     notice);
 *   - at most one per post per reposter: a notice already there writes
 *     nothing (a second POST, or a repost after an un-repost);
 *   - two racing POSTs (a double tap): only the one whose insert made the
 *     row tells the author; the other (23505) edits the comment, no notice;
 *   - a failed read writes nothing and the repost still answers 200;
 *   - PATCH (a quote edit) and DELETE never write a notice.
 *
 * Run with:
 *   node --test src/lib/posts/repost-notice-route.test.ts
 *
 * WHY THE RESOLVE HOOK (as reposters-route.test.ts): the route imports
 * "next/server", both Supabase clients and the limiter; each resolves to a
 * small data: module that reads its fake from globalThis. insertNotice is a
 * stand-in that records what it was asked to write. It lives here, not next
 * to the route: `node --test` reads its arguments as globs, and `[id]` never
 * matches.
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
if (typeof registerHooks !== "function") throw new Error("repost-notice-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse extends Response {\n" +
      "  static json(body, init = {}) { return new NextResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } }); }\n" +
      "}",
  ),
  "@/lib/supabase/server": dataModule("export async function createSupabaseServerClient() { return globalThis.__rn.client('cookie'); }"),
  "@/lib/supabase/service": dataModule(
    "export function createSupabaseServiceClient() { return globalThis.__rn.client('service'); }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0, reason: null }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": dataModule(
    "export const requireCanPublish = async () => null;\n" +
      "export const contentBlockedResponse = () => Response.json({ ok: false }, { status: 400 });",
  ),
  "@/lib/moderation/text-filter": dataModule("export const checkText = () => ({ ok: true });"),
  "@/lib/orgs/hidden-org-access": dataModule("export const postAccessForCaller = async () => ({ ok: true });"),
  "@/lib/safety/pair-block": dataModule("export const loadPairBlock = async () => ({ ok: true, blocked: globalThis.__rn.blocked });"),
  "@/lib/push/dispatch": dataModule("export function kickPushDrain() {}"),
  "@/lib/notify/insert-notice": dataModule(
    "export async function insertNotice(n, opts) { globalThis.__rn.notices.push({ n, service: !!opts?.service }); return { ok: true, inserted: 1, skipped: 0 }; }",
  ),
};
const REAL = new Set(["@/lib/limits/budgets", "@/lib/pgrest"]);
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) {
      if (!REAL.has(specifier)) throw new Error(`repost-notice-route.test.ts: add a stand-in for ${specifier}`);
      return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const ME = "11111111-1111-4111-8111-111111111111";
const AUTHOR = "22222222-2222-4222-8222-222222222222";
const POST = "33333333-3333-4333-8333-333333333333";

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
type World = {
  author: string | null;
  blocked: boolean;
  seen: Answer;
  servicePost: Answer | null;
  /** What the repost row's insert answers (a racing POST: 23505). */
  insertError: Answer["error"];
  notices: { n: Record<string, unknown>; service: boolean }[];
  writes: string[];
  client: (label: string) => unknown;
};

function fakeClient(world: World, label: string) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from(table: string) {
      const q: Record<string, unknown> = {};
      let wrote = "";
      for (const m of ["select", "eq", "in", "limit"]) q[m] = () => q;
      for (const m of ["upsert", "update", "delete", "insert"]) {
        q[m] = () => {
          world.writes.push(`${label}:${table}:${m}`);
          wrote = m;
          return q;
        };
      }
      q.maybeSingle = async () => {
        if (table === "posts" && label === "service" && world.servicePost) return world.servicePost;
        return { data: world.author ? { user_id: world.author } : null, error: null };
      };
      q.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
        Promise.resolve(
          table === "notifications"
            ? world.seen
            : table === "post_reposts" && wrote === "insert"
              ? { data: null, error: world.insertError }
              : { data: [], error: null },
        ).then(ok, bad);
      return q;
    },
  };
}

function install(over: Partial<World> = {}): World {
  const world: World = {
    author: AUTHOR,
    blocked: false,
    seen: { data: [], error: null },
    servicePost: null,
    insertError: null,
    notices: [],
    writes: [],
    client: (label) => fakeClient(world, label),
    ...over,
  };
  (globalThis as Record<string, unknown>).__rn = world;
  return world;
}

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
const routeSpecifier = "../../app/api/posts/[id]/repost/route.ts";
const route = (await import(routeSpecifier)) as Record<"POST" | "PATCH" | "DELETE", Handler>;

async function call(method: "POST" | "PATCH" | "DELETE", body: unknown = {}): Promise<Response> {
  const req = new Request(`http://localhost/api/posts/${POST}/repost`, {
    method,
    headers: { "content-type": "application/json" },
    body: method === "DELETE" ? undefined : JSON.stringify(body),
  });
  return route[method](req, { params: Promise.resolve({ id: POST }) });
}

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const err = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = err;
  }
}

test("a new repost writes one repost notice to the author", async () => {
  const world = install();
  const res = await call("POST");
  assert.equal(res.status, 200);
  assert.deepEqual(world.notices, [{ n: { userId: AUTHOR, type: "repost", actorId: ME, postId: POST }, service: true }]);
});

test("your own post: no notice", async () => {
  const world = install({ author: ME });
  assert.equal((await call("POST")).status, 200);
  assert.equal(world.notices.length, 0);
});

test("across a block: 404 before the repost, and no notice", async () => {
  const world = install({ blocked: true });
  assert.equal((await call("POST")).status, 404);
  assert.equal(world.notices.length, 0);
  assert.ok(!world.writes.some((w) => w.includes("post_reposts")));
});

test("at most one per post per reposter: a notice already there writes nothing", async () => {
  const world = install({ seen: { data: [{ id: "n1" }], error: null } });
  assert.equal((await call("POST", { comment: "again" })).status, 200);
  assert.equal(world.notices.length, 0);
});

test("a failed read writes nothing, and the repost still answers 200", async () => {
  const a = install({ seen: { data: null, error: { code: "XX000" } } });
  assert.equal((await quietly(() => call("POST"))).status, 200);
  assert.equal(a.notices.length, 0);
  const b = install({ servicePost: { data: null, error: { code: "XX000" } } });
  assert.equal((await quietly(() => call("POST"))).status, 200);
  assert.equal(b.notices.length, 0);
});

test("a quote edit (PATCH) and an un-repost (DELETE) never write a notice", async () => {
  const world = install();
  assert.equal((await call("PATCH", { comment: "edited" })).status, 200);
  assert.equal((await call("DELETE")).status, 200);
  assert.equal(world.notices.length, 0);
});

test("a racing second POST (the row already there, 23505) edits the comment and writes no notice", async () => {
  const world = install({ insertError: { code: "23505", message: "duplicate key value violates unique constraint" } });
  assert.equal((await call("POST", { comment: "again" })).status, 200);
  assert.equal(world.notices.length, 0);
  assert.deepEqual(
    world.writes.filter((w) => w.includes("post_reposts")),
    ["cookie:post_reposts:insert", "cookie:post_reposts:update"],
  );
});

test("a new repost is a plain insert (no upsert), so the primary key decides the race", async () => {
  const world = install();
  assert.equal((await call("POST")).status, 200);
  assert.deepEqual(world.writes.filter((w) => w.includes("post_reposts")), ["cookie:post_reposts:insert"]);
  assert.equal(world.notices.length, 1);
});

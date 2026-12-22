/**
 * GET /api/me/posts/[id]/viewers on a club's post (design call d, Dec 16,
 * 2026), run for real on an in-memory stand-in: every current owner / admin
 * of the club, and the officer who wrote it, get how many people viewed it
 * and never who, whatever Vibe+ says. A person's post is unchanged.
 *
 * Run with:
 *   node --test src/lib/metrics/post-viewers-club-route.test.ts
 *
 * It lives here, not next to the route: `node --test` reads its arguments as
 * globs, and `[id]` never matches (post-read-route.test.ts says the same).
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("post-viewers-club-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__pv";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse extends Response {\n" +
      "  static json(body, init = {}) { return new NextResponse(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json' } }); }\n" +
      "}",
  ),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${W}.client('cookie'); }`),
  "@/lib/supabase/service": dataModule(
    `export function createSupabaseServiceClient() { return ${W}.client('service'); }\n` +
      `export function isSupabaseServiceConfigured() { return true; }`,
  ),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/premium/require-plus": dataModule(`export async function hasPlus(id) { ${W}.log.push('plus'); return ${W}.plus.includes(id); }`),
  "@/lib/safety/hidden-users": dataModule(`export async function loadHiddenUsers() { return { ok: true, hidden: { ids: [] } }; }`),
  "@/lib/connections/queries": dataModule(
    `export async function hydrateUserCards(_s, _me, ids) { ${W}.log.push('names'); return ids.map((id) => ({ id, name: 'Person', handle: 'p' + id.slice(-2) })); }`,
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    const parent = (context as { parentURL?: string } | undefined)?.parentURL;
    if (/^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier) && parent?.startsWith(SRC_ROOT.href)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const routeSpecifier = "../../app/api/me/posts/[id]/viewers/route.ts";
const { GET } = (await import(routeSpecifier)) as typeof import("../../app/api/me/posts/[id]/viewers/route");

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AUTHOR = uuid(1); // the officer who pressed Post
const OFFICER = uuid(2); // another admin of the club
const OWNER = uuid(3);
const MEMBER = uuid(4);
const STRANGER = uuid(5);
const MAYA = uuid(6);
const SAM = uuid(7);
const CLUB = uuid(10);
const CLUB_POST = uuid(20);
const OWN_POST = uuid(21);

type Row = Record<string, unknown>;
type World = { me: string; plus: string[]; log: string[]; failRoles?: boolean; client: (who: string) => unknown };

function setup(me: string, opts: { plus?: string[]; failRoles?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    posts: [
      { id: CLUB_POST, user_id: AUTHOR, org_id: CLUB },
      { id: OWN_POST, user_id: AUTHOR, org_id: null },
    ],
    org_members: [
      { org_id: CLUB, user_id: AUTHOR, role: "admin" },
      { org_id: CLUB, user_id: OFFICER, role: "admin" },
      { org_id: CLUB, user_id: OWNER, role: "owner" },
      { org_id: CLUB, user_id: MEMBER, role: "member" },
    ],
    // Maya twice (two days), Sam once, and the author's own look.
    post_views: [
      { post_id: CLUB_POST, user_id: MAYA, viewed_on: "2026-12-14" },
      { post_id: CLUB_POST, user_id: MAYA, viewed_on: "2026-12-15" },
      { post_id: CLUB_POST, user_id: SAM, viewed_on: "2026-12-15" },
      { post_id: CLUB_POST, user_id: AUTHOR, viewed_on: "2026-12-15" },
      { post_id: OWN_POST, user_id: SAM, viewed_on: "2026-12-15" },
    ],
  };
  const w: World = { me, plus: opts.plus ?? [], log: [], failRoles: opts.failRoles, client: () => null };
  const chain = (who: string, table: string) => {
    // service_role has no grant on event_checkins: a fake that answered would hide a broken read.
    if (table === "event_checkins" && who === "service") throw new Error("service role read of event_checkins");
    const filters: ((r: Row) => boolean)[] = [];
    let from = 0;
    let to = Infinity;
    const run = () => {
      w.log.push(`${who}:${table}`);
      if (table === "org_members" && w.failRoles) return { data: null, error: { message: "boom" } };
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return { data: rows.slice(from, to + 1), error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b),
      order: () => b,
      range: (f: number, t: number) => ((from = f), (to = t), b),
      maybeSingle: async () => {
        const r = run();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
    };
    return b;
  };
  w.client = (who: string) => ({
    auth: { getUser: async () => ({ data: { user: { id: me } }, error: null }) },
    from: (table: string) => chain(who, table),
  });
  (globalThis as unknown as { __pv: World }).__pv = w;
  return w;
}

const get = async (postId: string) => {
  const res = await GET(new Request(`http://vibe.test/api/me/posts/${postId}/viewers`), { params: Promise.resolve({ id: postId }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};

test("an officer who didn't write the club's post gets the total, and no names", async () => {
  const w = setup(OFFICER);
  const { status, body } = await get(CLUB_POST);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, premium: false, viewer_identities: "club", club_post: true, total: 2 });
  assert.ok(!w.log.includes("names"), "no name is ever read");
  assert.ok(!w.log.includes("cookie:post_views"), "the ledger is read with the service role only");
});

test("the club's owner gets the same number", async () => {
  setup(OWNER);
  const { status, body } = await get(CLUB_POST);
  assert.equal(status, 200);
  assert.equal(body.total, 2);
  assert.equal("users" in body, false);
});

test("the officer who wrote it, with Vibe+, still gets no names", async () => {
  const w = setup(AUTHOR, { plus: [AUTHOR] });
  const { status, body } = await get(CLUB_POST);
  assert.equal(status, 200);
  assert.equal(body.club_post, true);
  assert.equal(body.total, 2, "the author's own look is not counted");
  assert.equal("users" in body, false);
  assert.ok(!w.log.includes("names"));
  assert.ok(!w.log.includes("plus"), "Vibe+ isn't even asked on a club's post");
});

test("another officer with Vibe+ gets no names either", async () => {
  const w = setup(OFFICER, { plus: [OFFICER] });
  const { body } = await get(CLUB_POST);
  assert.equal("users" in body, false);
  assert.ok(!JSON.stringify(body).includes(MAYA));
  assert.ok(!w.log.includes("names"));
});

test("a plain member and a stranger get the same 404 as a missing post, and the ledger is never read", async () => {
  for (const who of [MEMBER, STRANGER]) {
    const w = setup(who);
    const { status } = await get(CLUB_POST);
    assert.equal(status, 404);
    assert.ok(!w.log.includes("service:post_views"));
  }
  setup(OFFICER);
  assert.equal((await get(uuid(99))).status, 404);
});

test("a club roster that can't be read is a 500, never a guess", async () => {
  const w = setup(OFFICER, { failRoles: true });
  assert.equal((await get(CLUB_POST)).status, 500);
  assert.ok(!w.log.includes("service:post_views"));
});

test("a person's post is unchanged: free author gets the locked total", async () => {
  setup(AUTHOR);
  const { status, body } = await get(OWN_POST);
  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, premium: false, viewer_identities: "locked", total: 1 });
});

test("a person's post is unchanged: a Vibe+ author gets names", async () => {
  setup(AUTHOR, { plus: [AUTHOR] });
  const { body } = await get(OWN_POST);
  assert.equal(body.premium, true);
  assert.equal(body.viewer_identities, "visible");
  assert.deepEqual((body.users as { id: string }[]).map((u) => u.id), [SAM]);
});

test("a person's post is unchanged: a club officer who isn't its author gets 404", async () => {
  const w = setup(OFFICER, { plus: [OFFICER] });
  assert.equal((await get(OWN_POST)).status, 404);
  assert.ok(!w.log.includes("service:org_members"), "no club roster is read for a person's post");
});

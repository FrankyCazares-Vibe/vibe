/**
 * GET /api/posts/[id]: `viewer_manages_club_post` (design call d, Dec 16,
 * 2026). The "Who saw this" entry on a club's post shows for its author and
 * for every CURRENT owner / admin of the club, and for nobody else; a
 * person's post never sets it. A roster that can't be read is false.
 *
 * Run with:
 *   node --test src/lib/posts/post-read-manages-club.test.ts
 *
 * Same resolve-hook harness as post-read-route.test.ts, trimmed to what this
 * flag needs; `loadOrgRole` reads the roster set up per test.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("post-read-manages-club.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__pm";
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
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/moderation/access": dataModule(
    "export function contentBlockedResponse() { throw new Error('not in GET'); }\n" +
      "export async function requireCanPublish() { return null; }\n" +
      "export async function requireNotRestricted() { return null; }",
  ),
  "@/lib/club-log/record": dataModule("export async function recordClubLog() { throw new Error('not in GET'); }"),
  "@/lib/moderation/text-filter": dataModule("export function checkText() { return { ok: true }; }"),
  "@/lib/mentions": dataModule(
    "export function extractMentionHandles() { return []; }\n" +
      "export async function insertMentionNotifications() {}\n" +
      "export async function resolveMentionedUserIds() { return []; }",
  ),
  "@/lib/orgs/following": dataModule(
    `export async function loadOrgRole(_s, _org, userId) { ${W}.log.push('role'); ` +
      `if (${W}.failRoles) return { ok: false, error: 'boom' }; return { ok: true, role: ${W}.roles[userId] ?? null }; }`,
  ),
  "@/lib/orgs/hidden-org-access": dataModule("export async function orgContentAccessAsService() { return { allowed: true, hidden: false }; }"),
  "@/lib/posts/delete-media-store": dataModule("export async function purgeDeletedPostMedia() {}"),
  "@/lib/posts/honest-views": dataModule("export async function loadHonestViewRows() { return []; }"),
  "@/lib/posts/post-tag-filter": dataModule("export function firstBlockedPostTag() { return null; }"),
  "@/lib/push/dispatch": dataModule("export function kickPushDrain() {}"),
  "@/lib/rate-limit": dataModule(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0, reason: null }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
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

const routeSpecifier = "../../app/api/posts/[id]/route.ts";
const { GET } = (await import(routeSpecifier)) as typeof import("../../app/api/posts/[id]/route");

const POST = "bbbbbbbb-0000-4000-8000-000000000002";
const AUTHOR = "22222222-0000-4000-8000-000000000002";
const ADMIN = "33333333-0000-4000-8000-000000000002";
const OWNER = "44444444-0000-4000-8000-000000000002";
const MEMBER = "55555555-0000-4000-8000-000000000002";
const STRANGER = "66666666-0000-4000-8000-000000000002";
const CLUB = "cccccccc-0000-4000-8000-000000000002";

type Row = Record<string, unknown>;

function setup(me: string, opts: { club: boolean; failRoles?: boolean }) {
  const w = {
    log: [] as string[],
    failRoles: opts.failRoles === true,
    roles: { [AUTHOR]: "admin", [ADMIN]: "admin", [OWNER]: "owner", [MEMBER]: "member" } as Record<string, string>,
    client: (() => null) as (who: string) => unknown,
  };
  const tables: Record<string, Row[]> = {
    posts: [
      {
        id: POST, user_id: AUTHOR, org_id: opts.club ? CLUB : null, type: "post", content: "Bake sale Friday",
        tags: [], media_url: null, media_thumbnail_url: null, view_count: 0, created_at: "2026-12-16T12:00:00Z",
        edited_at: null, removed_at: null, removed_reason: null, author: { id: AUTHOR, name: "Maya", handle: "maya" },
      },
    ],
    orgs: [{ id: CLUB, handle: "bakeclub", name: "Bake Club", logo_url: null, verified: false }],
  };
  const chain = (who: string, table: string) => {
    // service_role has no grant on event_checkins: a fake that answered would hide a broken read.
    if (table === "event_checkins" && who === "service") throw new Error("service role read of event_checkins");
    const filters: ((r: Row) => boolean)[] = [];
    let head = false;
    const b: Record<string, unknown> = {};
    b.select = (_c: string, o?: { head?: boolean }) => ((head = o?.head === true), b);
    b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
    b.neq = (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b);
    b.is = () => b;
    b.or = () => b;
    const run = () => {
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      return head ? { data: null, error: null, count: rows.length } : { data: rows, error: null, count: null };
    };
    b.maybeSingle = async () => ({ data: run().data?.[0] ?? null, error: null });
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad);
    return b;
  };
  w.client = (who: string) => ({
    auth: { getUser: async () => ({ data: { user: { id: me } }, error: null }) },
    from: (table: string) => chain(who, table),
    rpc: async (_n: string, a: { p_post_ids: string[] }) => ({
      data: a.p_post_ids.map((id) => ({ post_id: id, like_count: 0, repost_count: 0 })),
      error: null,
    }),
  });
  (globalThis as unknown as { __pm: typeof w }).__pm = w;
  return w;
}

const flag = async () => {
  const res = await GET(new Request(`http://vibe.test/api/posts/${POST}`), { params: Promise.resolve({ id: POST }) });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { viewer_manages_club_post?: unknown };
  return body.viewer_manages_club_post;
};

test("a club's post: its author, an admin and the owner manage it", async () => {
  for (const me of [AUTHOR, ADMIN, OWNER]) {
    setup(me, { club: true });
    assert.equal(await flag(), true, me);
  }
});

test("a club's post: a plain member and a stranger don't", async () => {
  for (const me of [MEMBER, STRANGER]) {
    setup(me, { club: true });
    assert.equal(await flag(), false, me);
  }
});

test("a club roster that can't be read is false, never a guess, and the post still opens", async () => {
  setup(ADMIN, { club: true, failRoles: true });
  assert.equal(await flag(), false);
});

test("a person's post never sets it, for its author or an officer of any club, and reads no roster for it", async () => {
  for (const me of [AUTHOR, ADMIN]) {
    const w = setup(me, { club: false });
    assert.equal(await flag(), false, me);
    assert.ok(!w.log.includes("role"), "no club roster is read for a person's post");
  }
});

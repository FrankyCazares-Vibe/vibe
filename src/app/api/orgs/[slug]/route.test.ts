/**
 * DELETE /api/orgs/[slug] (the owner's "Delete club") against a fake service
 * client, every branch: signed out, not the owner, a hidden club, and B7
 * (Dec 9): a club with an event that hasn't ended and has people going or
 * maybe is refused with 409 until the event is cancelled; an ended event, a
 * "no", or only the owner's own RSVP doesn't stop it. A failed read deletes
 * nothing. No live database.
 *
 * Run with (the brackets are a glob, so escape the first one):
 *   node --test 'src/app/api/orgs/[[]slug]/route.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__cd";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub(
    `export async function rateLimit() { return { allowed: ${W}.allow, retryAfterSec: 60 }; }\n` +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      `export async function requireNotRestricted() { return ${W}.restricted ? Response.json({ ok: false, code: 'account_restricted' }, { status: 403 }) : null; }\n` +
      "export function contentBlockedResponse(field) { return Response.json({ ok: false, field }, { status: 422 }); }",
  ),
  "@/lib/orgs/membership": stub("export async function loadViewerOrgContext() { return null; }"),
  "@/lib/posts/delete-media-store": stub(
    `export async function purgeDeletedClubMedia(service, orgId, gone) { ${W}.purged.push({ orgId, gone: gone.map((p) => p.id) }); return {}; }`,
  ),
  "@/lib/safety/hidden-users": stub("export async function loadHiddenUsers() { return { ok: true, hidden: { ids: [] } }; }"),
  "@/app/api/admin/images/_lib/removed-picture-store": stub("export async function checkRemovedPicture() { return 'ok'; }"),
  "@/lib/iu/community-scope": stub("export function campusScopeError() { return null; }"),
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

const OWNER = "aaaaaaaa-0000-4000-8000-000000000001";
const MEMBER = "bbbbbbbb-0000-4000-8000-000000000002";
const GUEST = "cccccccc-0000-4000-8000-000000000003";
const ORG = "dddddddd-0000-4000-8000-000000000004";
const EVENT = "eeeeeeee-0000-4000-8000-000000000005";
const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type Filter = (row: Row) => boolean;

/**
 * An in-memory PostgREST stand-in: select / delete with eq, neq, gt, in, is
 * and limit; `count: "exact", head: true` answers a count. `fail` names a
 * "table:select" or "table:delete" that answers an error instead.
 */
function fakeClient(user: string | null, tables: Tables, fail: Set<string>, log: string[]) {
  const query = (table: string) => {
    const filters: Filter[] = [];
    let op = "select";
    let head = false;
    let max = Infinity;
    const b: Record<string, unknown> = {};
    b.select = (_cols?: string, opts?: { head?: boolean }) => ((head = !!opts?.head), b);
    b.delete = () => ((op = "delete"), b);
    b.eq = (c: string, v: unknown) => (filters.push((r) => r[c] === v), b);
    b.neq = (c: string, v: unknown) => (filters.push((r) => r[c] !== v), b);
    b.gt = (c: string, v: string) => (filters.push((r) => String(r[c]) > v), b);
    b.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b);
    b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
    b.limit = (n: number) => ((max = n), b);
    const run = () => {
      log.push(`${table}:${op}`);
      if (fail.has(`${table}:${op}`)) return { data: null, error: { code: "XX000", message: "boom" }, count: null };
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (op === "delete") {
        tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r));
        if (table === "orgs") {
          // The cascade: the club's posts (not a moderator-removed one) and events.
          const ids = new Set(rows.map((r) => r.id));
          tables.posts = (tables.posts ?? []).filter((p) => !ids.has(p.org_id) || p.removed_at !== null);
          tables.events = (tables.events ?? []).filter((e) => !ids.has(e.org_id));
        }
        return { data: rows, error: null };
      }
      const data = rows.slice(0, max);
      return { data: head ? null : data, error: null, count: data.length };
    };
    b.maybeSingle = async () => {
      const r = run();
      return { ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data };
    };
    b.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad);
    return b;
  };
  return {
    auth: { getUser: async () => ({ data: { user: user ? { id: user } : null }, error: null }) },
    from: query,
  };
}

type Opts = {
  user?: string | null;
  hidden?: boolean;
  events?: Row[];
  rsvps?: Row[];
  fail?: string[];
  allow?: boolean;
  restricted?: boolean;
};

function world(opts: Opts = {}) {
  const tables: Tables = {
    orgs: [{ id: ORG, handle: "chess", name: "Chess", owner_id: OWNER, hidden_at: opts.hidden ? "2026-12-01T00:00:00Z" : null }],
    org_members: [
      { org_id: ORG, user_id: OWNER, role: "owner" },
      { org_id: ORG, user_id: MEMBER, role: "member" },
    ],
    events: opts.events ?? [],
    rsvps: opts.rsvps ?? [],
    posts: [
      { id: "p1", org_id: ORG, user_id: OWNER, media_url: null, media_thumbnail_url: null, removed_at: null },
      { id: "p2", org_id: ORG, user_id: OWNER, media_url: null, media_thumbnail_url: null, removed_at: "2026-11-01T00:00:00Z" },
    ],
  };
  const log: string[] = [];
  const purged: { orgId: string; gone: string[] }[] = [];
  const user = opts.user === undefined ? OWNER : opts.user;
  (globalThis as unknown as { __cd: unknown }).__cd = {
    client: fakeClient(user, tables, new Set(opts.fail ?? []), log),
    allow: opts.allow ?? true,
    restricted: opts.restricted ?? false,
    purged,
  };
  return { tables, log, purged, clubLeft: () => tables.orgs.some((o) => o.id === ORG) };
}

const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as typeof import("./route");
const del = async () => {
  const res = await route.DELETE(new Request("http://x/api/orgs/chess", { method: "DELETE" }), {
    params: Promise.resolve({ slug: "chess" }),
  });
  return { status: res.status, body: (await res.json()) as { ok: boolean; code?: string; error?: string } };
};
const upcoming = (ms = 24 * HOUR) => ({ id: EVENT, org_id: ORG, starts_at: at(ms), ends_at: at(ms + 2 * HOUR) });

test("signed out is 401 and nothing is read", async () => {
  const w = world({ user: null });
  assert.equal((await del()).status, 401);
  assert.deepEqual(w.log, []);
});

test("the shared budget refuses with 429 before any read", async () => {
  const w = world({ allow: false });
  assert.equal((await del()).status, 429);
  assert.deepEqual(w.log, []);
});

test("a member who isn't the owner hears owner only; the club stays", async () => {
  const w = world({ user: MEMBER });
  const { status, body } = await del();
  assert.equal(status, 403);
  assert.equal(body.code, "owner_only");
  assert.ok(w.clubLeft());
});

test("a hidden club can't be deleted by its owner, and nothing is read past it", async () => {
  const w = world({ hidden: true, events: [upcoming()], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] });
  const { status, body } = await del();
  assert.equal(status, 403);
  assert.equal(body.code, "club_hidden");
  assert.ok(w.clubLeft());
  assert.ok(!w.log.includes("events:select"));
});

test("B7: an upcoming event with someone going is a 409 with the plain line, and nothing is deleted", async () => {
  const w = world({ events: [upcoming()], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "upcoming_event_has_people");
  assert.equal(body.error, "This club has an upcoming event people are going to. Cancel the event first, so they hear about it.");
  assert.ok(w.clubLeft());
  assert.equal(w.tables.events.length, 1);
  assert.deepEqual(w.purged, []);
  assert.ok(!w.log.includes("orgs:delete"));
});

test("B7: a maybe counts too (the cancel notice tells maybes), and so does an event under way", async () => {
  world({ events: [upcoming()], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "maybe" }] });
  assert.equal((await del()).status, 409);
  const live = { id: EVENT, org_id: ORG, starts_at: at(-HOUR), ends_at: at(HOUR) };
  world({ events: [live], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] });
  assert.equal((await del()).status, 409);
});

test("B7 doesn't stop it: an ended event, a 'no', the owner's own RSVP, a hidden event, or nobody at all", async () => {
  const ended = { id: EVENT, org_id: ORG, starts_at: at(-5 * HOUR), ends_at: at(-HOUR) };
  const cases: Opts[] = [
    { events: [ended], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
    { events: [upcoming()], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "no" }] },
    { events: [upcoming()], rsvps: [{ event_id: EVENT, user_id: OWNER, status: "going" }] },
    { events: [upcoming()], rsvps: [] },
    // A hidden event (the club deleted it after check-ins) can't be cancelled, so it never blocks.
    { events: [{ ...upcoming(-HOUR), deleted_at: at(-HOUR) }], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
    {},
  ];
  for (const [i, c] of cases.entries()) {
    const w = world(c);
    const { status, body } = await del();
    assert.equal(status, 200, `case ${i}`);
    assert.equal(body.ok, true, `case ${i}`);
    assert.ok(!w.clubLeft(), `case ${i}`);
  }
});

test("another club's event with people going doesn't stop this one", async () => {
  const other = { id: EVENT, org_id: "ffffffff-0000-4000-8000-000000000006", starts_at: at(HOUR), ends_at: at(2 * HOUR) };
  const w = world({ events: [other], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] });
  assert.equal((await del()).status, 200);
  assert.ok(!w.clubLeft());
});

test("a deleted club's files go for the posts that went, never for a moderator-removed one", async () => {
  const w = world();
  assert.equal((await del()).status, 200);
  assert.deepEqual(w.purged, [{ orgId: ORG, gone: ["p1"] }]);
  assert.deepEqual(w.tables.posts.map((p) => p.id), ["p2"]);
});

test("a club handed over between the check and the delete is the new owner's: it stays, and no file is touched", async () => {
  const w = world();
  const db = (globalThis as unknown as { __cd: { client: { from: (t: string) => unknown } } }).__cd.client;
  const from = db.from;
  db.from = (t) => {
    if (t === "posts") w.tables.orgs[0].owner_id = MEMBER;
    return from(t);
  };
  assert.equal((await del()).body.ok, false);
  assert.ok(w.clubLeft());
  assert.deepEqual(w.purged, []);
});

test("a failed events or RSVP read is 500 and deletes nothing", async () => {
  for (const fail of ["events:select", "rsvps:select"]) {
    const w = world({ fail: [fail], events: [upcoming()], rsvps: [] });
    const { status, body } = await del();
    assert.equal(status, 500, fail);
    assert.equal(body.code, "delete_failed", fail);
    assert.ok(w.clubLeft(), fail);
    assert.ok(!w.log.includes("orgs:delete"), fail);
  }
});

test("a failed delete is 500 and touches no files", async () => {
  const w = world({ fail: ["orgs:delete"] });
  const { status } = await del();
  assert.equal(status, 500);
  assert.deepEqual(w.purged, []);
});

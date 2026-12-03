/**
 * The club turns its link off (or a founder cancels a setup link) while a
 * sign-up's question is open on /c/welcome. A tap then says the link is
 * turned off, not that nothing is waiting, and nothing is joined or made;
 * a no still stops the question. Two locks:
 *   1. clubLinkAskedAbout, which the welcome page's buttons answer about:
 *      the waiting link, or else a link turned off while its question was
 *      open; never a live link, an answered or old place, a used setup link
 *      or another account's place.
 *   2. POST /api/club-links/redeem with no code, run for real on stand-ins.
 *
 * Run with:
 *   node --test src/lib/club-links/turned-off.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("turned-off.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const S = "globalThis.__off";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse { static json(body, init) { const r = new NextResponse(); r.status = (init && init.status) || 200; r.body = body; return r; } }",
  ),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${S}.server; }`),
  "@/lib/supabase/service": dataModule(`export function createSupabaseServiceClient() { return ${S}.service; }`),
  "@/lib/limits/budgets": dataModule("export async function limitFor() { return { allowed: true }; }"),
  "@/lib/rate-limit": dataModule("export function tooManyRequests() { throw new Error('not limited here'); }"),
  "@/lib/moderation/access": dataModule("export async function requireCanPublish() { return null; }"),
  "@/lib/iu/campuses": dataModule(
    [
      `export function isSchoolSystem(v) { return v === "iu" || v === "purdue"; }`,
      `export function allowedCampusId(c) { return c ?? null; }`,
      `export function legacyLabel() { return "IU Indianapolis"; }`,
    ].join("\n"),
  ),
  "@/lib/orgs/join-state": dataModule("export function audienceAllows() { return true; }"),
  "@/lib/orgs/membership": dataModule(
    [
      `export async function admitMember(_s, a) { ${S}.admitted.push(a); return { ok: true, already: false }; }`,
      `export async function loadViewerOrgContext() { return { ok: true, role: null, removed: false, viewer: { school_system: "iu" } }; }`,
    ].join("\n"),
  ),
  "@/lib/orgs/org-blocks": dataModule("export async function loadOrgBlocks() { return { ok: true, blockedByOfficer: false }; }"),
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

type Row = Record<string, unknown>;
type Res = { status: number; body: Row };
const state = globalThis as unknown as { __off: { server: unknown; service: unknown; admitted: Row[] } };
state.__off = { server: null, service: null, admitted: [] };

const storePath = "./store.ts";
const routePath = "../../app/api/club-links/redeem/route.ts";
const { clubLinkAskedAbout } = (await import(storePath)) as typeof import("./store");
const redeem = (await import(routePath)) as { POST: (req: Request) => Promise<Res> };

const USER = "u1";
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

function linkRow(id: string, kind: "setup" | "members", extra: Row = {}): Row {
  return {
    id,
    kind,
    org_id: kind === "members" ? "o1" : null,
    club_name: kind === "setup" ? "Film Lab" : null,
    club_handle: kind === "setup" ? "filmlab" : null,
    checked: false,
    max_signups: kind === "setup" ? 1 : 150,
    expires_at: new Date(Date.now() + 7 * DAY).toISOString(),
    off_at: null,
    used_at: null,
    used_by: null,
    created_by: null,
    created_at: ago(DAY),
    setup_marks: {},
    ...extra,
  };
}

const place = (linkId: string, extra: Row = {}): Row => ({
  id: `p-${linkId}`,
  link_id: linkId,
  user_id: USER,
  claimed_at: ago(DAY),
  joined_at: null,
  dismissed_at: null,
  ...extra,
});

/**
 * The tables both locks read. club_link_pending answers as the database
 * does (an unanswered place on a link not turned off and not used), and
 * club_link_redeem_setup refuses a turned-off link. Every write is noted.
 */
function fakeService(links: Row[], places: Row[]) {
  const writes: string[] = [];
  const tables: Record<string, Row[]> = {
    users: [{ id: USER, school_system: "iu", campus_id: "indianapolis" }],
    orgs: [{ id: "o1", handle: "chess", name: "Chess", verified: true, hidden_at: null, audience: "both" }],
    club_links: links,
    club_link_uses: places,
  };
  const from = (table: string) => {
    let op = "select";
    let patch: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    let order: { col: string; ascending: boolean } | null = null;
    let limit = Infinity;
    const run = () => {
      let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      if (order) {
        const { col, ascending } = order;
        rows = [...rows].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (ascending ? 1 : -1));
      }
      if (op !== "select") writes.push(`${table}.${op}`);
      if (op === "update") rows.forEach((row) => Object.assign(row, patch));
      if (op === "delete") tables[table] = (tables[table] ?? []).filter((row) => !rows.includes(row));
      if (op === "insert") tables[table].push({ ...patch });
      return { data: rows.slice(0, limit).map((row) => ({ ...row })), error: null };
    };
    const chain = {
      select: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      insert: (p: Row) => ((op = "insert"), (patch = p), chain),
      delete: () => ((op = "delete"), chain),
      eq: (col: string, v: unknown) => (filters.push((row) => row[col] === v), chain),
      is: (col: string, v: unknown) => (filters.push((row) => (row[col] ?? null) === v), chain),
      gt: (col: string, v: string) => (filters.push((row) => typeof row[col] === "string" && (row[col] as string) > v), chain),
      order: (col: string, o: { ascending: boolean }) => ((order = { col, ascending: o.ascending }), chain),
      limit: (n: number) => ((limit = n), chain),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      single: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  const rpc = async (name: string, args: Row) => {
    if (name === "club_link_pending") {
      const open = tables.club_link_uses
        .filter((p) => p.user_id === args.p_user && p.joined_at === null && p.dismissed_at === null)
        .map((p) => tables.club_links.find((k) => k.id === p.link_id))
        .find((k) => k && !k.off_at && !k.used_at);
      return { data: open ? { kind: open.kind, link_id: open.id, org_id: open.org_id } : null, error: null };
    }
    if (name === "club_link_redeem_setup") {
      const l = tables.club_links.find((k) => k.id === args.p_link);
      if (l?.off_at) return { data: { ok: false, reason: "off" }, error: null };
      tables.orgs.push({ id: "o2", handle: "filmlab", owner_id: args.p_user });
      writes.push("orgs.insert");
      return { data: { ok: true, handle: "filmlab", org_id: "o2" }, error: null };
    }
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  };
  const service = { from, rpc };
  state.__off.service = service;
  state.__off.admitted = [];
  state.__off.server = { auth: { getUser: async () => ({ data: { user: { id: USER } } }) } };
  return { service: service as never, tables, writes };
}

const post = (body: Row) =>
  redeem.POST(new Request("http://127.0.0.1/api/club-links/redeem", { method: "POST", body: JSON.stringify(body) }));
const TURNED_OFF = "That link has been turned off. Ask the club for a new one.";

// ---- 1. clubLinkAskedAbout -----------------------------------------------------------------

test("the waiting link comes first", async () => {
  const fake = fakeService([linkRow("m1", "members")], [place("m1")]);
  assert.equal((await clubLinkAskedAbout(fake.service, USER))?.id, "m1");
});

test("nothing waiting, but the club turned the link off while the question was open: that link", async () => {
  const fake = fakeService([linkRow("m1", "members", { off_at: ago(60_000) })], [place("m1")]);
  const link = await clubLinkAskedAbout(fake.service, USER);
  assert.equal(link?.id, "m1");
  assert.ok(link?.off_at, "the turned-off link, which the redeem refuses as off");
  assert.deepEqual(fake.writes, [], "the lookup writes nothing");
});

test("a founder cancelled the setup link while its question was open: that link", async () => {
  const fake = fakeService([linkRow("s1", "setup", { off_at: ago(60_000) })], [place("s1")]);
  assert.equal((await clubLinkAskedAbout(fake.service, USER))?.id, "s1");
});

test("never a live link, an answered place, an old place, a used setup link or someone else's place", async () => {
  const off = { off_at: ago(1) };
  const cases: [string, Row[], Row[]][] = [
    ["joined", [linkRow("m1", "members", off)], [place("m1", { joined_at: ago(2) })]],
    ["not now", [linkRow("m1", "members", off)], [place("m1", { dismissed_at: ago(2) })]],
    ["31 days", [linkRow("m1", "members", off)], [place("m1", { claimed_at: ago(31 * DAY) })]],
    ["used", [linkRow("s1", "setup", { ...off, used_at: ago(2) })], [place("s1")]],
    ["another account", [linkRow("m1", "members", off)], [place("m1", { user_id: "u2" })]],
    ["no place", [linkRow("m1", "members", off)], []],
  ];
  for (const [name, links, places] of cases) {
    assert.equal(await clubLinkAskedAbout(fakeService(links, places).service, USER), null, name);
  }
  // A live link club_link_pending doesn't name (say, the account joined the
  // club another way) is never picked up either: only a turned-off one is.
  const live = fakeService([linkRow("m1", "members")], [place("m1")]);
  live.service = { ...(live.service as object), rpc: async () => ({ data: null, error: null }) } as never;
  assert.equal(await clubLinkAskedAbout(live.service, USER), null, "live");
});

// ---- 2. POST /api/club-links/redeem from the welcome page ------------------------------------

test("Join after the club turned its link off while the question was open: the turned-off sentence", async () => {
  const fake = fakeService([linkRow("m1", "members", { off_at: ago(60_000) })], [place("m1")]);
  const res = await post({});
  assert.equal(res.status, 410);
  assert.equal(res.body.code, "link_off");
  assert.equal(res.body.error, TURNED_OFF);
  assert.deepEqual(state.__off.admitted, [], "nobody is made a member");
  assert.deepEqual(fake.writes, []);
});

test("Make me the owner after a founder cancelled the setup link: the turned-off sentence, no club", async () => {
  const fake = fakeService([linkRow("s1", "setup", { off_at: ago(60_000) })], [place("s1")]);
  const res = await post({});
  assert.equal(res.status, 410);
  assert.equal(res.body.code, "link_off");
  assert.equal(res.body.error, TURNED_OFF);
  assert.equal(fake.tables.orgs.length, 1, "no club made");
  assert.deepEqual(fake.writes, []);
});

test("Not now on a link turned off meanwhile still stops the question", async () => {
  const fake = fakeService([linkRow("m1", "members", { off_at: ago(60_000) })], [place("m1")]);
  const res = await post({ decline: true });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, declined: true });
  assert.equal(typeof fake.tables.club_link_uses[0].dismissed_at, "string");
  assert.deepEqual(state.__off.admitted, []);
});

test("still: a live waiting link joins on the tap, and nothing at all says nothing is waiting", async () => {
  fakeService([linkRow("m1", "members")], [place("m1")]);
  const ok = await post({});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.next, "/orgs/chess");
  assert.equal(state.__off.admitted.length, 1);

  fakeService([linkRow("m1", "members")], []);
  const none = await post({});
  assert.equal(none.status, 404);
  assert.equal(none.body.code, "nothing_waiting");
});

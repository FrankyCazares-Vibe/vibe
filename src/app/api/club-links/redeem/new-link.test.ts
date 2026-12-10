/**
 * The officers tap New link while a sign-up through the old code has "Join
 * <club>?" open on /c/welcome. New link counts that question as answered
 * (renewMembersLinkCode), so nothing is waiting any more. The welcome
 * page's buttons then answer as for a turned-off link: Join says the link
 * was turned off and joins nothing, and Not now succeeds (the page goes on
 * to Campus) and writes nothing. Before, both said nothing was waiting and
 * the page stayed put.
 *
 * POST /api/club-links/redeem with no code, run for real (the route, the
 * real store and New link) on a small in-memory stand-in for the database.
 *
 * Also D8 (Dec 10, 2026): a setup link makes an owner only for an account
 * with a confirmed school email; the route's check and the database's own
 * refusal both answer 403 school_email_required.
 *
 * Run with:
 *   node --test 'src/app/api/club-links/redeem/new-link.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("new-link.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const S = "globalThis.__renewed";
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
const state = globalThis as unknown as { __renewed: { server: unknown; service: unknown; admitted: Row[] } };
state.__renewed = { server: null, service: null, admitted: [] };

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const storePath = "../../../../lib/club-links/store.ts";
const routePath = "./route.ts";
const { renewMembersLinkCode, setMembersLinkOff } = (await import(storePath)) as typeof import("../../../../lib/club-links/store");
const redeem = (await import(routePath)) as { POST: (req: Request) => Promise<Res> };

const USER = "u1";
const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const TURNED_OFF = "That link has been turned off. Ask the club for a new one.";

function membersLink(extra: Row = {}): Row {
  return {
    id: "m1",
    kind: "members",
    org_id: "o1",
    club_name: null,
    club_handle: null,
    checked: false,
    max_signups: 150,
    expires_at: new Date(Date.now() + 7 * DAY).toISOString(),
    off_at: null,
    used_at: null,
    used_by: null,
    created_by: null,
    created_at: ago(3 * DAY),
    updated_at: ago(3 * DAY),
    code: "OLDCODE",
    code_hash: "old-hash",
    ...extra,
  };
}

/** This account's place on the link: its sign-up came through it a day ago, unanswered. */
const place = (extra: Row = {}): Row => ({
  id: "p1",
  link_id: "m1",
  user_id: USER,
  claimed_at: ago(DAY),
  joined_at: null,
  dismissed_at: null,
  ...extra,
});

/**
 * The tables the route, the store and New link touch. club_link_pending
 * answers as the database does: an unanswered place on a link not turned
 * off. `failReads` makes reads of one table fail. Every write is noted.
 */
function fakeService(
  links: Row[],
  places: Row[],
  opts: { failReads?: string; users?: Row[]; setupRpc?: () => { data: unknown; error: unknown } } = {},
) {
  const writes: string[] = [];
  const tables: Record<string, Row[]> = {
    orgs: [{ id: "o1", handle: "chess", name: "Chess", verified: true, hidden_at: null, audience: "both" }],
    club_links: links,
    club_link_uses: places,
    users: opts.users ?? [],
  };
  const rpcCalls: string[] = [];
  const from = (table: string) => {
    let op = "select";
    let patch: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    let order: { col: string; ascending: boolean } | null = null;
    let limit = Infinity;
    const run = () => {
      if (op === "select" && opts.failReads === table) return { data: null, error: { message: "boom" } };
      let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      if (order) {
        const { col, ascending } = order;
        rows = [...rows].sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (ascending ? 1 : -1));
      }
      if (op !== "select") writes.push(`${table}.${op}`);
      if (op === "update") rows.forEach((row) => Object.assign(row, patch));
      if (op === "insert") tables[table].push({ ...patch });
      return { data: rows.slice(0, limit).map((row) => ({ ...row })), error: null };
    };
    const chain = {
      select: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      insert: (p: Row) => ((op = "insert"), (patch = p), chain),
      eq: (col: string, v: unknown) => (filters.push((row) => row[col] === v), chain),
      is: (col: string, v: unknown) => (filters.push((row) => (row[col] ?? null) === v), chain),
      gt: (col: string, v: string) => (filters.push((row) => typeof row[col] === "string" && Date.parse(row[col] as string) > Date.parse(v)), chain),
      order: (col: string, o: { ascending: boolean }) => ((order = { col, ascending: o.ascending }), chain),
      limit: (n: number) => ((limit = n), chain),
      maybeSingle: async () => {
        const r = run();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = run();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  const rpc = async (name: string, args: Row) => {
    rpcCalls.push(name);
    if (name === "club_link_redeem_setup" && opts.setupRpc) return opts.setupRpc();
    if (name !== "club_link_pending") return { data: null, error: { message: `unexpected rpc ${name}` } };
    const open = tables.club_link_uses
      .filter((p) => p.user_id === args.p_user && p.joined_at === null && p.dismissed_at === null)
      .map((p) => tables.club_links.find((k) => k.id === p.link_id))
      .find((k) => k && !k.off_at && !k.used_at);
    return { data: open ? { kind: open.kind, link_id: open.id, org_id: open.org_id } : null, error: null };
  };
  const service = { from, rpc };
  state.__renewed.service = service;
  state.__renewed.admitted = [];
  state.__renewed.server = { auth: { getUser: async () => ({ data: { user: { id: USER } } }) } };
  return { service: service as never, tables, writes, rpcCalls };
}

const post = (body: Row) =>
  redeem.POST(new Request("http://127.0.0.1/api/club-links/redeem", { method: "POST", body: JSON.stringify(body) }));

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const quiet = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = quiet;
  }
};

test("Join after New link answered the open question: the turned-off sentence, and nobody joins", async () => {
  const fake = fakeService([membersLink()], [place()]);
  assert.equal(await renewMembersLinkCode(fake.service, "o1"), true);
  assert.equal(typeof fake.tables.club_link_uses[0].dismissed_at, "string", "New link answered the place");
  fake.writes.length = 0;

  const res = await post({});
  assert.equal(res.status, 410);
  assert.equal(res.body.code, "link_off");
  assert.equal(res.body.error, TURNED_OFF);
  assert.deepEqual(state.__renewed.admitted, [], "nobody is made a member");
  assert.deepEqual(fake.writes, [], "Join writes nothing");
});

test("Not now after New link answered the open question: it succeeds and writes nothing", async () => {
  const fake = fakeService([membersLink()], [place()]);
  assert.equal(await renewMembersLinkCode(fake.service, "o1"), true);
  const answeredAt = fake.tables.club_link_uses[0].dismissed_at;
  fake.writes.length = 0;

  const res = await post({ decline: true });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, declined: true });
  assert.deepEqual(fake.writes, []);
  assert.equal(fake.tables.club_link_uses[0].dismissed_at, answeredAt, "the place is left as New link answered it");
  assert.deepEqual(state.__renewed.admitted, []);
});

test("a second change after New link (New link again, off, on) still answers the same way", async () => {
  for (const after of ["new", "off", "on"] as const) {
    const fake = fakeService([membersLink()], [place()]);
    assert.equal(await renewMembersLinkCode(fake.service, "o1"), true);
    // A moment later, so the link's last change is after New link's.
    await new Promise((r) => setTimeout(r, 5));
    if (after === "new") assert.equal(await renewMembersLinkCode(fake.service, "o1"), true);
    else assert.equal(await setMembersLinkOff(fake.service, "o1", after === "off"), true);

    const join = await post({});
    assert.equal(join.status, 410, after);
    assert.equal(join.body.error, TURNED_OFF, after);
    const no = await post({ decline: true });
    assert.deepEqual(no.body, { ok: true, declined: true }, after);
    assert.deepEqual(state.__renewed.admitted, [], after);
  }
});

test("still: their own Not now, with no change to the link since, means nothing is waiting", async () => {
  fakeService([membersLink()], [place({ dismissed_at: ago(60_000) })]);
  for (const body of [{}, { decline: true }]) {
    const res = await post(body);
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "nothing_waiting");
  }
});

test("never for a joined place, an old place, a setup link or another account's place", async () => {
  const changed = { updated_at: ago(60_000) };
  const answered = { dismissed_at: ago(60_000) };
  const cases: [string, Row[], Row[]][] = [
    ["joined", [membersLink(changed)], [place({ ...answered, joined_at: ago(120_000) })]],
    ["31 days", [membersLink(changed)], [place({ ...answered, claimed_at: ago(31 * DAY) })]],
    ["setup", [membersLink({ ...changed, kind: "setup", org_id: null })], [place(answered)]],
    ["another account", [membersLink(changed)], [place({ ...answered, user_id: "u2" })]],
    ["no place", [membersLink(changed)], []],
  ];
  for (const [name, links, places] of cases) {
    fakeService(links, places);
    const res = await post({});
    assert.equal(res.status, 404, name);
    assert.equal(res.body.code, "nothing_waiting", name);
  }
});

test("if the places can't be read, nothing is waiting, as before", async () => {
  fakeService([membersLink({ updated_at: ago(60_000) })], [place({ dismissed_at: ago(60_000) })], { failReads: "club_link_uses" });
  const res = await quietly(() => post({}));
  assert.equal(res.status, 404);
  assert.equal(res.body.code, "nothing_waiting");
});

test("still: a live waiting link joins on the tap", async () => {
  fakeService([membersLink()], [place()]);
  const ok = await post({});
  assert.equal(ok.status, 200);
  assert.equal(ok.body.next, "/orgs/chess");
  assert.equal(state.__renewed.admitted.length, 1);
});

// ── D8: a setup link makes an owner, and owners confirm a school email ───────

const setupLink = (extra: Row = {}): Row =>
  membersLink({ id: "s1", kind: "setup", org_id: null, club_name: "Chess", club_handle: "chess", ...extra });
const setupPlace = () => place({ id: "p2", link_id: "s1" });
const SELF_WORDS = "Confirm your school email to run a club. We'll send a code to your school email.";
const madeIt = () => ({ data: { ok: true, handle: "chess", org_id: "o9", already: false }, error: null });

test("D8: a live setup link and a join-first account: 403 school_email_required with the confirm link, nothing made", async () => {
  for (const users of [[{ id: USER, school_verified: false, open_access: true }], []]) {
    const fake = fakeService([setupLink()], [setupPlace()], { users, setupRpc: madeIt });
    const res = await post({});
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, {
      ok: false,
      code: "school_email_required",
      error: SELF_WORDS,
      href: "/auth/school-email",
      link: "Confirm my school email",
    });
    assert.equal(fake.rpcCalls.includes("club_link_redeem_setup"), false, "refused before the database is asked");
  }
});

test("D8: a confirmed account makes its club as before", async () => {
  const users = [{ id: USER, school_verified: true, school_system: "iu", campus_id: "iu-indy" }];
  fakeService([setupLink()], [setupPlace()], { users, setupRpc: madeIt });
  const res = await post({});
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, "setup");
  assert.equal(res.body.handle, "chess");
});

test("D8: the database's own refusal reads as the same 403, not 'something went wrong'", async () => {
  // Confirmed for the route's read, then not by the time the database asks
  // (the trigger in 20261210150000): club_link_redeem_setup fails.
  const users: Row[] = [{ id: USER, school_verified: true, school_system: "iu", campus_id: "iu-indy" }];
  const fake = fakeService([setupLink()], [setupPlace()], {
    users,
    setupRpc: () => {
      users[0].school_verified = false;
      return { data: null, error: { code: "P0001", message: "[vibe:officer_needs_school_email] confirm a school email" } };
    },
  });
  const res = await quietly(() => post({}));
  assert.equal(res.status, 403);
  assert.equal(res.body.code, "school_email_required");
  assert.equal(fake.rpcCalls.includes("club_link_redeem_setup"), true);
});

test("D8: any other setup failure from a confirmed account stays 'failed'", async () => {
  const users = [{ id: USER, school_verified: true, school_system: "iu", campus_id: "iu-indy" }];
  fakeService([setupLink()], [setupPlace()], { users, setupRpc: () => ({ data: null, error: { message: "down" } }) });
  const res = await quietly(() => post({}));
  assert.equal(res.status, 500);
  assert.equal(res.body.code, "failed");
});

test("D8: a members' link never asks about the school email", async () => {
  const fake = fakeService([membersLink()], [place()], { users: [{ id: USER, school_verified: false }] });
  const res = await post({});
  assert.equal(res.status, 200);
  assert.equal(res.body.kind, "members");
  assert.equal(fake.rpcCalls.includes("club_link_redeem_setup"), false);
});

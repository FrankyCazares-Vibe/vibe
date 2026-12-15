/**
 * GET, POST and DELETE /api/orgs/[slug]/handover, and POST .../accept, run
 * for real on an in-memory stand-in (Dec 14, 2026): who sees an offer, who
 * can make one, who can end one, and what each word of the database's
 * `org_handover_accept` becomes. What that function itself decides is checked
 * in SQL (scripts/sql/event-updates-handover-check.sql).
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/handover/route.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__ho";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(`export function createSupabaseServiceClient() { return ${W}.client; }`),
  "@/lib/rate-limit": stub("export function tooManyRequests() { return new Response('{}', { status: 429 }); }"),
  "@/lib/limits/budgets": stub(`export async function limitFor(name) { ${W}.limits.push(name); return { allowed: true, retryAfterSec: 0 }; }`),
  "@/lib/moderation/access": stub(
    `export async function requireNotRestricted() { return ${W}.restricted ? Response.json({ ok: false, code: "account_restricted" }, { status: 403 }) : null; }`,
  ),
  "@/lib/orgs/handover-notices": stub(
    `export async function sendHandoverNotice(service, n) { ${W}.notices.push([n.kind, n.orgId, n.toUserId, n.actorId]); }\n` +
      `export async function dropHandoverOffer(service, n) { ${W}.notices.push(["drop", n.orgId, n.userId]); }`,
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (STUBS[specifier]) return { url: STUBS[specifier], format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const uuid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = uuid(1);
const OFFICER = uuid(2);
const OTHER_OFFICER = uuid(3);
const MEMBER = uuid(4);
const STRANGER = uuid(5);
const ORG = uuid(10);
const OFFER = uuid(20);
const NEW_OFFER = uuid(21);
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

type Row = Record<string, unknown>;
type DbErr = { code: string; message?: string };
type World = {
  user: string | null;
  tables: Record<string, Row[]>;
  /** "table:op" or "rpc" → the error it answers. */
  fail: Record<string, DbErr>;
  word: unknown;
  rpc: unknown[];
  notices: unknown[][];
  limits: string[];
  restricted: boolean;
  client: unknown;
};

/** Enough PostgREST for these routes; the insert keeps the one-offer-per-club key. */
function query(w: World, table: string) {
  const tests: ((r: Row) => boolean)[] = [];
  let op = "select";
  let added: Row = {};
  const run = (): { data: Row[] | null; error: DbErr | null } => {
    const error = w.fail[`${table}:${op}`];
    if (error) return { data: null, error };
    const all = (w.tables[table] ??= []);
    if (op === "insert") {
      if (all.some((r) => r.org_id === added.org_id)) return { data: null, error: { code: "23505" } };
      const row = { id: NEW_OFFER, expires_at: inDays(7), ...added };
      all.push(row);
      return { data: [row], error: null };
    }
    const hit = all.filter((r) => tests.every((t) => t(r)));
    if (op === "delete") w.tables[table] = all.filter((r) => !hit.includes(r));
    return { data: hit, error: null };
  };
  const one = async () => {
    const r = run();
    return { data: r.data?.[0] ?? null, error: r.error };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    delete: () => ((op = "delete"), b),
    insert: (row: Row) => ((op = "insert"), (added = row), b),
    eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
    gt: (c: string, v: string) => (tests.push((r) => String(r[c]) > v), b),
    lte: (c: string, v: string) => (tests.push((r) => String(r[c]) <= v), b),
    or: (f: string) => {
      const parts = f.split(",").map((p) => p.split(".eq."));
      tests.push((r) => parts.some(([c, v]) => r[c] === v));
      return b;
    },
    maybeSingle: one,
    single: one,
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, bad),
  };
  return b;
}

type Setup = Partial<Pick<World, "user" | "fail" | "word" | "restricted">> & { hidden?: boolean; offer?: Row | null; unconfirmed?: string[] };
const offerRow = (over: Row = {}): Row => ({ id: OFFER, org_id: ORG, from_user: OWNER, to_user: OFFICER, expires_at: inDays(5), ...over });

function world(s: Setup = {}): World {
  const person = (id: string, name: string, handle: string) => ({ id, name, handle, school_verified: !(s.unconfirmed ?? []).includes(id) });
  const w: World = {
    user: s.user === undefined ? OWNER : s.user,
    tables: {
      orgs: [{ id: ORG, handle: "chess", owner_id: OWNER, hidden_at: s.hidden ? inDays(-1) : null }],
      org_members: [[OWNER, "owner"], [OFFICER, "admin"], [OTHER_OFFICER, "admin"], [MEMBER, "member"]].map(([user_id, role]) => ({ org_id: ORG, user_id, role })),
      users: [person(OWNER, "Pat Owner", "pat"), person(OFFICER, "Sam Officer", "sam"), person(OTHER_OFFICER, "Lee Officer", "lee"), person(MEMBER, "Max", "max")],
      org_handovers: s.offer ? [s.offer] : [],
    },
    fail: s.fail ?? {},
    word: s.word ?? "accepted",
    rpc: [],
    notices: [],
    limits: [],
    restricted: s.restricted ?? false,
    client: null,
  };
  w.client = {
    auth: { getUser: async () => ({ data: { user: w.user ? { id: w.user } : null }, error: null }) },
    from: (table: string) => query(w, table),
    rpc: async (name: string, args: unknown) => {
      w.rpc.push([name, args]);
      return w.fail.rpc ? { data: null, error: w.fail.rpc } : { data: w.word, error: null };
    },
  };
  (globalThis as unknown as { __ho: World }).__ho = w;
  return w;
}

/** Specifiers in variables, so the type checker leaves the `.ts` paths alone. */
const file = (path: string): string => path;
const route = (await import(file("./route.ts"))) as typeof import("./route");
const acceptRoute = (await import(file("./accept/route.ts"))) as typeof import("./accept/route");
const params = { params: Promise.resolve({ slug: "chess" }) };
const answer = async (res: Response) => ({ status: res.status, body: (await res.json()) as Record<string, unknown> });
const req = (method: string, body?: unknown) =>
  new Request("http://x/", { method, body: body === undefined ? undefined : JSON.stringify(body) });
const get = async () => answer(await route.GET(req("GET"), params));
const ask = async (user_id: unknown = OFFICER) => answer(await route.POST(req("POST", { user_id }), params));
const end = async (offer_id: unknown = OFFER) => answer(await route.DELETE(req("DELETE", { offer_id }), params));
const accept = async (offer_id: unknown = OFFER) => answer(await acceptRoute.POST(req("POST", { offer_id }), params));
const code = (r: { status: number; body: Record<string, unknown> }) => [r.status, r.body.code];

test("GET: the owner sees who they asked, the officer sees who asked; nobody else sees an offer", async () => {
  const offer = offerRow();
  world({ offer });
  const mine = await get();
  assert.deepEqual(mine.body, {
    ok: true,
    available: true,
    handover: { id: OFFER, side: "owner", person: { id: OFFICER, name: "Sam Officer", handle: "sam" }, expires_at: offer.expires_at },
  });
  world({ offer, user: OFFICER });
  assert.deepEqual((await get()).body.handover, { id: OFFER, side: "officer", person: { id: OWNER, name: "Pat Owner", handle: "pat" }, expires_at: offer.expires_at });
  for (const user of [OTHER_OFFICER, MEMBER, STRANGER]) {
    world({ offer, user });
    assert.deepEqual((await get()).body, { ok: true, available: true, handover: null }, user);
  }
});

test("GET: null once it ran out; available false before the migration; signed out 401; a hidden club 404 to a stranger", async () => {
  world({ offer: offerRow({ expires_at: inDays(-1) }) });
  assert.equal((await get()).body.handover, null);
  for (const missing of ["42P01", "PGRST205"]) {
    world({ fail: { "org_handovers:select": { code: missing } } });
    assert.deepEqual(await get(), { status: 200, body: { ok: true, available: false, handover: null } });
  }
  world({ fail: { "org_handovers:select": { code: "XX000" } } });
  assert.deepEqual(code(await get()), [500, "failed"]);
  world({ user: null });
  assert.equal((await get()).status, 401);
  world({ user: STRANGER, hidden: true });
  assert.deepEqual(code(await get()), [404, "not_found"]);
});

test("POST: the owner asks an officer: one offer, one notice to them, nothing else moves", async () => {
  const w = world();
  const { status, body } = await ask();
  assert.equal(status, 200);
  assert.equal((body.handover as Row).id, NEW_OFFER);
  assert.equal((body.handover as Row).side, "owner");
  assert.deepEqual(w.notices, [["offer", ORG, OFFICER, OWNER]]);
  assert.deepEqual(w.limits, ["orgOfficer"]);
  assert.equal(w.tables.orgs[0].owner_id, OWNER);
  // The same ask again (a lost answer): the same offer, and no second notice.
  assert.equal(((await ask()).body.handover as Row).id, NEW_OFFER);
  assert.equal(w.notices.length, 1);
  // Someone else while one is open: refused.
  assert.deepEqual(code(await ask(OTHER_OFFICER)), [409, "handover_pending"]);
  assert.equal(w.tables.org_handovers.length, 1);
});

test("POST: an offer that ran out makes way (its old notice goes with it, in the database)", async () => {
  const w = world({ offer: offerRow({ expires_at: inDays(-1) }) });
  assert.equal((await ask(OTHER_OFFICER)).status, 200);
  assert.deepEqual(w.tables.org_handovers.map((o) => o.to_user), [OTHER_OFFICER]);
  assert.deepEqual(w.notices, [["offer", ORG, OTHER_OFFICER, OWNER]]);
});

test("POST refusals write nothing and tell nobody", async () => {
  const cases: [string, Setup, unknown, unknown[]][] = [
    ["an officer asks", { user: OFFICER }, OTHER_OFFICER, [403, "owner_only"]],
    ["a stranger asks", { user: STRANGER }, OFFICER, [403, "owner_only"]],
    ["a hidden club", { hidden: true }, OFFICER, [403, "club_hidden"]],
    ["a plain member", {}, MEMBER, [409, "not_officer"]],
    ["not in the club", {}, STRANGER, [409, "not_officer"]],
    ["themselves", {}, OWNER, [409, "not_officer"]],
    ["no confirmed school email", { unconfirmed: [OFFICER] }, OFFICER, [403, "school_email_required"]],
    ["a restricted owner", { restricted: true }, OFFICER, [403, "account_restricted"]],
    ["not an id", {}, "sam", [400, "invalid_body"]],
    ["they left meanwhile", { fail: { "org_handovers:insert": { code: "23503" } } }, OFFICER, [409, "not_officer"]],
    ["the club changed owners meanwhile", { fail: { "org_handovers:insert": { code: "23514", message: "org_handovers: owner_only" } } }, OFFICER, [403, "owner_only"]],
    ["hidden meanwhile", { fail: { "org_handovers:insert": { code: "23514", message: "org_handovers: club_hidden" } } }, OFFICER, [403, "club_hidden"]],
    ["made a member meanwhile", { fail: { "org_handovers:insert": { code: "23514", message: "org_handovers: not_officer" } } }, OFFICER, [409, "not_officer"]],
    ["some other check", { fail: { "org_handovers:insert": { code: "23514", message: "violates check constraint" } } }, OFFICER, [500, "failed"]],
    ["a deadlock", { fail: { "org_handovers:insert": { code: "40P01" } } }, OFFICER, [503, "try_again"]],
    ["before the migration", { fail: { "org_handovers:delete": { code: "PGRST205" } } }, OFFICER, [503, "unavailable"]],
  ];
  for (const [name, setup, who, expected] of cases) {
    const w = world(setup);
    const res = await ask(who);
    assert.deepEqual(code(res), expected, name);
    assert.deepEqual(w.tables.org_handovers, [], name);
    assert.deepEqual(w.notices, [], name);
    assert.equal(res.body.href, undefined, `${name}: only they can confirm, so no link`);
  }
});

test("POST: owning it by owner_id alone, or by role alone, isn't enough", async () => {
  const w = world();
  w.tables.orgs[0].owner_id = MEMBER;
  assert.deepEqual(code(await ask()), [403, "owner_only"]);
  const v = world({ user: OFFICER });
  v.tables.orgs[0].owner_id = OFFICER;
  assert.deepEqual(code(await ask(OTHER_OFFICER)), [403, "owner_only"]);
});

test("DELETE: the owner calls it off (nobody is told), the officer says no thanks (the owner is told)", async () => {
  const called = world({ offer: offerRow() });
  assert.deepEqual(await end(), { status: 200, body: { ok: true } });
  assert.deepEqual(called.tables.org_handovers, []);
  assert.deepEqual(called.notices, [], "the offer's notice goes with the offer, in the database");
  assert.deepEqual(code(await end()), [409, "handover_gone"]);

  const declined = world({ offer: offerRow(), user: OFFICER });
  assert.equal((await end()).status, 200);
  assert.deepEqual(declined.notices, [["declined", ORG, OWNER, OFFICER]]);

  const hidden = world({ offer: offerRow(), hidden: true });
  assert.equal((await end()).status, 200, "a hidden club's offer can still be called off");
  assert.deepEqual(hidden.tables.org_handovers, []);
});

test("DELETE: somebody else's offer, or an old screen's id, ends nothing", async () => {
  for (const [user, id] of [[OTHER_OFFICER, OFFER], [MEMBER, OFFER], [STRANGER, OFFER], [OWNER, NEW_OFFER]]) {
    const w = world({ offer: offerRow(), user });
    assert.deepEqual(code(await end(id)), [409, "handover_gone"], user);
    assert.equal(w.tables.org_handovers.length, 1, user);
    assert.deepEqual(w.notices, [], user);
  }
});

test("accept: the database is asked with this offer's id, and the old owner is told once", async () => {
  const w = world({ offer: offerRow(), user: OFFICER });
  assert.deepEqual(await accept(), { status: 200, body: { ok: true } });
  assert.deepEqual(w.rpc, [["org_handover_accept", { p_user: OFFICER, p_org: ORG, p_offer: OFFER }]]);
  assert.deepEqual(w.notices, [["done", ORG, OWNER, OFFICER]]);
  const twice = world({ user: OFFICER, word: "already" });
  assert.deepEqual(await accept(), { status: 200, body: { ok: true } });
  assert.deepEqual(twice.notices, [], "a second tap tells nobody");
});

test("accept: every other word is its own refusal, and tells nobody", async () => {
  const cases: [Setup, unknown[], RegExp][] = [
    [{ word: "not_found" }, [404, "not_found"], /Not found/],
    [{ word: "hidden" }, [403, "club_hidden"], /can't change hands right now\.$/],
    [{ word: "gone" }, [409, "handover_gone"], /^This was called off or already answered\.$/],
    [{ word: "expired" }, [409, "handover_expired"], /^This ran out\. Ask the owner to send it again\.$/],
    [{ word: "restricted" }, [403, "restricted"], /Email help@connectvibe\.app\.$/],
    [{ word: "needs_school_email" }, [403, "school_email_required"], /^Confirm your school email to run a club/],
    [{ word: "surprise" }, [500, "failed"], /Try again/],
    [{ word: [] }, [500, "failed"], /Try again/],
    [{ fail: { rpc: { code: "P0001", message: "[vibe:officer_needs_school_email] no" } } }, [403, "school_email_required"], /^Confirm your school email/],
    [{ fail: { rpc: { code: "40P01" } } }, [503, "try_again"], /^Try again\.$/],
    [{ fail: { rpc: { code: "40001" } } }, [503, "try_again"], /^Try again\.$/],
    [{ fail: { rpc: { code: "PGRST202" } } }, [503, "unavailable"], /help@connectvibe\.app/],
    [{ fail: { rpc: { code: "XX000" } } }, [500, "failed"], /Try again/],
  ];
  for (const [setup, expected, words] of cases) {
    const w = world({ user: OFFICER, offer: offerRow(), ...setup });
    const res = await accept();
    assert.deepEqual(code(res), expected, JSON.stringify(setup));
    assert.match(String(res.body.error), words);
    assert.deepEqual(w.notices, []);
    if (expected[1] === "school_email_required") {
      assert.equal(res.body.href, "/auth/school-email?next=%2Forgs%2Fchess%2Ftools%2Fsettings");
    }
  }
});

test("accept: signed out, restricted, a bad id, or a stranger to a hidden club never reach the database's function", async () => {
  for (const [setup, id, status] of [
    [{ user: null }, OFFER, 401],
    [{ user: OFFICER, restricted: true }, OFFER, 403],
    [{ user: OFFICER }, "nope", 400],
    [{ user: STRANGER, hidden: true }, OFFER, 404],
  ] as [Setup, string, number][]) {
    const w = world(setup);
    assert.equal((await accept(id)).status, status);
    assert.deepEqual(w.rpc, []);
  }
});

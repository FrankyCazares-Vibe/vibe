/**
 * New link on the officers' members' link panel (POST action "new"). It has
 * two steps (renewMembersLinkCode): the code changes, then the old code's
 * sign-ups are no longer asked "Join <club>?". When the first worked and the
 * second didn't, the link is there with its new code, so the answer is a
 * 500 that says to try again (a retry finishes it), not "The club has no
 * members' link yet."
 *
 * The route and the real store, on a small in-memory stand-in for the
 * database.
 *
 * Run with:
 *   node --test 'src/app/api/orgs/[[]slug]/members-link/new-link.test.ts'
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("new-link.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../../../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const S = "globalThis.__newlink";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse { static json(body, init) { const r = new NextResponse(); r.status = (init && init.status) || 200; r.body = body; return r; } }",
  ),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${S}.server; }`),
  "@/lib/supabase/service": dataModule(`export function createSupabaseServiceClient() { return ${S}.service; }`),
  "@/lib/auth/site-url": dataModule(`export function getSiteOriginForRequest() { return "http://127.0.0.1:3000"; }`),
  "@/lib/limits/budgets": dataModule("export async function limitFor() { return { allowed: true }; }"),
  "@/lib/rate-limit": dataModule("export function tooManyRequests() { throw new Error('not limited here'); }"),
  "@/lib/moderation/access": dataModule("export async function requireCanPublish() { return null; }"),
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
const state = globalThis as unknown as { __newlink: { server: unknown; service: unknown } };
state.__newlink = { server: null, service: null };

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const routePath = "./route.ts";
const codePath = "../../../../../lib/club-links/code.ts";
const route = (await import(routePath)) as { POST: (req: Request, ctx: { params: Promise<{ slug: string }> }) => Promise<Res> };
const { clubLinkUrl } = (await import(codePath)) as typeof import("../../../../../lib/club-links/code");

const OFFICER = "u-officer";
const DAY = 86_400_000;

/**
 * The club, its owner, its members' link (unless `noLink`) and one sign-up's
 * open place on it. `failWrites` makes writes to one table fail.
 */
function fakeService(opts: { noLink?: boolean; failWrites?: string; ended?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    orgs: [{ id: "o1", handle: "chess", verified: true, hidden_at: null }],
    org_members: [{ org_id: "o1", user_id: OFFICER, role: "owner" }],
    club_links: opts.noLink
      ? []
      : [
          {
            id: "m1",
            kind: "members",
            org_id: "o1",
            code: "AAAABBBBCCCCDDDD",
            code_hash: "old-hash",
            expires_at: new Date(Date.now() + (opts.ended ? -26 : 7) * DAY).toISOString(),
            off_at: null,
            max_signups: 150,
          },
        ],
    club_link_uses: [{ id: "p1", link_id: "m1", user_id: "u-signup", claimed_at: new Date(Date.now() - DAY).toISOString(), joined_at: null, dismissed_at: null }],
  };
  const from = (table: string) => {
    let op = "select";
    let patch: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    let head = false;
    const run = () => {
      if (op !== "select" && opts.failWrites === table) return { data: null, error: { code: "42501", message: "no" }, count: null };
      const rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      if (op === "update") rows.forEach((row) => Object.assign(row, patch));
      return { data: head ? null : rows.map((row) => ({ ...row })), error: null, count: rows.length };
    };
    const chain = {
      select: (_cols?: string, o?: { head?: boolean }) => ((head = o?.head === true), chain),
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      eq: (col: string, v: unknown) => (filters.push((row) => row[col] === v), chain),
      is: (col: string, v: unknown) => (filters.push((row) => (row[col] ?? null) === v), chain),
      not: (col: string, _how: string, v: unknown) => (filters.push((row) => (row[col] ?? null) !== v), chain),
      maybeSingle: async () => {
        const r = run();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  state.__newlink.service = { from };
  state.__newlink.server = { auth: { getUser: async () => ({ data: { user: { id: OFFICER } } }) } };
  return { tables, opts };
}

const newLink = () =>
  route.POST(
    new Request("http://127.0.0.1/api/orgs/chess/members-link", { method: "POST", body: JSON.stringify({ action: "new" }) }),
    { params: Promise.resolve({ slug: "chess" }) },
  );

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const quiet = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = quiet;
  }
};

test("the code changed but the second step failed: 500, try again, not 'no link'", async () => {
  const { tables } = fakeService({ failWrites: "club_link_uses" });
  const res = await quietly(newLink);
  assert.notEqual(tables.club_links[0].code, "AAAABBBBCCCCDDDD", "the first step changed the code");
  assert.equal(tables.club_link_uses[0].dismissed_at, null, "the second step didn't finish");
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { ok: false, code: "renew_unfinished", error: "Couldn't finish making the new link. Try again." });
});

test("a retry finishes it: 200, the new link, and the old code's sign-up is no longer asked", async () => {
  const fake = fakeService({ failWrites: "club_link_uses" });
  await quietly(newLink);
  const half = String(fake.tables.club_links[0].code);
  fake.opts.failWrites = undefined;
  const res = await newLink();
  assert.equal(res.status, 200);
  const code = String(fake.tables.club_links[0].code);
  assert.notEqual(code, half);
  assert.equal(typeof fake.tables.club_link_uses[0].dismissed_at, "string");
  assert.equal((res.body.link as Row).url, clubLinkUrl("http://127.0.0.1:3000", code));
});

test("still: no members' link answers 404 no_link, and New link works first time", async () => {
  fakeService({ noLink: true });
  const none = await newLink();
  assert.equal(none.status, 404);
  assert.equal(none.body.code, "no_link");

  const { tables } = fakeService();
  const ok = await newLink();
  assert.equal(ok.status, 200);
  assert.notEqual(tables.club_links[0].code, "AAAABBBBCCCCDDDD");
  assert.equal(typeof tables.club_link_uses[0].dismissed_at, "string");
});

test("the code couldn't change at all: the answer is as before", async () => {
  const { tables } = fakeService({ failWrites: "club_links" });
  const res = await quietly(newLink);
  assert.equal(tables.club_links[0].code, "AAAABBBBCCCCDDDD");
  assert.equal(res.status, 404);
  assert.equal(res.body.code, "no_link");
});

test("an ended link: New link gives a working link with a fresh 3 weeks (it was a dead end)", async () => {
  const { tables } = fakeService({ ended: true });
  const res = await newLink();
  assert.equal(res.status, 200);
  assert.equal((res.body.link as Row).state, "live");
  const ends = Date.parse(String(tables.club_links[0].expires_at));
  assert.ok(Math.abs(ends - (Date.now() + 21 * DAY)) < 60_000, "ends 21 days from now");
});

test("a live link: New link keeps its end date, so a leaked link can't be kept going", async () => {
  const { tables } = fakeService();
  const before = tables.club_links[0].expires_at;
  const res = await newLink();
  assert.equal(res.status, 200);
  assert.equal(tables.club_links[0].expires_at, before);
});

/**
 * A sign-up a club link let in that walks away from its question ("Set up
 * <club>?" or "Join <club>?") gets back to it, and only to it:
 *   1. clubLinkQuestionPath names the welcome page while the question is
 *      open, and, asked about one link, only when that link is the one
 *      waiting. It asks only: it joins or makes nothing.
 *   2. The link page, opened signed in, sends such an account to the
 *      question before it can say the link has ended or been used up.
 *   3. GET /api/club-links/waiting, which the page after a sign-in asks
 *      (src/lib/auth/post-login.test.ts has that side): the question page
 *      or null, only a path, 401 signed out.
 * Against a small in-memory fake of the service client: no database here.
 *
 * Run with:
 *   node --test src/lib/club-links/walk-away.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("walk-away.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const unused = (name: string) => `export function ${name}() { throw new Error("unused: ${name}"); }`;
const S = "globalThis.__walk";
// Nothing here may join or make a club: redeem.ts's helpers for that throw.
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse { static json(body, init) { const r = new NextResponse(); r.status = (init && init.status) || 200; r.body = body; r.headers = (init && init.headers) || {}; return r; } }",
  ),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${S}.server; }`),
  "@/lib/supabase/service": dataModule(`export function createSupabaseServiceClient() { return ${S}.service; }`),
  "@/lib/iu/campuses": dataModule([unused("allowedCampusId"), unused("isSchoolSystem"), unused("legacyLabel")].join("\n")),
  "@/lib/orgs/join-state": dataModule(unused("audienceAllows")),
  "@/lib/orgs/membership": dataModule([unused("admitMember"), unused("loadViewerOrgContext")].join("\n")),
  "@/lib/orgs/org-blocks": dataModule(unused("loadOrgBlocks")),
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
type Res = { status: number; body: Row; headers: Record<string, string> };
const state = globalThis as unknown as { __walk: { server: unknown; service: unknown } };
state.__walk = { server: null, service: null };

const redeemPath = "./redeem.ts";
const waitingPath = "../../app/api/club-links/waiting/route.ts";
const { CLUB_LINK_WELCOME_PATH, clubLinkQuestionPath } = (await import(redeemPath)) as typeof import("./redeem");
const waiting = (await import(waitingPath)) as { GET: () => Promise<Res> };

const USER = "u1";

/** The links and the club the question reads: a setup link with no club yet, and a checked club's members' link. */
const TABLES: Record<string, Row[]> = {
  club_links: [
    { id: "s1", kind: "setup", org_id: null, club_name: "Film Lab", expires_at: "2099-01-01T00:00:00.000Z", off_at: null, used_at: null },
    { id: "m1", kind: "members", org_id: "o1", club_name: null, expires_at: "2099-01-01T00:00:00.000Z", off_at: null, used_at: null },
  ],
  orgs: [{ id: "o1", name: "Chess", handle: "chess", logo_url: null, verified: true, hidden_at: null }],
};

/**
 * A service client whose club_link_pending answers `pending`; every call is
 * noted. It reads the link and its club (TABLES); any write fails the test.
 */
function fakeService(opts: { pending?: Row | null; pendingError?: boolean }) {
  const calls: string[] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    const chain = {
      select: () => (calls.push(`${table}.select`), chain),
      eq: (col: string, value: unknown) => (filters.push([col, value]), chain),
      maybeSingle: async () => ({
        data: (TABLES[table] ?? []).find((row) => filters.every(([col, value]) => row[col] === value)) ?? null,
        error: null,
      }),
    };
    return chain;
  };
  const rpc = async (name: string) => {
    calls.push(`rpc.${name}`);
    if (name !== "club_link_pending") return { data: null, error: { message: `unexpected rpc ${name}` } };
    if (opts.pendingError) return { data: null, error: { message: "boom" } };
    return { data: opts.pending ?? null, error: null };
  };
  return { service: { from, rpc } as never, calls };
}

const quietly = async <T>(fn: () => Promise<T>): Promise<T> => {
  const quiet = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = quiet;
  }
};

// ---- 1. clubLinkQuestionPath ----------------------------------------------------------

test("a question still open: the welcome page, for that link only", async () => {
  const fake = fakeService({ pending: { kind: "setup", link_id: "s1", org_id: null } });
  assert.equal(CLUB_LINK_WELCOME_PATH, "/c/welcome");
  assert.equal(await clubLinkQuestionPath(fake.service, USER), CLUB_LINK_WELCOME_PATH);
  assert.equal(await clubLinkQuestionPath(fake.service, USER, { linkId: "s1" }), CLUB_LINK_WELCOME_PATH);
  assert.equal(await clubLinkQuestionPath(fake.service, USER, { linkId: "other" }), null, "another link's page stays that link's page");
  assert.deepEqual(new Set(fake.calls), new Set(["rpc.club_link_pending", "club_links.select"]), "it only reads: no join, no write");
});

test("a members' link waiting: the same", async () => {
  const fake = fakeService({ pending: { kind: "members", link_id: "m1", org_id: "o1" } });
  assert.equal(await clubLinkQuestionPath(fake.service, USER, { linkId: "m1" }), CLUB_LINK_WELCOME_PATH);
});

test("nothing waiting, or the lookup fails: null, never an error", async () => {
  assert.equal(await clubLinkQuestionPath(fakeService({}).service, USER), null);
  assert.equal(await clubLinkQuestionPath(fakeService({}).service, USER, { linkId: "s1" }), null);
  assert.equal(await quietly(() => clubLinkQuestionPath(fakeService({ pendingError: true }).service, USER)), null);
  const throws = { rpc: async () => Promise.reject(new Error("offline")) } as never;
  assert.equal(await quietly(() => clubLinkQuestionPath(throws, USER)), null);
});

// ---- 2. The link page, signed in ----------------------------------------------------------

/** The code only: block comments and whole-line `//` comments go. */
const codeOnly = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the link page sends a walked-away account to its question before saying the link has ended", () => {
  const page = codeOnly(readFileSync(new URL("../../app/c/[code]/page.tsx", import.meta.url), "utf8"));
  const signedIn = page.slice(page.indexOf("if (user) {"));
  assert.ok(signedIn.length < page.length, "the page has a signed-in branch");
  const ask = signedIn.search(/const (\w+) = await clubLinkQuestionPath\(service, user\.id, \{ linkId: link\.id \}\);\s*if \(\1\) redirect\(\1\);/);
  const gone = signedIn.indexOf('if (state !== "live") return <Gone');
  assert.ok(ask >= 0, "the signed-in branch asks whether this link's question is open, and goes there");
  assert.ok(gone > ask, "and it asks before an ended or used-up link says so");
  // The question is reached only after the account has finished setting up.
  assert.ok(signedIn.indexOf("await enforceCampusAccess(path)") < ask);
});

// ---- 3. GET /api/club-links/waiting -----------------------------------------------------------

function signedIn(id: string | null) {
  state.__walk.server = { auth: { getUser: async () => ({ data: { user: id ? { id } : null } }) } };
}

test("waiting: a question still open answers the question page, and nothing else", async () => {
  signedIn(USER);
  const fake = fakeService({ pending: { kind: "members", link_id: "m1", org_id: "o1" } });
  state.__walk.service = fake.service;
  const res = await waiting.GET();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, next: "/c/welcome" }, "only a path: no link, no club");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.deepEqual(fake.calls, ["rpc.club_link_pending", "club_links.select", "orgs.select"], "asking only reads: it joins and makes nothing");
});

test("waiting: nothing open answers null, and so does a failed lookup", async () => {
  signedIn(USER);
  state.__walk.service = fakeService({}).service;
  assert.deepEqual((await waiting.GET()).body, { ok: true, next: null });
  state.__walk.service = fakeService({ pendingError: true }).service;
  assert.deepEqual((await quietly(() => waiting.GET())).body, { ok: true, next: null });
});

test("waiting: signed out, 401, and nothing is looked up", async () => {
  signedIn(null);
  const fake = fakeService({ pending: { kind: "members", link_id: "m1", org_id: "o1" } });
  state.__walk.service = fake.service;
  const res = await waiting.GET();
  assert.equal(res.status, 401);
  assert.equal(res.body.ok, false);
  assert.deepEqual(fake.calls, []);
});

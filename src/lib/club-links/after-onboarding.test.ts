/**
 * After onboarding, a sign-up a club link let in is asked on the welcome
 * page, "Join <club>?" or "Set up <club>?", whoever made the account: the
 * quick start (a sign-in ID) or anything else (Privacy Policy, section 11).
 * It is asked until it's answered, for up to 30 days (walk-away.test.ts).
 * Nothing is joined or made until the person taps, and the place the sign-up
 * took stays held, so the tap still works once the link has filled or ended.
 * Against a small in-memory fake of the service client: no database here.
 *
 * Run with:
 *   node --test src/lib/club-links/after-onboarding.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("after-onboarding.test.ts needs Node >= 22.15 (module.registerHooks)");

/** Every call a stub sees, in order, so a test can say nothing was joined. */
type Call = [string, ...unknown[]];
const calls: Call[] = ((globalThis as { __clubLinkCalls?: Call[] }).__clubLinkCalls = []);

const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const note = (name: string, result: string) =>
  `export async function ${name}(...a) { globalThis.__clubLinkCalls.push(["${name}", ...a.slice(1)]); return ${result}; }`;
// Every module redeem.ts has imported, stubbed so it can run without a server:
// the account is allowed to publish, the club lets them in, and each step is
// noted.
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "@/lib/auth/signin-id": dataModule(`export function atSigninIdDomain(e) { return /@signin[.]vibe[.]invalid$/.test(String(e ?? "")); }`),
  "@/lib/moderation/access": dataModule(`export async function requireCanPublish() { return null; }`),
  "@/lib/iu/campuses": dataModule(
    [
      `export function isSchoolSystem(v) { return v === "iu" || v === "purdue"; }`,
      `export function allowedCampusId(c) { return c ?? null; }`,
      `export function legacyLabel() { return "IU Indianapolis"; }`,
    ].join("\n"),
  ),
  "@/lib/orgs/join-state": dataModule(`export function audienceAllows() { return true; }`),
  "@/lib/orgs/membership": dataModule(
    [
      note("admitMember", "{ ok: true, already: false }"),
      `export async function loadViewerOrgContext() { return { ok: true, role: null, removed: false, viewer: { school_system: "iu" } }; }`,
    ].join("\n"),
  ),
  "@/lib/orgs/org-blocks": dataModule(`export async function loadOrgBlocks() { return { ok: true, blockedByOfficer: false }; }`),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, format: "module", shortCircuit: true };
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const redeemPath = "./redeem.ts";
const { CLUB_LINK_WELCOME_PATH, clubLinkNextAfterOnboarding, redeemClubLink } = (await import(redeemPath)) as typeof import("./redeem");

type Row = Record<string, unknown>;

const USER = "u1";
const SIGNIN_ID = "0123456789abcdef0123456789abcdef@signin.vibe.invalid";
const DAY = 86_400_000;

const MEMBERS = {
  id: "m1",
  kind: "members",
  org_id: "o1",
  club_name: null,
  club_handle: null,
  checked: false,
  max_signups: 1,
  expires_at: new Date(Date.now() + 7 * DAY).toISOString(),
  off_at: null,
  used_at: null,
  used_by: null,
  created_by: "officer",
  created_at: new Date().toISOString(),
};
const SETUP = { ...MEMBERS, id: "s1", kind: "setup", org_id: null, club_name: "Chess Club", club_handle: "chessclub" };

/**
 * A service client over the rows these paths read, with the link waiting
 * for the account as club_link_pending answers it. Every rpc and every write
 * is noted.
 */
function fakeService(link: Row, opts: { pendingError?: boolean } = {}) {
  const tables: Record<string, Row[]> = {
    users: [{ id: USER, email: SIGNIN_ID, school_system: "iu", campus_id: "indianapolis" }],
    club_links: [link],
    orgs: [{ id: "o1", handle: "chess", verified: true, hidden_at: null, audience: "both" }],
    club_link_uses: [{ id: "place", link_id: link.id, user_id: USER, claimed_at: new Date().toISOString(), joined_at: null }],
  };
  const from = (table: string) => {
    let op = "select";
    let patch: Row = {};
    const filters: [string, unknown][] = [];
    const run = () => {
      const hit = (tables[table] ?? []).filter((row) => filters.every(([col, value]) => row[col] === value));
      if (op !== "select") {
        calls.push([`${table}.${op}`, patch]);
        if (op === "update") hit.forEach((row) => Object.assign(row, patch));
      }
      return { data: hit.map((row) => ({ ...row })), error: null };
    };
    const chain = {
      select: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      insert: (p: Row) => ((op = "insert"), (patch = p), chain),
      eq: (col: string, value: unknown) => (filters.push([col, value]), chain),
      is: (col: string, value: unknown) => (filters.push([col, value]), chain),
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      single: async () => ({ data: run().data[0] ?? null, error: null }),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return chain;
  };
  const rpc = async (name: string, args: Row) => {
    calls.push([`rpc.${name}`, args]);
    if (name === "club_link_pending") {
      if (opts.pendingError) return { data: null, error: { message: "boom" } };
      return { data: { kind: link.kind, link_id: link.id, org_id: link.org_id }, error: null };
    }
    if (name === "club_link_redeem_setup") return { data: { ok: true, handle: "chessclub", org_id: "o2" }, error: null };
    return { data: null, error: { message: `unexpected rpc ${name}` } };
  };
  return { service: { from, rpc } as never, tables };
}

/** What happened besides asking which link is waiting. */
const actions = () => calls.filter(([name]) => name !== "rpc.club_link_pending");

test("a members' link: onboarding goes to the question, and nobody is made a member", async () => {
  calls.length = 0;
  const fake = fakeService({ ...MEMBERS });
  assert.equal(await clubLinkNextAfterOnboarding(fake.service, USER), CLUB_LINK_WELCOME_PATH);
  assert.equal(CLUB_LINK_WELCOME_PATH, "/c/welcome");
  assert.deepEqual(actions(), [], "no join, no write: the person hasn't tapped Join");
  assert.equal(fake.tables.club_link_uses[0].joined_at, null, "the place is still held, not used");
});

test("a setup link: onboarding goes to the question, and no club is made", async () => {
  calls.length = 0;
  const fake = fakeService({ ...SETUP });
  assert.equal(await clubLinkNextAfterOnboarding(fake.service, USER), CLUB_LINK_WELCOME_PATH);
  assert.deepEqual(actions(), [], "no club, no owner: the person hasn't tapped Make me the owner");
  assert.equal(fake.tables.club_link_uses.length, 1, "the place is still held for the account");
});

test("no link waiting, or the lookup fails: the usual next page, never an error", async () => {
  calls.length = 0;
  const quiet = console.error;
  console.error = () => {};
  try {
    const none = { from: () => ({}), rpc: async () => ({ data: null, error: null }) } as never;
    assert.equal(await clubLinkNextAfterOnboarding(none, USER), null);
    assert.equal(await clubLinkNextAfterOnboarding(fakeService({ ...MEMBERS }, { pendingError: true }).service, USER), null);
  } finally {
    console.error = quiet;
  }
  assert.deepEqual(actions(), []);
});

test("the tap on Join still works when the members' link has filled and ended since", async () => {
  calls.length = 0;
  // One place, taken by this account's sign-up; the link ended a day ago.
  const ended = { ...MEMBERS, max_signups: 1, expires_at: new Date(Date.now() - DAY).toISOString() };
  const fake = fakeService(ended);
  const outcome = await redeemClubLink(fake.service, ended as never, USER, { claimed: true });
  assert.deepEqual(outcome, { ok: true, kind: "members", handle: "chess", already: false });
  assert.deepEqual(
    calls.filter(([name]) => name === "admitMember").map(([, args]) => args),
    [{ orgId: "o1", userId: USER, actorId: USER, via: "invite" }],
  );
  assert.equal(typeof fake.tables.club_link_uses[0].joined_at, "string", "the held place now records the join");
});

test("without the held place, an ended members' link says so", async () => {
  calls.length = 0;
  const ended = { ...MEMBERS, expires_at: new Date(Date.now() - DAY).toISOString() };
  const outcome = await redeemClubLink(fakeService(ended).service, ended as never, USER);
  assert.equal(outcome.ok, false);
  assert.equal(!outcome.ok && outcome.code, "link_expired");
  assert.equal(calls.some(([name]) => name === "admitMember"), false);
});

test("only a tap uses a club link: POST /api/club-links/redeem is the one caller", () => {
  const src = fileURLToPath(new URL("../../", import.meta.url));
  const files = (readdirSync(src, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => `${src}${f}`);
  const callers = files
    .filter((f) => /\bredeemClubLink\(/.test(readFileSync(f, "utf8").replace(/function redeemClubLink\(/g, "")))
    .map((f) => relative(src, f).split("\\").join("/"));
  assert.deepEqual(callers, ["app/api/club-links/redeem/route.ts"]);
});

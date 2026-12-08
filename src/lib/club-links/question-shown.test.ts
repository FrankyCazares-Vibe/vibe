/**
 * The question after a club-link sign-up ("Join <club>?" or "Set up
 * <club>?") is only ever pointed to when /c/welcome would really show it,
 * and New link leaves only the new code's sign-ups with a question. Three
 * locks:
 *   1. loadClubLinkQuestion decides for the welcome page and every way back
 *      to it (clubLinkQuestionPath: the end of onboarding, the link page and
 *      GET /api/club-links/waiting). A members' link whose club is gone,
 *      hidden or not checked shows no question, so nothing points to it;
 *      the place stays held and the question comes back with the club.
 *      Join follows the same rule.
 *   2. The welcome page asks loadClubLinkQuestion and nothing else.
 *   3. renewMembersLinkCode (New link) counts every unanswered place on the
 *      link as answered, so a sign-up through the old code isn't asked
 *      again, and a sign-up through the new code is.
 * Against a small in-memory fake of the service client: no database here.
 *
 * Run with:
 *   node --test src/lib/club-links/question-shown.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("question-shown.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const dataModule = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const S = "globalThis.__shown";
const STUBS: Record<string, string> = {
  "server-only": dataModule(""),
  "next/server": dataModule(
    "export class NextResponse { static json(body, init) { const r = new NextResponse(); r.status = (init && init.status) || 200; r.body = body; r.headers = (init && init.headers) || {}; return r; } }",
  ),
  "@/lib/supabase/server": dataModule(`export async function createSupabaseServerClient() { return ${S}.server; }`),
  "@/lib/supabase/service": dataModule(`export function createSupabaseServiceClient() { return ${S}.service; }`),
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
const state = globalThis as unknown as { __shown: { server: unknown; service: unknown; admitted: Row[] } };
state.__shown = { server: null, service: null, admitted: [] };

const redeemPath = "./redeem.ts";
const storePath = "./store.ts";
const waitingPath = "../../app/api/club-links/waiting/route.ts";
const { CLUB_LINK_WELCOME_PATH, clubLinkNextAfterOnboarding, clubLinkQuestionPath, loadClubLinkQuestion, redeemClubLink } =
  (await import(redeemPath)) as typeof import("./redeem");
const { findClubLinkById, renewMembersLinkCode, setMembersLinkOff } = (await import(storePath)) as typeof import("./store");
const waiting = (await import(waitingPath)) as { GET: () => Promise<Res> };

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
    code: kind === "members" ? "OLDCODE" : null,
    code_hash: "old-hash",
    ...extra,
  };
}

const place = (linkId: string, extra: Row = {}): Row => ({
  id: `p-${linkId}-${String(extra.user_id ?? USER)}`,
  link_id: linkId,
  user_id: USER,
  claimed_at: ago(DAY),
  joined_at: null,
  dismissed_at: null,
  ...extra,
});

const CLUB: Row = { id: "o1", name: "Chess", handle: "chess", logo_url: null, verified: true, hidden_at: null, audience: "both" };

/**
 * The tables these paths read and write. club_link_pending answers as the
 * database does: the newest unanswered place from the last 30 days on a link
 * not turned off, a setup link not used, a members' link whose club the
 * person hasn't joined. It never looks at the club's own row. `failWrites`
 * makes writes to one table fail.
 */
function fakeService(opts: { links: Row[]; places: Row[]; orgs?: Row[]; failWrites?: string }) {
  const writes: string[] = [];
  const tables: Record<string, Row[]> = {
    club_links: opts.links,
    club_link_uses: opts.places,
    orgs: opts.orgs ?? [{ ...CLUB }],
    org_members: [],
  };
  const from = (table: string) => {
    let op = "select";
    let patch: Row = {};
    const filters: ((row: Row) => boolean)[] = [];
    const run = () => {
      if (op !== "select" && opts.failWrites === table) return { data: null, error: { code: "XX000", message: "boom" } };
      const rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      if (op !== "select") writes.push(`${table}.${op}`);
      if (op === "update") rows.forEach((row) => Object.assign(row, patch));
      if (op === "insert") tables[table].push({ ...patch });
      return { data: rows.map((row) => ({ ...row })), error: null };
    };
    const chain = {
      select: () => chain,
      update: (p: Row) => ((op = "update"), (patch = p), chain),
      insert: (p: Row) => ((op = "insert"), (patch = p), chain),
      eq: (col: string, v: unknown) => (filters.push((row) => row[col] === v), chain),
      is: (col: string, v: unknown) => (filters.push((row) => (row[col] ?? null) === v), chain),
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
    if (name !== "club_link_pending") return { data: null, error: { message: `unexpected rpc ${name}` } };
    const open = tables.club_link_uses
      .filter(
        (p) =>
          p.user_id === args.p_user &&
          typeof p.claimed_at === "string" &&
          Date.parse(p.claimed_at) > Date.now() - 30 * DAY &&
          p.joined_at === null &&
          p.dismissed_at === null,
      )
      .sort((a, b) => String(b.claimed_at).localeCompare(String(a.claimed_at)))
      .map((p) => tables.club_links.find((k) => k.id === p.link_id))
      .find(
        (k) =>
          k &&
          !k.off_at &&
          ((k.kind === "setup" && !k.used_at) ||
            (k.kind === "members" && !tables.org_members.some((m) => m.org_id === k.org_id && m.user_id === args.p_user))),
      );
    return { data: open ? { kind: open.kind, link_id: open.id, org_id: open.org_id } : null, error: null };
  };
  return { service: { from, rpc } as never, tables, writes };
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

function signedIn(id: string) {
  state.__shown.server = { auth: { getUser: async () => ({ data: { user: { id } } }) } };
}

/** Every way the app points to the question, for one account. */
async function everyWayBack(service: never, linkId: string) {
  state.__shown.service = service;
  signedIn(USER);
  return {
    afterOnboarding: await clubLinkNextAfterOnboarding(service, USER),
    afterSignIn: (await waiting.GET()).body.next,
    linkPage: await clubLinkQuestionPath(service, USER, { linkId }),
  };
}
const ASKED = { afterOnboarding: CLUB_LINK_WELCOME_PATH, afterSignIn: CLUB_LINK_WELCOME_PATH, linkPage: CLUB_LINK_WELCOME_PATH };
const NOT_ASKED = { afterOnboarding: null, afterSignIn: null, linkPage: null };

// ---- 1. Only where the welcome page shows the question -------------------------------------

test("a members' link to a checked club: every way back goes to the question", async () => {
  const fake = fakeService({ links: [linkRow("m1", "members")], places: [place("m1")] });
  assert.deepEqual(await everyWayBack(fake.service, "m1"), ASKED);
  const q = await loadClubLinkQuestion(fake.service, USER);
  assert.equal(q?.link.id, "m1");
  assert.equal(q?.org?.name, "Chess");
  assert.deepEqual(fake.writes, [], "pointing to the question writes nothing");
});

test("the club is hidden while the question is open: nothing points to it, and the place stays held", async () => {
  const fake = fakeService({
    links: [linkRow("m1", "members")],
    places: [place("m1")],
    orgs: [{ ...CLUB, hidden_at: ago(60_000) }],
  });
  assert.equal(await loadClubLinkQuestion(fake.service, USER), null, "the welcome page shows no question");
  assert.deepEqual(await everyWayBack(fake.service, "m1"), NOT_ASKED, "so the person lands where they normally would");
  assert.equal(fake.tables.club_link_uses[0].dismissed_at, null, "the place is still unanswered");
  // Shown again: the question comes back.
  fake.tables.orgs[0].hidden_at = null;
  assert.deepEqual(await everyWayBack(fake.service, "m1"), ASKED);
});

test("the club isn't checked (or lost its check): nothing points to the question", async () => {
  for (const verified of [false, null, "true"]) {
    const fake = fakeService({ links: [linkRow("m1", "members")], places: [place("m1")], orgs: [{ ...CLUB, verified }] });
    assert.equal(await loadClubLinkQuestion(fake.service, USER), null, `verified ${String(verified)}`);
    assert.deepEqual(await everyWayBack(fake.service, "m1"), NOT_ASKED, `verified ${String(verified)}`);
  }
});

test("the club or the link is gone: nothing points to the question", async () => {
  const noClub = fakeService({ links: [linkRow("m1", "members")], places: [place("m1")], orgs: [] });
  assert.deepEqual(await everyWayBack(noClub.service, "m1"), NOT_ASKED);
  const noOrgId = fakeService({ links: [linkRow("m1", "members", { org_id: null })], places: [place("m1")] });
  assert.deepEqual(await everyWayBack(noOrgId.service, "m1"), NOT_ASKED);
  const noLink = fakeService({ links: [], places: [place("m1")] });
  assert.deepEqual(await quietly(() => everyWayBack(noLink.service, "m1")), NOT_ASKED);
});

test("a setup link with no club yet: asked, and there is no club to read", async () => {
  const fake = fakeService({ links: [linkRow("s1", "setup")], places: [place("s1")], orgs: [] });
  assert.deepEqual(await everyWayBack(fake.service, "s1"), ASKED);
  const q = await loadClubLinkQuestion(fake.service, USER);
  assert.equal(q?.org, null);
  assert.equal(q?.link.club_name, "Film Lab");
});

test("Join follows the same rule: the question shows exactly when Join could work", async () => {
  const cases = [
    { hidden_at: null, verified: true },
    { hidden_at: ago(60_000), verified: true },
    { hidden_at: null, verified: false },
    { hidden_at: ago(60_000), verified: false },
  ];
  for (const club of cases) {
    const fake = fakeService({ links: [linkRow("m1", "members")], places: [place("m1")], orgs: [{ ...CLUB, ...club }] });
    const shown = (await clubLinkQuestionPath(fake.service, USER)) !== null;
    const link = await findClubLinkById(fake.service, "m1");
    assert.ok(link);
    state.__shown.admitted = [];
    const outcome = await redeemClubLink(fake.service, link, USER, { claimed: true });
    assert.equal(outcome.ok, shown, JSON.stringify(club));
    if (!outcome.ok) assert.equal(outcome.code, "link_off");
  }
});

// ---- 2. The welcome page decides through the same function ------------------------------------

/** The code only: block comments and whole-line `//` comments go. */
const codeOnly = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("/c/welcome shows the question loadClubLinkQuestion names, and nothing else decides", () => {
  const page = codeOnly(readFileSync(new URL("../../app/c/welcome/page.tsx", import.meta.url), "utf8"));
  assert.match(
    page,
    /const (\w+) = await loadClubLinkQuestion\(createSupabaseServiceClient\(\), userId\);\s*if \(!\1\) redirect\("\/campus\?welcome=1"\);/,
  );
  for (const own of ["pendingClubLink", "findClubLinkById", '.from("orgs")', "hidden_at", "verified"]) {
    assert.equal(page.includes(own), false, `the page doesn't decide on its own (${own})`);
  }
});

// ---- 3. New link ---------------------------------------------------------------------------

test("New link: a sign-up through the old code isn't asked again, and one through the new code is", async () => {
  const OTHER = "u2";
  const JOINED = "u3";
  const NOT_NOW = "u4";
  const notNowAt = ago(2 * DAY);
  const fake = fakeService({
    // Turned off first, as officers do before New link.
    links: [linkRow("m1", "members", { off_at: ago(60_000) }), linkRow("m9", "members", { org_id: "o9" })],
    places: [
      place("m1"),
      place("m1", { user_id: OTHER }),
      place("m1", { user_id: JOINED, joined_at: ago(DAY) }),
      place("m1", { user_id: NOT_NOW, dismissed_at: notNowAt }),
      place("m1", { user_id: null, claimed_email: "held@example.test" }),
      place("m9", { user_id: "u9" }),
    ],
    orgs: [{ ...CLUB }, { ...CLUB, id: "o9", handle: "chess2" }],
  });
  assert.equal(await clubLinkQuestionPath(fake.service, USER), null, "turned off: not asked");

  assert.equal(await renewMembersLinkCode(fake.service, "o1"), true);
  const link = fake.tables.club_links[0];
  assert.notEqual(link.code, "OLDCODE", "a new code");
  assert.notEqual(link.code_hash, "old-hash");
  assert.equal(link.off_at, null, "and the link is on");

  const byUser = (linkId: string, user: string | null) =>
    fake.tables.club_link_uses.find((p) => p.link_id === linkId && p.user_id === user) as Row;
  for (const who of [USER, OTHER, null]) {
    assert.equal(typeof byUser("m1", who).dismissed_at, "string", `old code's unanswered place answered (${String(who)})`);
  }
  assert.equal(byUser("m1", JOINED).dismissed_at, null, "a join stays a join");
  assert.equal(byUser("m1", NOT_NOW).dismissed_at, notNowAt, "an earlier Not now keeps its time");
  assert.equal(byUser("m9", "u9").dismissed_at, null, "another club's link is untouched");
  assert.equal(fake.tables.club_link_uses.length, 6, "no place is removed: they still count toward the 150");

  // The old code's sign-up: not asked at the end of onboarding, after a sign-in or on the link page.
  assert.deepEqual(await everyWayBack(fake.service, "m1"), NOT_ASKED);

  // A sign-up through the new code is asked.
  fake.tables.club_link_uses.push(place("m1", { user_id: "u5", claimed_at: new Date().toISOString() }));
  assert.equal(await clubLinkQuestionPath(fake.service, "u5", { linkId: "m1" }), CLUB_LINK_WELCOME_PATH);
});

test("turning the link back on (not New link) still asks the open questions", async () => {
  const fake = fakeService({ links: [linkRow("m1", "members", { off_at: ago(60_000) })], places: [place("m1")] });
  assert.equal(await setMembersLinkOff(fake.service, "o1", false), true);
  assert.equal(fake.tables.club_link_uses[0].dismissed_at, null);
  assert.equal(await clubLinkQuestionPath(fake.service, USER), CLUB_LINK_WELCOME_PATH);
});

test("New link answers false when it couldn't finish, or there is no link, so the officers try again", async () => {
  const failed = fakeService({ links: [linkRow("m1", "members")], places: [place("m1")], failWrites: "club_link_uses" });
  assert.equal(await quietly(() => renewMembersLinkCode(failed.service, "o1")), false);
  const none = fakeService({ links: [], places: [] });
  assert.equal(await renewMembersLinkCode(none.service, "o1"), false);
  assert.deepEqual(none.writes, [], "with no link, nothing is written (it reads first; Dec 7, 2026)");
});

/**
 * DELETE /api/me (delete your account) and the clubs the account owns (Dec 9,
 * B6 + B7), against fakes: an in-memory service client, billing, the file
 * purge and the waitlist step. Every branch:
 *   - the only owner of a club with other members: 409 naming the club,
 *     "Hand it to one of its officers first, in Club settings.", nothing
 *     deleted (not even Vibe+ closed);
 *   - a club with nobody else in it goes with the account, through the
 *     club's own delete (its posts' files swept), after billing and before
 *     the file purge;
 *   - ...unless one of its events that hasn't ended has people going: 409
 *     naming the club, nothing deleted;
 *   - a club moderators hid, alone, stays as it is;
 *   - a failed read or a failed club delete keeps the account;
 *   - a suspended or banned owner gets both refusals worded to send them to
 *     the help address (they can't cancel an event or hand a club over);
 *   - offers to hand them a club end before the clubs are read, and the clubs
 *     are read again right before the account goes (Dec 14).
 * No live database.
 *
 * Run with:
 *   node --test src/app/api/me/route.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (s: string, c: unknown, next: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("route.test.ts needs Node >= 22.15");
const SRC_ROOT = new URL("../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const W = "globalThis.__md";
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub(`export async function createSupabaseServerClient() { return ${W}.client; }`),
  "@/lib/supabase/service": stub(
    `export function createSupabaseServiceClient() { return ${W}.client; }\nexport function isSupabaseServiceConfigured() { return true; }`,
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/billing/config": stub("export const stripeKeyLivemode = () => false;"),
  "@/lib/billing/customers": stub(
    `export async function billingCustomerForUser() { ${W}.log.push('billing'); if (${W}.billingFails) throw new Error('down'); return null; }`,
  ),
  "@/lib/billing/stripe": stub(
    "export const getStripe = () => null;\nexport const isStripeResourceMissing = () => false;\nexport const logBillingError = () => {};",
  ),
  "@/lib/profile/storage-purge": stub(`export async function purgeUserUploads() { ${W}.log.push('purge'); ${W}.onPurge(); return {}; }`),
  "@/lib/waitlist/store": stub(
    "export async function forgetWaitlistForUser() {}\nexport async function forgetAllowlistAddress() {}",
  ),
  "@/lib/moderation/access": stub(
    `export async function getActiveRestriction() { ${W}.log.push('restriction-read'); return ${W}.restriction; }`,
  ),
  "@/lib/orgs/handover-notices": stub(
    `export async function dropHandoverOffer(service, n) { ${W}.log.push('offer-notice:' + n.orgId + ':' + n.userId); }\nexport async function sendHandoverNotice() {}`,
  ),
  "@/lib/posts/delete-media-store": stub(
    `export async function purgeDeletedClubMedia(service, orgId, gone) { ${W}.log.push('club-files:' + orgId + ':' + gone.map((p) => p.id).join(',')); return {}; }`,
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

const ME = "aaaaaaaa-0000-4000-8000-000000000001";
const MEMBER = "bbbbbbbb-0000-4000-8000-000000000002";
const GUEST = "cccccccc-0000-4000-8000-000000000003";
const SOLO = "dddddddd-0000-4000-8000-000000000004";
const BUSY = "dddddddd-0000-4000-8000-000000000005";
const THEIRS = "dddddddd-0000-4000-8000-000000000006";
const EVENT = "eeeeeeee-0000-4000-8000-000000000007";
const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
type Filter = (row: Row) => boolean;

/** In-memory PostgREST: select / delete with eq, neq, gt, is, in, limit, and head counts. */
function fakeClient(tables: Tables, fail: Set<string>, log: string[]) {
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
    b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
    b.in = (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b);
    b.limit = (n: number) => ((max = n), b);
    const run = () => {
      if (fail.has(`${table}:${op}`)) return { data: null, error: { code: "XX000", message: "boom" }, count: null };
      const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      if (op === "delete") {
        // Nothing matched: nothing happened, so nothing to log.
        if (rows.length === 0) return { data: [], error: null };
        log.push(`delete:${table}:${rows.map((r) => r.id).join(",")}`);
        tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r));
        const ids = new Set(rows.map((r) => r.id));
        for (const child of ["posts", "events", "org_members"]) {
          tables[child] = (tables[child] ?? []).filter((r) => !ids.has(r.org_id));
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
    auth: {
      getUser: async () => ({ data: { user: { id: ME, email: null } }, error: null }),
      signOut: async () => ({ error: null }),
      admin: {
        deleteUser: async (id: string) => {
          log.push(`deleteUser:${id}`);
          return { error: null };
        },
      },
    },
    from: query,
  };
}

type Club = { id: string; name: string; hidden?: boolean; members?: string[]; admins?: string[]; owner?: string };
type Restriction = { ok: true; restriction: { kind: string } | null } | { ok: false; error: string };
type Opts = {
  clubs?: Club[];
  events?: Row[];
  rsvps?: Row[];
  fail?: string[];
  billingFails?: boolean;
  restriction?: Restriction;
  offers?: Row[];
  /** What else happens while the files are being removed. */
  onPurge?: (tables: Tables) => void;
};

function world(opts: Opts = {}) {
  const clubs = opts.clubs ?? [];
  const tables: Tables = {
    users: [{ id: ME, handle: "ann", school_email: null }],
    orgs: clubs.map((c) => ({ id: c.id, name: c.name, owner_id: c.owner ?? ME, hidden_at: c.hidden ? "2026-12-01T00:00:00Z" : null })),
    org_members: clubs.flatMap((c) => [
      { org_id: c.id, user_id: c.owner ?? ME, role: "owner" },
      ...(c.admins ?? []).map((u) => ({ org_id: c.id, user_id: u, role: "admin" })),
      ...(c.members ?? []).map((u) => ({ org_id: c.id, user_id: u, role: "member" })),
    ]),
    events: opts.events ?? [],
    rsvps: opts.rsvps ?? [],
    org_handovers: opts.offers ?? [],
    posts: clubs.map((c) => ({ id: `post-${c.name}`, org_id: c.id, user_id: ME, media_url: null, media_thumbnail_url: null, removed_at: null })),
  };
  const log: string[] = [];
  (globalThis as unknown as { __md: unknown }).__md = {
    client: fakeClient(tables, new Set(opts.fail ?? []), log),
    billingFails: opts.billingFails ?? false,
    restriction: opts.restriction ?? { ok: true, restriction: null },
    onPurge: () => opts.onPurge?.(tables),
    log,
  };
  return { tables, log, has: (id: string) => tables.orgs.some((o) => o.id === id) };
}

const routeSpecifier = "./route.ts";
const route = (await import(routeSpecifier)) as typeof import("./route");
const del = async () => {
  const res = await route.DELETE(
    new Request("http://x/api/me", { method: "DELETE", body: JSON.stringify({ confirm_handle: "ann" }) }),
  );
  return { status: res.status, body: (await res.json()) as { ok: boolean; code?: string; error?: string } };
};
const accountGone = (log: string[]) => log.includes(`deleteUser:${ME}`);
const upcomingOf = (org: string) => ({ id: EVENT, org_id: org, starts_at: at(HOUR), ends_at: at(3 * HOUR) });

test("no clubs: the account is deleted as before (billing, files, account)", async () => {
  const w = world();
  const { status, body } = await del();
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(w.log, ["billing", "purge", `deleteUser:${ME}`]);
});

test("B6: the only owner of a club with other members gets 409 naming it; nothing is deleted or closed", async () => {
  const w = world({ clubs: [{ id: BUSY, name: "Chess Club", members: [MEMBER] }] });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "owns_club_with_members");
  assert.equal(body.error, "You're the only owner of Chess Club, and it has other members. Hand it to one of its officers first, in Club settings.");
  assert.ok(w.has(BUSY));
  assert.deepEqual(w.log, ["restriction-read"]);
});

test("B6: one busy club refuses even when another club would have gone; the alone one stays too", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }, { id: BUSY, name: "Chess", members: [MEMBER] }] });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.match(body.error ?? "", /^You're the only owner of Chess, and it has/);
  assert.ok(w.has(SOLO) && w.has(BUSY));
  assert.ok(!accountGone(w.log));
});

test("a club with nobody else in it goes with the account, after billing and before the file purge", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }] });
  const { status } = await del();
  assert.equal(status, 200);
  assert.ok(!w.has(SOLO));
  assert.deepEqual(w.log, ["billing", `delete:orgs:${SOLO}`, `club-files:${SOLO}:post-Film`, "purge", `deleteUser:${ME}`]);
});

test("B7 inside the account delete: the alone club's upcoming event with people going is a 409 naming it", async () => {
  const w = world({
    clubs: [{ id: SOLO, name: "Film" }],
    events: [upcomingOf(SOLO)],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
  });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "upcoming_event_has_people");
  assert.equal(body.error, "Your club Film has an upcoming event people are going to. Cancel the event first, so they hear about it.");
  assert.ok(w.has(SOLO));
  assert.deepEqual(w.log, ["restriction-read"]);
});

test("B7 lets it through for the person's own RSVP, an event that ended, or a hidden one", async () => {
  const ended = { id: EVENT, org_id: SOLO, starts_at: at(-4 * HOUR), ends_at: at(-HOUR) };
  for (const c of [
    { events: [upcomingOf(SOLO)], rsvps: [{ event_id: EVENT, user_id: ME, status: "going" }] },
    { events: [ended], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
    // Hidden while under way (call 14): it can't be cancelled, so it never holds up the delete.
    { events: [{ ...upcomingOf(SOLO), deleted_at: at(-HOUR) }], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
  ]) {
    const w = world({ clubs: [{ id: SOLO, name: "Film" }], ...c });
    assert.equal((await del()).status, 200);
    assert.ok(!w.has(SOLO) && accountGone(w.log));
  }
});

test("a club moderators hid, with nobody else in it, stays as it is; the account goes", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film", hidden: true }] });
  assert.equal((await del()).status, 200);
  assert.ok(w.has(SOLO));
  assert.ok(accountGone(w.log));
});

test("a club someone else owns is untouched: membership alone never refuses", async () => {
  const w = world({ clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, members: [ME] }] });
  assert.equal((await del()).status, 200);
  assert.ok(w.has(THEIRS));
  assert.ok(accountGone(w.log));
});

test("a failed clubs read or members count is 500 and deletes nothing", async () => {
  for (const fail of ["orgs:select", "org_members:select", "events:select"]) {
    const w = world({ clubs: [{ id: SOLO, name: "Film" }], fail: [fail] });
    const { status, body } = await del();
    assert.equal(status, 500, fail);
    assert.equal(body.error, "Couldn't check your clubs, so nothing was deleted. Please try again.", fail);
    assert.ok(w.has(SOLO), fail);
    assert.deepEqual(w.log, [], fail);
  }
});

test("billing that can't be closed keeps the account and the club", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }], billingFails: true });
  assert.equal((await del()).status, 503);
  assert.ok(w.has(SOLO));
  assert.ok(!accountGone(w.log));
});

test("a failed club delete keeps the account: no purge, no account delete", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }], fail: ["orgs:delete"] });
  const { status, body } = await del();
  assert.equal(status, 500);
  assert.equal(body.error, "Couldn't delete your club, so your account is still here. Please try again.");
  assert.deepEqual(w.log, ["billing"]);
});

const SUSPENDED: Restriction = { ok: true, restriction: { kind: "suspension" } };

test("restricted owner, B7: the refusal sends them to the help address, not to cancel the event", async () => {
  for (const restriction of [SUSPENDED, { ok: true, restriction: { kind: "ban" } } as Restriction]) {
    const w = world({
      clubs: [{ id: SOLO, name: "Film" }],
      events: [upcomingOf(SOLO)],
      rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
      restriction,
    });
    const { status, body } = await del();
    assert.equal(status, 409);
    assert.equal(body.code, "upcoming_event_has_people");
    assert.equal(
      body.error,
      "Your club Film has an upcoming event people are going to. To cancel it and delete your account, email help@connectvibe.app.",
    );
    assert.doesNotMatch(body.error ?? "", /Cancel the event first/);
    assert.ok(w.has(SOLO));
    assert.deepEqual(w.log, ["restriction-read"]);
  }
});

test("restricted owner, B6: the refusal sends them to the help address, not to Club settings", async () => {
  const w = world({ clubs: [{ id: BUSY, name: "Chess Club", members: [MEMBER] }], restriction: SUSPENDED });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "owns_club_with_members");
  assert.equal(
    body.error,
    "You're the only owner of Chess Club, and it has other members. To hand it to someone else, email help@connectvibe.app.",
  );
  assert.ok(w.has(BUSY) && !accountGone(w.log));
});

test("a failed restriction read keeps the usual line; the refusal stands", async () => {
  const w = world({
    clubs: [{ id: SOLO, name: "Film" }],
    events: [upcomingOf(SOLO)],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "maybe" }],
    restriction: { ok: false, error: "down" },
  });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.match(body.error ?? "", /Cancel the event first/);
  assert.ok(w.has(SOLO) && !accountGone(w.log));
});

test("a restricted owner with no club refusal is deleted as before; the restriction is never read", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }], restriction: SUSPENDED });
  assert.equal((await del()).status, 200);
  assert.ok(!w.has(SOLO) && accountGone(w.log));
  assert.ok(!w.log.includes("restriction-read"));
});

// ── An event the account made (Dec 10): events.creator_id cascades ──────────

const madeBy = (org: string, over: Row = {}) => ({ ...upcomingOf(org), creator_id: ME, title: "Rush BBQ", ...over });

const HELP_TAIL = "To cancel it and delete your account, email help@connectvibe.app.";

test("an event the account made as an officer of someone else's club, with people going, is a 409 naming it; nothing deleted", async () => {
  const w = world({
    clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }],
    events: [madeBy(THEIRS)],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
  });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "made_event_has_people");
  assert.equal(body.error, "You made Rush BBQ, an upcoming event people are going to. Cancel it first, so they hear about it.");
  assert.deepEqual(w.log, ["restriction-read"]);
  assert.ok(!accountGone(w.log));
  assert.equal(w.tables.events.length, 1);
});

test("made event: someone who can't cancel it (a plain member now, gone from the club, a frozen club, no club) is sent to the help address", async () => {
  const cases: { name: string; clubs: Club[]; event: Row }[] = [
    { name: "member", clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, members: [ME] }], event: madeBy(THEIRS) },
    { name: "left", clubs: [{ id: THEIRS, name: "Run", owner: MEMBER }], event: madeBy(THEIRS) },
    { name: "frozen", clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME], hidden: true }], event: madeBy(THEIRS) },
    { name: "no club", clubs: [], event: madeBy(THEIRS, { org_id: null }) },
  ];
  for (const c of cases) {
    const w = world({ clubs: c.clubs, events: [c.event], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] });
    const { status, body } = await del();
    assert.equal(status, 409, c.name);
    assert.equal(body.code, "made_event_has_people", c.name);
    assert.equal(body.error, `You made Rush BBQ, an upcoming event people are going to. ${HELP_TAIL}`, c.name);
    assert.ok(!accountGone(w.log), c.name);
    assert.equal(w.tables.events.length, 1, c.name);
  }
});

test("made event: a title that can't sit in a sentence is left out; a restricted officer is sent to the help address", async () => {
  world({
    clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }],
    events: [madeBy(THEIRS, { title: "🎉🎉" })],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "maybe" }],
  });
  assert.equal((await del()).body.error, "You made an upcoming event people are going to. Cancel it first, so they hear about it.");
  const w = world({
    clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }],
    events: [madeBy(THEIRS)],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
    restriction: SUSPENDED,
  });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.error, `You made Rush BBQ, an upcoming event people are going to. ${HELP_TAIL}`);
  assert.ok(!accountGone(w.log));
});

test("made event: only the person's own RSVP, a 'no', an event that ended or someone else's event lets the delete through", async () => {
  const ended = madeBy(THEIRS, { starts_at: at(-4 * HOUR), ends_at: at(-HOUR) });
  for (const c of [
    { events: [madeBy(THEIRS)], rsvps: [{ event_id: EVENT, user_id: ME, status: "going" }] },
    { events: [madeBy(THEIRS)], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "no" }] },
    { events: [ended], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
    { events: [madeBy(THEIRS, { creator_id: MEMBER })], rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }] },
  ]) {
    const w = world({ clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, members: [ME] }], ...c });
    assert.equal((await del()).status, 200, JSON.stringify(c));
    assert.ok(accountGone(w.log));
  }
});

test("made event: a failed events or RSVP read is 500 and deletes nothing", async () => {
  for (const fail of ["events:select", "rsvps:select"]) {
    const w = world({
      clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, members: [ME] }],
      events: [madeBy(THEIRS)],
      rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
      fail: [fail],
    });
    const { status, body } = await del();
    assert.equal(status, 500, fail);
    assert.equal(body.error, "Couldn't check your clubs, so nothing was deleted. Please try again.", fail);
    assert.deepEqual(w.log, [], fail);
  }
});

// ── Taking over a club while deleting the account (Dec 14) ──────────────────

const offerTo = (user: string, org: string): Row => ({ id: `offer-${org}`, org_id: org, from_user: MEMBER, to_user: user });
/** The swap `org_handover_accept` makes. */
const takeOver = (org: string) => (tables: Tables) => {
  for (const o of tables.orgs) if (o.id === org) o.owner_id = ME;
  for (const m of tables.org_members) if (m.org_id === org) m.role = m.user_id === ME ? "owner" : "admin";
};

test("an offer to hand them a club ends first (the database takes its notice); another person's offer stays", async () => {
  const clubs = [
    { id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] },
    { id: BUSY, name: "Chess", owner: MEMBER, admins: [GUEST] },
  ];
  const w = world({ clubs, offers: [offerTo(ME, THEIRS), offerTo(GUEST, BUSY)] });
  assert.equal((await del()).status, 200);
  assert.deepEqual(w.log, [`delete:org_handovers:offer-${THEIRS}`, "billing", "purge", `deleteUser:${ME}`]);
  assert.deepEqual(w.tables.org_handovers.map((o) => o.org_id), [BUSY]);
});

test("offers that can't be ended keep the account: 500, nothing deleted", async () => {
  const w = world({ offers: [offerTo(ME, THEIRS)], fail: ["org_handovers:delete"] });
  const { status, body } = await del();
  assert.equal(status, 500);
  assert.equal(body.error, "Couldn't check your clubs, so nothing was deleted. Please try again.");
  assert.deepEqual(w.log, []);
});

test("a club they came to own while the files went keeps the account (409), so no club loses its only owner", async () => {
  const w = world({ clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }], onPurge: takeOver(THEIRS) });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "owns_club_with_members");
  assert.match(body.error ?? "", /^You're the only owner of Run, and it has other members\. Hand it/);
  // Too late for "nothing was deleted": the line says what already went.
  assert.match(body.error ?? "", / Your uploaded files were already removed\.$/);
  assert.ok(w.has(THEIRS) && !accountGone(w.log));
});

test("a refused delete keeps the offers made to them: the refusals are read before any offer ends", async () => {
  const clubs = [
    { id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] },
    { id: BUSY, name: "Chess", members: [MEMBER] },
  ];
  const w = world({ clubs, offers: [offerTo(ME, THEIRS)] });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "owns_club_with_members");
  assert.deepEqual(w.log, ["restriction-read"]);
  assert.deepEqual(w.tables.org_handovers.map((o) => o.org_id), [THEIRS]);

  // The same for an event they made with people going.
  const made = world({
    clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }],
    offers: [offerTo(ME, THEIRS)],
    events: [madeBy(THEIRS)],
    rsvps: [{ event_id: EVENT, user_id: GUEST, status: "going" }],
  });
  assert.equal((await del()).body.code, "made_event_has_people");
  assert.deepEqual(made.tables.org_handovers.map((o) => o.org_id), [THEIRS]);
});

test("a club taken over just before the offers end refuses before billing: only the offers went", async () => {
  const w = world({ clubs: [{ id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }], offers: [offerTo(ME, BUSY)] });
  const md = (globalThis as unknown as { __md: { client: { from: (t: string) => unknown } } }).__md;
  const from = md.client.from;
  md.client.from = (t) => {
    if (t === "org_handovers") takeOver(THEIRS)(w.tables);
    return from(t);
  };
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.equal(body.code, "owns_club_with_members");
  assert.doesNotMatch(body.error ?? "", /already removed/);
  assert.ok(!w.log.includes("billing") && !w.log.includes("purge") && !accountGone(w.log));
});

test("a late refusal names a closed Vibe+ and deleted alone clubs too", async () => {
  const w = world({
    clubs: [{ id: SOLO, name: "Film" }, { id: THEIRS, name: "Run", owner: MEMBER, admins: [ME] }],
    onPurge: takeOver(THEIRS),
  });
  const { status, body } = await del();
  assert.equal(status, 409);
  assert.match(body.error ?? "", / Your clubs with nobody else in them were deleted\. Your uploaded files were already removed\.$/);
  assert.ok(!w.has(SOLO) && !accountGone(w.log));
});

test("a club of theirs handed over before its delete is the new owner's: it stays, and the account still goes", async () => {
  const w = world({ clubs: [{ id: SOLO, name: "Film" }] });
  const orgs = w.tables.orgs;
  // The new owner took it between the clubs read and the delete.
  const md = (globalThis as unknown as { __md: { client: { from: (t: string) => { select: unknown } } } }).__md;
  const from = md.client.from;
  md.client.from = (t) => {
    if (t === "posts") orgs[0].owner_id = MEMBER;
    return from(t);
  };
  assert.equal((await del()).status, 200);
  assert.ok(w.has(SOLO));
  assert.ok(!w.log.some((l) => l.startsWith("club-files:")), "none of the club's files are touched");
  assert.ok(accountGone(w.log));
});

test("a hidden club with other people in it can't be handed over in the app: the line sends them to the help address", async () => {
  world({ clubs: [{ id: BUSY, name: "Chess", hidden: true, members: [MEMBER] }] });
  assert.match((await del()).body.error ?? "", /To hand it to someone else, email help@connectvibe\.app\.$/);
});

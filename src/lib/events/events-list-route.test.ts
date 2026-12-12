/**
 * GET /api/events (the list) with event check-in (Oct 19 2026, contract 3.6),
 * driven end to end against fakes:
 *   - `?org_id=<uuid>&when=past` is the club page's Past events: ended in the
 *     last 30 days, newest first, at most 20. The upcoming chain is unchanged,
 *     `when` means nothing without `org_id`, and a hidden club lists nothing;
 *   - `event_checkin_state` rides with the RSVP counts on the viewer's client
 *     and its rows land on the items. A failed read answers 200 with "nothing
 *     known" and a code-only log, which is what keeps the list working if
 *     this build reaches production before the migration does;
 *   - every answer, refusals included, says Cache-Control: no-store;
 *   - D1 (Dec 12, 2026): accounts restricted now come off going, interested
 *     and checked in, and the from-5 floor applies again after that.
 *
 * Run with:
 *   node --test src/lib/events/events-list-route.test.ts
 *
 * The resolve hook as event-route.test.ts: the two Supabase clients, the
 * limiter and the moderation gates are data: modules that read their fakes
 * from globalThis; every other "@/" module (the campus rules, event-item,
 * event-checkin, pgrest) is the real file. Date is mocked, so the time
 * filters are exact strings.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test, type TestContext } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("events-list-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__list.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__list.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse(field) { return new Response(JSON.stringify({ field }), { status: 422 }); }",
  ),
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

// A variable, so tsc doesn't read the ".ts" ending (node needs it to load the file).
const routeSpecifier = "../../app/api/events/route.ts";
const { GET } = (await import(routeSpecifier)) as typeof import("../../app/api/events/route");

// ── The world: one club, two of its events ──────────────────────────────────

const ME = "11111111-0000-4000-8000-000000000001";
const OFFICER = "22222222-0000-4000-8000-000000000002";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const EV1 = "eeeeeeee-0000-4000-8000-000000000001";
const EV2 = "eeeeeeee-0000-4000-8000-000000000002";
const CLUB = "cccccccc-0000-4000-8000-000000000001";
const NOW = new Date("2026-10-19T20:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

const row = (id: string, startsAt: string, endsAt: string) => ({
  id,
  org_id: ORG,
  creator_id: OFFICER,
  title: `Event ${id.slice(-1)}`,
  description: "",
  starts_at: startsAt,
  ends_at: endsAt,
  location: "The Union",
  created_at: "2026-10-01T00:00:00+00:00",
  creator: { id: OFFICER },
});
const ROWS = [row(EV1, "2026-10-17T23:00:00+00:00", "2026-10-18T02:00:00+00:00"), row(EV2, "2026-10-10T23:00:00+00:00", "2026-10-11T02:00:00+00:00")];

type Err = { code: string; message: string };
type World = {
  user?: { id: string } | null;
  /** Every club events read answers these. */
  events?: unknown[];
  /** The `include` read (`eq id`) answers these (Oct 19, 2026); absent, nothing. */
  included?: unknown[];
  includedError?: Err;
  hidden?: readonly string[];
  hiddenError?: Err;
  checkinState?: unknown[];
  checkinStateError?: Err;
  /** Dec 11, 2026: the viewer's role in ORG as the term view asks it (service). */
  termRole?: string | null;
  /** The viewer is an owner/admin of ORG (the list's own cookie read). */
  officer?: boolean;
  /** The viewer is a member of ORG (the By request host read). */
  hostMember?: boolean;
  /** The viewer's own event_requests rows. */
  ownRequests?: { event_id: string; status: string }[];
  ownRequestsError?: Err;
  /** Pending requests per event (officers' head count). */
  pending?: Record<string, number>;
  /** event_invited_clubs pairs, and the viewer's memberships among those clubs. */
  invitedPairs?: { event_id: string; org_id: string }[];
  viewerClubs?: string[];
  /** D1 (Dec 12, 2026): ids restricted now, and their RSVPs and check-ins (service reads). */
  restricted?: string[];
  hiddenRsvps?: { event_id: string; status: string }[];
  hiddenCheckins?: { event_id: string }[];
};
type Call = [string, ...unknown[]];
type Read = { client: "cookie" | "service"; table: string; calls: Call[] };

function setup(w: World) {
  const reads: Read[] = [];
  const rpcs: { name: string; args: unknown }[] = [];
  const answer = (r: Read): { data: unknown; error: unknown } => {
    const { client, table, calls } = r;
    const has = (name: string, arg?: unknown) => calls.some((c) => c[0] === name && (arg === undefined || c[1] === arg));
    if (client === "cookie" && table === "users") {
      return { data: { school: "IU Indianapolis", campus_id: "indianapolis", school_system: "iu" }, error: null };
    }
    if (client === "service" && table === "orgs") {
      if (has("not")) return { data: (w.hidden ?? []).map((id) => ({ id })), error: w.hiddenError ?? null };
      if (has("select", "id")) return { data: [{ id: ORG }], error: null };
      // The invited clubs' names (Dec 11, 2026).
      if (has("select", "id,name,handle")) return { data: [{ id: CLUB, name: "Night Runners", handle: "nightrunners" }], error: null };
      return { data: [{ id: ORG, handle: "sae", name: "SAE", logo_url: null, verified: true }], error: null };
    }
    // The campus list's org-less half (legacy rows): none.
    if (client === "cookie" && table === "events" && has("eq", "id")) {
      return w.includedError ? { data: null, error: w.includedError } : { data: w.included ?? [], error: null };
    }
    if (client === "cookie" && table === "events") return { data: has("is", "org_id") ? [] : w.events ?? ROWS, error: null };
    if (client === "cookie" && table === "org_members" && has("in", "role")) {
      return { data: w.officer ? [{ org_id: ORG, role: "admin" }] : [], error: null };
    }
    if (client === "cookie" && table === "org_members") return { data: w.hostMember ? [{ org_id: ORG }] : [], error: null };
    // D1: the restricted people's check-ins come on the viewer's own client (the
    // service role has no grant on event_checkins). In the database RLS shows
    // them only to the event's managers; this fake answers anyone, so the
    // floor-again path is still driven.
    if (client === "cookie" && table === "event_checkins" && has("in", "user_id")) return { data: w.hiddenCheckins ?? [], error: null };
    if (client === "cookie" && (table === "rsvps" || table === "event_checkins")) return { data: [], error: null };
    if (client === "cookie" && table === "event_requests") {
      return w.ownRequestsError ? { data: null, error: w.ownRequestsError } : { data: w.ownRequests ?? [], error: null };
    }
    if (client === "service" && table === "org_members" && has("eq", "role") === false && has("in", "org_id")) {
      return { data: (w.viewerClubs ?? []).map((org_id) => ({ org_id })), error: null };
    }
    if (client === "service" && table === "org_members") {
      return { data: w.termRole ? { role: w.termRole } : null, error: null };
    }
    if (client === "service" && table === "event_requests") {
      const id = calls.find((c) => c[0] === "eq" && c[1] === "event_id")?.[2] as string;
      return { data: null, error: null, count: w.pending?.[id] ?? 0 } as { data: unknown; error: unknown };
    }
    if (client === "service" && table === "event_invited_clubs") return { data: w.invitedPairs ?? [], error: null };
    // D1 (Dec 12, 2026): nobody is restricted unless a test says so.
    if (client === "service" && table === "account_restrictions") {
      return { data: (w.restricted ?? []).map((user_id) => ({ user_id })), error: null };
    }
    if (client === "service" && table === "rsvps") return { data: w.hiddenRsvps ?? [], error: null };
    if (client === "service" && table === "event_checkins") {
      return { data: null, error: { code: "42501", message: "permission denied for table event_checkins" } };
    }
    throw new Error(`unexpected ${client} read of ${table}`);
  };
  const from = (client: Read["client"]) => (table: string) => {
    const r: Read = { client, table, calls: [] };
    reads.push(r);
    const builder: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "not", "lt", "gte", "lte", "order", "limit", "or"]) {
      builder[m] = (...args: unknown[]) => {
        r.calls.push([m, ...args]);
        return builder;
      };
    }
    builder.maybeSingle = () => Promise.resolve().then(() => answer(r));
    builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve().then(() => answer(r)).then(resolve, reject);
    return builder;
  };
  const cookie = {
    auth: { getUser: async () => ({ data: { user: w.user === undefined ? { id: ME } : w.user }, error: null }) },
    from: from("cookie"),
    rpc: async (name: string, args: { p_event_ids: string[] }) => {
      rpcs.push({ name, args });
      if (name === "event_rsvp_counts") {
        return { data: args.p_event_ids.map((event_id) => ({ event_id, going_count: 2, maybe_count: 1 })), error: null };
      }
      if (name === "event_checkin_state") {
        return w.checkinStateError ? { data: null, error: w.checkinStateError } : { data: w.checkinState ?? [], error: null };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };
  const service = { from: from("service") };
  (globalThis as unknown as { __list: unknown }).__list = { cookie, service };
  /** The viewer's club events reads, in order. */
  const eventReads = () => reads.filter((r) => r.client === "cookie" && r.table === "events");
  return { reads, rpcs, eventReads };
}

const get = (qs = "") => GET(new Request(`http://vibe.test/api/events${qs}`));
type Item = Record<string, unknown> & { id: string };
const items = async (res: Response) => ((await res.json()) as { events: Item[] }).events;

/** Date is fixed; the route's error logs are kept to check. */
function fixed(t: TestContext): unknown[][] {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const seen: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    seen.push(args);
  });
  return seen;
}

const UPCOMING_CHAIN = (limit: number) => [
  // Hidden events (Dec 11, 2026, call 14) are in no list but the term view.
  ["is", "deleted_at", null],
  ["gte", "ends_at", NOW.toISOString()],
  ["lte", "starts_at", iso(NOW.getTime() + 60 * DAY_MS)],
  ["order", "starts_at", { ascending: true }],
  ["limit", limit],
];

// ── The views ───────────────────────────────────────────────────────────────

test("when=past on a club's page: ended in the last 30 days, newest first, at most 20", async (t) => {
  fixed(t);
  for (const [qs, cap] of [["&limit=50", 20], ["", 20], ["&limit=5", 5]] as const) {
    const { eventReads, rpcs } = setup({});
    const res = await get(`?org_id=${ORG}&when=past${qs}`);
    assert.equal(res.status, 200);
    const [read, ...more] = eventReads();
    assert.equal(more.length, 0);
    assert.match(String(read?.calls[0]?.[1]), /,creator:users!events_creator_id_fkey!inner\(id\)$/);
    assert.deepEqual(read?.calls.slice(1), [
      ["is", "deleted_at", null],
      ["lt", "ends_at", NOW.toISOString()],
      ["gte", "ends_at", iso(NOW.getTime() - 30 * DAY_MS)],
      ["order", "starts_at", { ascending: false }],
      ["limit", cap],
      ["eq", "org_id", ORG],
    ], qs);
    // Past events carry their check-in state too ("N were there").
    assert.deepEqual(rpcs.find((r) => r.name === "event_checkin_state")?.args, { p_event_ids: [EV1, EV2] });
    assert.deepEqual((await items(res)).map((e) => e.id), [EV1, EV2]);
  }
});

test("a club's page without when=past (or any other when) is the upcoming chain, unchanged", async (t) => {
  fixed(t);
  for (const qs of ["", "&when=soon", "&when=PAST"]) {
    const { eventReads } = setup({});
    assert.equal((await get(`?org_id=${ORG}&limit=30${qs}`)).status, 200);
    assert.deepEqual(eventReads()[0]?.calls.slice(1), [...UPCOMING_CHAIN(30), ["eq", "org_id", ORG]], qs);
  }
});

test("when=past without org_id is ignored: both campus reads are the upcoming chain", async (t) => {
  fixed(t);
  const { eventReads } = setup({});
  assert.equal((await get("?when=past")).status, 200);
  const reads = eventReads();
  assert.equal(reads.length, 2);
  for (const r of reads) {
    assert.deepEqual(r.calls.slice(1, 6), UPCOMING_CHAIN(50));
    assert.equal(r.calls.some((c) => c[0] === "lt"), false);
  }
});

test("a hidden club, or an org id that isn't a uuid, lists nothing in the past view and reads no event", async (t) => {
  fixed(t);
  for (const [w, org] of [[{ hidden: [ORG] }, ORG], [{}, "not-a-uuid"]] as const) {
    const { eventReads, rpcs } = setup(w);
    const res = await get(`?org_id=${org}&when=past`);
    assert.equal(res.status, 200);
    assert.deepEqual(await items(res), []);
    assert.deepEqual([eventReads().length, rpcs.length], [0, 0]);
  }
});

// ── include: the one linked event (Oct 19, 2026, critique B8 repair) ─────────
// My Calendar reads 180 days ahead; the club lists stop at 60 days / 50 rows
// (upcoming) and 20 rows (past). `include` adds the event a calendar chip
// opened, so the club page can show it instead of "isn't listed anymore".

const EV3 = "eeeeeeee-0000-4000-8000-000000000003";
const FAR = row(EV3, "2027-01-15T01:00:00+00:00", "2027-01-15T05:00:00+00:00");
const OLD = row(EV3, "2026-09-25T23:00:00+00:00", "2026-09-26T02:00:00+00:00");

test("include adds the linked event to a club's list, past the horizon or the row cap, in the list's own order", async (t) => {
  fixed(t);
  // Upcoming: Jan 15 is 88 days out, past the 60-day horizon.
  const up = setup({ events: [ROWS[1], ROWS[0]], included: [FAR] });
  const upRes = await get(`?org_id=${ORG}&limit=50&include=${EV3}`);
  assert.equal(upRes.status, 200);
  const [list, extra, ...more] = up.eventReads();
  assert.equal(more.length, 0);
  assert.deepEqual(list?.calls.slice(1), [...UPCOMING_CHAIN(50), ["eq", "org_id", ORG]], "the list itself is unchanged");
  assert.match(String(extra?.calls[0]?.[1]), /,creator:users!events_creator_id_fkey!inner\(id\)$/, "the club creator embed, as the list");
  assert.deepEqual(extra?.calls.slice(1), [["eq", "id", EV3], ["eq", "org_id", ORG], ["is", "deleted_at", null], ["gte", "ends_at", NOW.toISOString()], ["limit", 1]], "this club's, not ended, not hidden, no horizon");
  assert.deepEqual((await items(upRes)).map((e) => e.id), [EV2, EV1, EV3], "soonest first");
  // It is a full card: counts and attribution like every other row.
  setup({ events: [ROWS[1], ROWS[0]], included: [FAR] });
  const far = (await items(await get(`?org_id=${ORG}&include=${EV3}`))).find((e) => e.id === EV3)!;
  assert.deepEqual([far.going_count, (far.org as { handle: string }).handle], [2, "sae"]);

  // Past: older than the 20 newest.
  const back = setup({ included: [OLD] });
  const backRes = await get(`?org_id=${ORG}&when=past&include=${EV3}`);
  const pastExtra = back.eventReads()[1];
  assert.deepEqual(pastExtra?.calls.slice(1), [["eq", "id", EV3], ["eq", "org_id", ORG], ["is", "deleted_at", null], ["lt", "ends_at", NOW.toISOString()], ["limit", 1]], "ended, not hidden, no 30-day floor");
  assert.deepEqual((await items(backRes)).map((e) => e.id), [EV1, EV2, EV3], "newest first");
});

test("include is ignored when the list already holds it, when it isn't a uuid, without org_id, or for a hidden club", async (t) => {
  fixed(t);
  for (const qs of [`?org_id=${ORG}&include=${EV1}`, `?org_id=${ORG}&include=nope`, `?org_id=${ORG}&when=past&include=`]) {
    const { eventReads } = setup({ included: [FAR] });
    assert.equal((await get(qs)).status, 200);
    assert.equal(eventReads().length, 1, qs);
  }
  const campus = setup({ included: [FAR] });
  await get(`?include=${EV3}`);
  assert.equal(campus.eventReads().some((r) => r.calls.some((c) => c[0] === "eq" && c[1] === "id")), false, "the campus list never takes include");
  const hidden = setup({ hidden: [ORG], included: [FAR] });
  const res = await get(`?org_id=${ORG}&include=${EV3}`);
  assert.deepEqual([await items(res), hidden.eventReads().length], [[], 0]);
});

test("a failed include read keeps the list: 200, the rows as they were, one log", async (t) => {
  const seen = fixed(t);
  setup({ includedError: { code: "XX000", message: "boom" } });
  const res = await get(`?org_id=${ORG}&include=${EV3}`);
  assert.equal(res.status, 200);
  assert.deepEqual((await items(res)).map((e) => e.id), [EV1, EV2]);
  assert.equal(seen.filter((args) => args[0] === "[events GET include]").length, 1);
});

// ── Check-in state ──────────────────────────────────────────────────────────

test("event_checkin_state rides with the RSVP counts on the viewer's client; its rows land on the items", async (t) => {
  fixed(t);
  const { rpcs } = setup({ checkinState: [{ event_id: EV1, is_open: true, viewer_checked_in: true, checked_in_count: 12 }] });
  const list = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual(rpcs.map((r) => r.name).sort(), ["event_checkin_state", "event_rsvp_counts"]);
  assert.deepEqual(rpcs.find((r) => r.name === "event_checkin_state")?.args, { p_event_ids: [EV1, EV2] });
  const fields = (e: Item | undefined) => [e?.checkin_open, e?.checked_in_count, e?.viewer_checked_in];
  assert.deepEqual(fields(list[0]), [true, 12, true]);
  assert.deepEqual(fields(list[1]), [false, null, false], "no row: nothing known");
  // Then visibility (Oct 22, 2026), the icon and the cover's address (Oct 23, 2026), then the
  // four By request keys (Dec 11, 2026); this viewer manages none of them, so no officer keys.
  assert.deepEqual(Object.keys(list[0] ?? {}).slice(-10), [
    "checkin_open", "checked_in_count", "viewer_checked_in", "visibility", "icon", "cover_url",
    "admission", "viewer_request", "viewer_ask", "viewer_invited",
  ]);
});

// ── Restricted accounts (D1, Dec 12, 2026) ──────────────────────────────────

const BAD = "bbbbbbbb-0000-4000-8000-000000000001";

test("nobody restricted: one service read of who is, and every count as the database gave it", async (t) => {
  fixed(t);
  const { reads } = setup({ checkinState: [{ event_id: EV1, is_open: true, viewer_checked_in: false, checked_in_count: 6 }] });
  const list = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual([list[0]?.going_count, list[0]?.interested_count, list[0]?.checked_in_count], [2, 1, 6]);
  assert.equal(reads.filter((r) => r.client === "service" && r.table === "account_restrictions").length, 1);
  assert.equal(reads.some((r) => r.client === "service" && (r.table === "rsvps" || r.table === "event_checkins")), false);
});

test("a restricted account's Going and check-in come off the counts; the from-5 floor applies again", async (t) => {
  fixed(t);
  const state = [
    { event_id: EV1, is_open: true, viewer_checked_in: false, checked_in_count: 6 },
    { event_id: EV2, is_open: false, viewer_checked_in: false, checked_in_count: 9 },
  ];
  const w = {
    checkinState: state,
    restricted: [BAD],
    hiddenRsvps: [{ event_id: EV1, status: "going" }],
    hiddenCheckins: [{ event_id: EV1 }, { event_id: EV1 }, { event_id: EV2 }],
  };
  // Not an officer: 6 - 2 is under 5, so nothing; 9 - 1 is 8.
  const { reads } = setup(w);
  const list = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual([list[0]?.going_count, list[0]?.interested_count, list[0]?.checked_in_count], [1, 1, null]);
  assert.deepEqual([list[1]?.going_count, list[1]?.interested_count, list[1]?.checked_in_count], [2, 1, 8]);
  const hidden = reads.find((r) => r.client === "service" && r.table === "rsvps");
  assert.deepEqual(hidden?.calls.find((c) => c[0] === "in" && c[1] === "user_id"), ["in", "user_id", [BAD]]);
  const hiddenHere = reads.find((r) => r.client === "cookie" && r.table === "event_checkins" && r.calls.some((c) => c[0] === "in" && c[1] === "user_id"));
  assert.deepEqual(hiddenHere?.calls.find((c) => c[0] === "in" && c[1] === "user_id"), ["in", "user_id", [BAD]]);
  assert.equal(reads.some((r) => r.client === "service" && r.table === "event_checkins"), false);
  // An officer of the club gets the exact number.
  setup({ ...w, officer: true });
  const mine = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual([mine[0]?.going_count, mine[0]?.checked_in_count], [1, 4]);
});

// ── Cover photos (Oct 23, 2026, event covers, batch B1) ─────────────────────

test("a row's cover_key leaves as cover_url, the address only; the key is never in the answer", async (t) => {
  fixed(t);
  const cover = `orgs/${ORG}/events/3f0e7c1a-1b2c-4d5e-8f90-a1b2c3d4e5f6.png`;
  const { eventReads } = setup({ events: [{ ...ROWS[0], cover_key: cover }, { ...ROWS[1], cover_key: null }] });
  const res = await get(`?org_id=${ORG}`);
  const text = await res.clone().text();
  const list = await items(res);
  assert.equal(list[0]?.cover_url, `/api/events/${EV1}/cover?v=3f0e7c1a-1b2c-4d5e-8f90-a1b2c3d4e5f6.png`);
  assert.equal(list[1]?.cover_url, null);
  assert.equal(text.includes(cover), false, "the storage key stays on the server");
  assert.equal(text.includes("cover_key"), false);
  // The read selects the column (EVENT_ROW_COLUMNS) on the viewer's client.
  const select = eventReads()[0]?.calls.find((c) => c[0] === "select")?.[1];
  assert.match(String(select), /,cover_key,/);
});

test("a failed state read (check-in not installed yet): 200, every item 'nothing known', the counts kept, a code-only log", async (t) => {
  for (const code of ["PGRST202", "XX000"]) {
    const seen = fixed(t);
    setup({ checkinStateError: { code, message: `event_checkin_state({${EV1},${EV2}}) for ${ME}` } });
    const res = await get(`?org_id=${ORG}&when=past`);
    assert.equal(res.status, 200, code);
    const list = await items(res);
    assert.equal(list.length, 2);
    for (const e of list) {
      assert.deepEqual([e.checkin_open, e.checked_in_count, e.viewer_checked_in], [false, null, false]);
      assert.deepEqual([e.going_count, e.interested_count], [2, 1]);
    }
    assert.deepEqual(seen, [["[events GET checkin state]", { code }]]);
    t.mock.reset();
  }
});

test("every answer, refusals included, says no-store", async (t) => {
  fixed(t);
  for (const [w, qs, status] of [
    [{}, `?org_id=${ORG}`, 200],
    [{}, "", 200],
    [{ user: null }, "", 401],
    [{ hiddenError: { code: "XX000", message: "boom" } }, "", 500],
    [{}, "?campus=nowhere", 400],
  ] as const) {
    setup(w);
    const res = await get(qs);
    assert.equal(res.status, status, JSON.stringify([w, qs]));
    assert.equal(res.headers.get("cache-control"), "no-store", JSON.stringify([w, qs]));
  }
});

// ── Who came this term, By request and invited clubs (Dec 11, 2026) ─────────

const TERM_START = "2026-08-01T04:00:00.000Z"; // Aug 1, midnight in Indianapolis

test("when=term: owner and officers only; anyone else is 403 officers_only and reads no event", async (t) => {
  fixed(t);
  for (const termRole of [null, "member", "moderator"]) {
    const { eventReads } = setup({ termRole });
    const res = await get(`?org_id=${ORG}&when=term`);
    assert.equal(res.status, 403, String(termRole));
    assert.equal(((await res.json()) as { code: string }).code, "officers_only");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(eventReads().length, 0);
  }
});

test("when=term for an officer: ended since the term began, newest first, hidden ones included and marked", async (t) => {
  fixed(t);
  const hidden = { ...ROWS[1], deleted_at: "2026-10-12T00:00:00+00:00" };
  const { eventReads } = setup({ termRole: "admin", officer: true, events: [ROWS[0], hidden] });
  const res = await get(`?org_id=${ORG}&when=term&limit=200`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { term_start: string; events: Item[] };
  assert.equal(body.term_start, TERM_START);
  const [read, ...more] = eventReads();
  assert.equal(more.length, 0);
  assert.deepEqual(read?.calls.slice(1), [
    ["lt", "ends_at", NOW.toISOString()],
    ["gte", "ends_at", TERM_START],
    ["order", "starts_at", { ascending: false }],
    ["limit", 200],
    ["eq", "org_id", ORG],
  ], "no deleted_at filter in the term view");
  assert.deepEqual(body.events.map((e) => [e.id, e.deleted]), [[EV1, false], [EV2, true]]);
  assert.equal(JSON.stringify(body).includes("deleted_at"), false, "the column itself is never sent");
  // The other views carry no term_start and no `deleted`.
  setup({});
  const past = (await (await get(`?org_id=${ORG}&when=past`)).json()) as { term_start?: string; events: Item[] };
  assert.equal("term_start" in past, false);
  assert.equal("deleted" in (past.events[0] ?? {}), false);
});

test("an open Everyone page costs no By request read at all", async (t) => {
  fixed(t);
  const { reads } = setup({});
  await get(`?org_id=${ORG}`);
  assert.equal(reads.some((r) => r.table === "event_requests" || r.table === "event_invited_clubs"), false);
});

test("By request: the viewer's own request sets viewer_ask; host members never ask", async (t) => {
  const seen = fixed(t);
  const asking = ROWS.map((r) => ({ ...r, admission: "request" }));
  setup({ events: asking, ownRequests: [{ event_id: EV1, status: "pending" }] });
  const list = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual(list.map((e) => [e.admission, e.viewer_request, e.viewer_ask]), [
    ["request", "pending", "requested"],
    ["request", null, "ask"],
  ]);
  assert.equal("pending_requests" in (list[0] ?? {}), false, "nobody but officers sees a count");
  setup({ events: asking, hostMember: true });
  const member = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual(member.map((e) => e.viewer_ask), [null, null]);
  // A failed own-requests read is not fatal: 200, "never asked", one code-only log.
  setup({ events: asking, ownRequestsError: { code: "XX000", message: "boom" } });
  const res = await get(`?org_id=${ORG}`);
  assert.equal(res.status, 200);
  assert.deepEqual(seen.filter((a) => a[0] === "[events GET own requests]"), [["[events GET own requests]", { code: "XX000" }]]);
});

test("officer rows: an exact pending count per By request event and the invited clubs", async (t) => {
  fixed(t);
  const events = [{ ...ROWS[0], admission: "request", visibility: "invited" }, ROWS[1]];
  setup({ events, officer: true, pending: { [EV1]: 3 }, invitedPairs: [{ event_id: EV1, org_id: CLUB }] });
  const list = await items(await get(`?org_id=${ORG}`));
  assert.equal(list[0]?.pending_requests, 3);
  assert.equal(list[1]?.pending_requests, 0);
  assert.deepEqual(list[0]?.invited_clubs, [{ id: CLUB, name: "Night Runners", handle: "nightrunners" }]);
  assert.deepEqual(list[1]?.invited_clubs, []);
  assert.equal(list[0]?.viewer_ask, null, "officers never ask");
  assert.equal(list[0]?.visibility, "invited");
});

test("invited: viewer_invited when a club the viewer is in is on the list", async (t) => {
  fixed(t);
  const events = [{ ...ROWS[0], visibility: "invited" }, ROWS[1]];
  setup({ events, invitedPairs: [{ event_id: EV1, org_id: CLUB }], viewerClubs: [CLUB] });
  const list = await items(await get(`?org_id=${ORG}`));
  assert.deepEqual(list.map((e) => e.viewer_invited), [true, false]);
});

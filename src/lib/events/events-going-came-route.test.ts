/**
 * GET /api/events?org_id=&when=past: how many who said Going came (Dec 11,
 * 2026, launch check A6). On a club's Past events, the events the viewer
 * runs (owner or admin) carry `going_checked_in_count`, the overlap of the
 * Going RSVPs and the check-ins, as the last key. Everyone else gets null;
 * the upcoming list has no such key; a failed read, or one that reaches the
 * row cap, gives null (the card then says the total, as before).
 * D1 (Dec 12, 2026): both reads embed an id-only INNER users join, so RLS
 * drops a suspended or banned person's rows, as on the attendee list.
 *
 * Run with:
 *   node --test src/lib/events/events-going-came-route.test.ts
 *
 * The same resolve hook and fakes as events-list-route.test.ts.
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
if (typeof registerHooks !== "function") throw new Error("events-going-came-route.test.ts needs Node >= 22.15 (module.registerHooks)");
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

// ── The world: one club, two of its past events ─────────────────────────────

const ME = "11111111-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const EV1 = "eeeeeeee-0000-4000-8000-000000000001";
const EV2 = "eeeeeeee-0000-4000-8000-000000000002";
const NOW = new Date("2026-10-19T20:00:00.000Z");
const U = (n: number) => `aaaaaaaa-0000-4000-8000-00000000000${n}`;

const row = (id: string, startsAt: string, endsAt: string) => ({
  id,
  org_id: ORG,
  creator_id: ME,
  title: `Event ${id.slice(-1)}`,
  description: "",
  starts_at: startsAt,
  ends_at: endsAt,
  location: "The Union",
  created_at: "2026-10-01T00:00:00+00:00",
  creator: { id: ME },
});
const ROWS = [row(EV1, "2026-10-17T23:00:00+00:00", "2026-10-18T02:00:00+00:00"), row(EV2, "2026-10-10T23:00:00+00:00", "2026-10-11T02:00:00+00:00")];

type Err = { code: string; message: string };
type World = {
  /** The viewer is an owner of the club. */
  officer?: boolean;
  going?: unknown[];
  goingError?: Err;
  here?: unknown[];
  hereError?: Err;
};
type Call = [string, ...unknown[]];
type Read = { client: "cookie" | "service"; table: string; calls: Call[] };

function setup(w: World) {
  const reads: Read[] = [];
  const answer = (r: Read): { data: unknown; error: unknown } => {
    const { client, table, calls } = r;
    const has = (name: string, arg?: unknown) => calls.some((c) => c[0] === name && (arg === undefined || c[1] === arg));
    if (client === "cookie" && table === "users") {
      return { data: { school: "IU Indianapolis", campus_id: "indianapolis", school_system: "iu" }, error: null };
    }
    if (client === "service" && table === "orgs") {
      if (has("not")) return { data: [], error: null };
      if (has("select", "id")) return { data: [{ id: ORG }], error: null };
      return { data: [{ id: ORG, handle: "sae", name: "SAE", logo_url: null, verified: true }], error: null };
    }
    // D1 (Dec 12, 2026): nobody is restricted here, so every count stays.
    if (client === "service" && table === "account_restrictions") return { data: [], error: null };
    if (client === "cookie" && table === "events") return { data: has("is", "org_id") ? [] : ROWS, error: null };
    if (client === "cookie" && table === "org_members") return { data: w.officer ? [{ org_id: ORG, role: "owner" }] : [], error: null };
    if (client === "cookie" && table === "rsvps" && has("eq", "status")) {
      return w.goingError ? { data: null, error: w.goingError } : { data: w.going ?? [], error: null };
    }
    if (client === "cookie" && table === "rsvps") return { data: [], error: null };
    if (client === "cookie" && table === "event_checkins") {
      return w.hereError ? { data: null, error: w.hereError } : { data: w.here ?? [], error: null };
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
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from: from("cookie"),
    rpc: async (name: string, args: { p_event_ids: string[] }) => {
      if (name === "event_rsvp_counts") {
        return { data: args.p_event_ids.map((event_id) => ({ event_id, going_count: 3, maybe_count: 0 })), error: null };
      }
      if (name === "event_checkin_state") {
        return { data: args.p_event_ids.map((event_id) => ({ event_id, is_open: false, viewer_checked_in: false, checked_in_count: 3 })), error: null };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };
  (globalThis as unknown as { __list: unknown }).__list = { cookie, service: { from: from("service") } };
  return { reads };
}

type Item = Record<string, unknown> & { id: string };
const list = async (qs: string) => {
  const res = await GET(new Request(`http://vibe.test/api/events${qs}`));
  assert.equal(res.status, 200);
  return ((await res.json()) as { events: Item[] }).events;
};
const PAST = `?org_id=${ORG}&when=past`;

/** Date is fixed; the route's error logs are kept to check. */
function fixed(t: TestContext): unknown[][] {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const seen: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    seen.push(args);
  });
  return seen;
}

// ── The cases ───────────────────────────────────────────────────────────────

test("an officer's past view: going_checked_in_count is the overlap of Going and checked in, the last key", async (t) => {
  fixed(t);
  const { reads } = setup({
    officer: true,
    // EV1: three said Going, two of them came, plus one who hadn't. EV2: the one who came hadn't said Going.
    going: [{ event_id: EV1, user_id: U(1) }, { event_id: EV1, user_id: U(2) }, { event_id: EV1, user_id: U(3) }, { event_id: EV2, user_id: U(1) }],
    here: [{ event_id: EV1, user_id: U(1) }, { event_id: EV1, user_id: U(3) }, { event_id: EV1, user_id: U(4) }, { event_id: EV2, user_id: U(2) }],
  });
  const items = await list(PAST);
  assert.deepEqual(items.map((e) => e.going_checked_in_count), [2, 0]);
  assert.equal(Object.keys(items[0] ?? {}).at(-1), "going_checked_in_count");
  // Going RSVPs only, ids only, capped; on the viewer's client. The id-only
  // INNER users join (D1) lets RLS drop restricted people, as the list does.
  const going = reads.find((x) => x.table === "rsvps" && x.calls.some((c) => c[0] === "eq" && c[1] === "status"));
  assert.deepEqual([going?.client, going?.calls], [
    "cookie",
    [["select", "event_id,user_id,user:users!rsvps_user_id_fkey!inner(id)"], ["in", "event_id", [EV1, EV2]], ["eq", "status", "going"], ["limit", 1000]],
  ]);
  const here = reads.find((x) => x.client === "cookie" && x.table === "event_checkins");
  assert.deepEqual([here?.client, here?.calls], [
    "cookie",
    [["select", "event_id,user_id,user:users!event_checkins_user_id_fkey!inner(id)"], ["in", "event_id", [EV1, EV2]], ["limit", 1000]],
  ]);
});

test("a non-officer's past view: null on every item, and neither read is made", async (t) => {
  fixed(t);
  const { reads } = setup({ officer: false, going: [{ event_id: EV1, user_id: U(1) }], here: [{ event_id: EV1, user_id: U(1) }] });
  assert.deepEqual((await list(PAST)).map((e) => e.going_checked_in_count), [null, null]);
  assert.equal(reads.some((x) => x.client === "cookie" && x.table === "event_checkins"), false);
  assert.equal(reads.some((x) => x.table === "rsvps" && x.calls.some((c) => c[0] === "eq" && c[1] === "status")), false);
});

test("the upcoming list has no going_checked_in_count key, officer or not", async (t) => {
  fixed(t);
  for (const officer of [true, false]) {
    const { reads } = setup({ officer, going: [], here: [] });
    const items = await list(`?org_id=${ORG}`);
    assert.ok(items.length > 0);
    for (const e of items) assert.equal("going_checked_in_count" in e, false, String(officer));
    assert.equal(reads.some((x) => x.client === "cookie" && x.table === "event_checkins"), false);
  }
});

test("a failed read of either table gives null and logs the code only", async (t) => {
  for (const w of [
    { goingError: { code: "XX000", message: `rsvps for ${ME}` }, here: [] },
    { going: [], hereError: { code: "42501", message: `event_checkins for ${ME}` } },
  ] as World[]) {
    const seen = fixed(t);
    setup({ officer: true, ...w });
    assert.deepEqual((await list(PAST)).map((e) => e.going_checked_in_count), [null, null]);
    const code = (w.goingError ?? w.hereError)?.code;
    assert.deepEqual(seen, [["[events GET going came]", { code }]]);
    t.mock.reset();
  }
});

test("a read that reaches the 1000-row cap gives null (the overlap could be short)", async (t) => {
  fixed(t);
  const many = Array.from({ length: 1000 }, (_, i) => ({ event_id: EV1, user_id: `u${i}` }));
  for (const w of [{ going: many, here: [{ event_id: EV1, user_id: "u1" }] }, { going: [{ event_id: EV1, user_id: "u1" }], here: many }]) {
    setup({ officer: true, ...w });
    assert.deepEqual((await list(PAST)).map((e) => e.going_checked_in_count), [null, null]);
  }
});

/**
 * Requests to go (event-requests.ts), Dec 11, 2026: how the database's words
 * become HTTP answers, the officers' list shape, who hears "New requests to
 * go", and the two notice writers against a fake service client.
 *
 * Run with: node --test src/lib/events/event-requests.test.ts
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
const STUBS: Record<string, string> = {
  "@/lib/notify/insert-notice": stub(
    "export async function insertNotice(rows, opts) { return globalThis.__insert(rows, opts); }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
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

const M = await import("./event-requests");
const { REQUEST_COPY } = await import("./request-copy");
const G = globalThis as unknown as Record<string, unknown>;

// Made-up ids only.
const ORG = "11111111-1111-4111-8111-111111111111";
const EV = "22222222-2222-4222-8222-222222222222";
const ASKER = "33333333-3333-4333-8333-333333333333";
const OWNER = "44444444-4444-4444-8444-444444444444";
const OFF1 = "55555555-5555-4555-8555-555555555555";
const OFF2 = "66666666-6666-4666-8666-666666666666";
const OFF3 = "77777777-7777-4777-8777-777777777777";

test("askAnswer: every word of event_request_ask, as contract 7.6 says", () => {
  assert.deepEqual(M.askAnswer("asked"), { ok: true, request: "pending" });
  assert.deepEqual(M.askAnswer("already"), { ok: true, request: "pending" });
  assert.deepEqual(M.askAnswer("approved"), { ok: true, request: "approved" });
  const r = (w: string) => {
    const a = M.askAnswer(w);
    assert.equal(a.ok, false, w);
    return a.ok ? null : [a.status, a.code];
  };
  assert.deepEqual(r("declined"), [409, "request_declined"]);
  assert.deepEqual(r("not_needed"), [409, "request_not_needed"]);
  assert.deepEqual(r("not_found"), [404, "not_found"]);
  assert.deepEqual(r("unavailable"), [403, "event_unavailable"]);
  assert.deepEqual(r("ended"), [409, "event_ended"]);
  assert.deepEqual(r("restricted"), [403, "account_restricted"]);
  assert.deepEqual(r("terms_required"), [403, "terms_required"]);
  for (const junk of ["", "ok", null, undefined, 1]) assert.deepEqual(M.askAnswer(junk), { ok: false, status: 500, code: "request_failed", message: "Request failed" });
  // The words come from the one copy file.
  const declined = M.askAnswer("declined");
  assert.equal(!declined.ok && declined.message, REQUEST_COPY.declinedRefusal);
  const unavailable = M.askAnswer("unavailable");
  assert.equal(!unavailable.ok && unavailable.message, REQUEST_COPY.unavailable);
});

test("resolveAnswer: every word of event_request_resolve", () => {
  assert.deepEqual(M.resolveAnswer("approved"), { ok: true, status: "approved" });
  assert.deepEqual(M.resolveAnswer("declined"), { ok: true, status: "declined" });
  const r = (w: string) => {
    const a = M.resolveAnswer(w);
    return a.ok ? null : [a.status, a.code, a.message];
  };
  assert.deepEqual(r("not_found"), [404, "request_not_found", REQUEST_COPY.requestGone]);
  assert.deepEqual(r("not_pending"), [409, "request_not_pending", REQUEST_COPY.notPending]);
  assert.deepEqual(r("ended"), [409, "event_ended", REQUEST_COPY.ended]);
  assert.deepEqual(r("unavailable"), [409, "approve_unavailable", REQUEST_COPY.approveUnavailable]);
  assert.deepEqual(r("forbidden"), [403, "officers_only", REQUEST_COPY.officersOnly]);
  assert.equal(r("restricted")?.[1], "account_restricted");
  assert.equal(r("weird")?.[0], 500);
});

test("requestAction: approve or decline, nothing else", () => {
  assert.equal(M.requestAction({ action: "approve" }), "approve");
  assert.equal(M.requestAction({ action: "decline" }), "decline");
  for (const b of [null, {}, { action: "Approve" }, { action: "delete" }, "approve", []]) assert.equal(M.requestAction(b), null);
});

test("shapeRequestRows: waiting and not approved, oldest first; blocked, unreadable and odd rows left out", () => {
  const rows = [
    { user_id: "b", status: "pending", asked_at: "2026-12-11T10:05:00Z" },
    { user_id: "a", status: "pending", asked_at: "2026-12-11T10:00:00Z" },
    { user_id: "d", status: "declined", asked_at: "2026-12-11T09:00:00Z" },
    { user_id: "x", status: "pending", asked_at: "2026-12-11T09:00:00Z" }, // blocked pair
    { user_id: "gone", status: "pending", asked_at: "2026-12-11T09:00:00Z" }, // RLS hid the account
    { user_id: "c", status: "approved", asked_at: "2026-12-11T09:00:00Z" }, // Going, not a request
    { user_id: "a", status: "declined", asked_at: "2026-12-11T09:00:00Z" }, // a duplicate
    { user_id: 7, status: "pending", asked_at: "2026-12-11T09:00:00Z" },
  ];
  const profiles = ["a", "b", "c", "d", "x"].map((id) => ({ id, name: `N${id}`, handle: id, avatar_url: null, major: "", year: 2027 }));
  const out = M.shapeRequestRows(rows, profiles, new Set(["x"]));
  assert.deepEqual(out.waiting.map((r) => r.user_id), ["a", "b"]);
  assert.deepEqual(out.declined.map((r) => r.user_id), ["d"]);
  assert.deepEqual(out.waiting[0], {
    user_id: "a", name: "Na", handle: "a", avatar_url: null, major: null, year: "2027", asked_at: "2026-12-11T10:00:00Z", status: "pending",
  });
});

test("planOfficerRequestNotices: officers minus the asker, block pairs, restricted, and those with an unread one", () => {
  const to = M.planOfficerRequestNotices({
    officers: [OWNER, OFF1, OFF2, OFF3, ASKER, OWNER.toUpperCase()],
    askerId: ASKER,
    blocked: new Set([OFF1]),
    restricted: new Set([OFF2]),
    unread: new Set([OFF3]),
  });
  assert.deepEqual(to, [OWNER]);
});

// ── Against a fake service client ────────────────────────────────────────────

type Q = { table: string; calls: unknown[][] };
const METHODS = ["select", "eq", "in", "is", "lte", "or", "order", "limit", "maybeSingle"];
const has = (q: Q, m: string, ...args: unknown[]) =>
  q.calls.some((c) => c[0] === m && args.every((a, i) => JSON.stringify(c[i + 1]) === JSON.stringify(a)));

function fakeService(answer: (q: Q) => { data?: unknown; error?: { code: string } | null }) {
  const queries: Q[] = [];
  const client = {
    from(table: string) {
      const q: Q = { table, calls: [] };
      queries.push(q);
      const b: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          Promise.resolve().then(() => ({ data: answer(q).data ?? null, error: answer(q).error ?? null })).then(ok, bad),
      };
      for (const m of METHODS) b[m] = (...args: unknown[]) => (q.calls.push([m, ...args]), b);
      return b;
    },
  };
  return { client, queries };
}

function officersWorld(opts: { blocks?: Array<[string, string]>; restricted?: string[]; unread?: string[]; fail?: string }) {
  const inserts: Array<Array<Record<string, unknown>>> = [];
  G.__insert = (rows: Array<Record<string, unknown>>) => {
    inserts.push(rows);
    return { ok: true, inserted: rows.length, skipped: 0 };
  };
  const svc = fakeService((q) => {
    if (opts.fail === q.table) return { error: { code: "XX000" } };
    if (q.table === "orgs") return { data: { owner_id: OWNER } };
    if (q.table === "org_members") return { data: [{ user_id: OFF1, role: "admin" }, { user_id: OFF2, role: "admin" }, { user_id: OWNER, role: "owner" }] };
    if (q.table === "blocks") {
      const rows = (opts.blocks ?? []).map(([blocker_id, blocked_id]) => ({ blocker_id, blocked_id }));
      if (has(q, "eq", "blocker_id", ASKER)) return { data: rows.filter((r) => r.blocker_id === ASKER) };
      return { data: rows.filter((r) => r.blocked_id === ASKER) };
    }
    if (q.table === "account_restrictions") return { data: (opts.restricted ?? []).map((user_id) => ({ user_id })) };
    if (q.table === "notifications") return { data: (opts.unread ?? []).map((user_id) => ({ user_id })) };
    return { data: [] };
  });
  return { inserts, ...svc };
}

const ASK = { eventId: EV, orgId: ORG, askerId: ASKER, eventTitle: "Game night", eventStartsAt: "2026-12-12T23:00:00Z" };

test("notifyOfficersOfEventRequest: one row per officer who should hear, naming the event", async () => {
  const w = officersWorld({ blocks: [[OFF2, ASKER]], unread: [OWNER] });
  await M.notifyOfficersOfEventRequest(w.client as never, ASK);
  assert.equal(w.inserts.length, 1);
  assert.deepEqual(w.inserts[0], [
    { userId: OFF1, type: "event_request", actorId: ASKER, orgId: ORG, eventId: EV, eventTitle: "Game night", eventStartsAt: ASK.eventStartsAt },
  ]);
  const unread = w.queries.find((q) => q.table === "notifications")!;
  assert.ok(has(unread, "eq", "type", "event_request") && has(unread, "eq", "event_id", EV) && has(unread, "is", "read_at", null));
});

test("notifyOfficersOfEventRequest: a failed read sends nothing and never throws", async () => {
  for (const table of ["blocks", "account_restrictions", "notifications", "org_members"]) {
    const w = officersWorld({ fail: table });
    const quiet = console.error;
    console.error = () => {};
    try {
      await M.notifyOfficersOfEventRequest(w.client as never, ASK);
    } finally {
      console.error = quiet;
    }
    assert.equal(w.inserts.length, 0, table);
  }
});

test("notifyApproved: one 'You're in' per asker, never to the officer, once each", async () => {
  const inserts: Array<Array<Record<string, unknown>>> = [];
  G.__insert = (rows: Array<Record<string, unknown>>) => (inserts.push(rows), { ok: true, inserted: rows.length, skipped: 0 });
  const res = await M.notifyApproved({} as never, {
    eventId: EV, orgId: ORG, officerId: OFF1, userIds: [ASKER, ASKER, OFF1, ""], eventTitle: "Game night", eventStartsAt: null,
  });
  assert.deepEqual(res, { notified: 1 });
  assert.deepEqual(inserts[0], [
    { userId: ASKER, type: "event_request_approved", actorId: OFF1, orgId: ORG, eventId: EV, eventTitle: "Game night", eventStartsAt: null },
  ]);
  assert.deepEqual(await M.notifyApproved({} as never, { eventId: EV, orgId: ORG, officerId: OFF1, userIds: [], eventTitle: null, eventStartsAt: null }), { notified: 0 });
});

test("loadEventRequests: rows by service, profiles by the officer's client, blocked left out; a failed read is not ok", async () => {
  const service = fakeService((q) =>
    q.table === "event_requests"
      ? { data: [{ user_id: ASKER, status: "pending", asked_at: "2026-12-11T10:00:00Z" }, { user_id: OFF3, status: "declined", asked_at: "2026-12-11T09:00:00Z" }] }
      : { data: [] },
  );
  const viewer = fakeService((q) => {
    if (q.table === "blocks") return { data: [{ blocker_id: OFF3, blocked_id: OFF1 }] };
    if (q.table === "users") return { data: [{ id: ASKER, name: "A", handle: "a", avatar_url: null, major: null, year: null }, { id: OFF3, name: "B", handle: "b" }] };
    return { data: [] };
  });
  const out = await M.loadEventRequests(service.client as never, viewer.client as never, EV, OFF1);
  assert.ok(out.ok);
  assert.deepEqual(out.ok && out.waiting.map((r) => r.user_id), [ASKER]);
  assert.deepEqual(out.ok && out.declined, []);
  const rows = service.queries.find((q) => q.table === "event_requests")!;
  assert.ok(has(rows, "in", "status", ["pending", "declined"]) && has(rows, "eq", "event_id", EV));
  assert.equal(service.queries.some((q) => q.table === "users"), false, "names never come from the service role");

  const broken = fakeService((q) => (q.table === "users" ? { error: { code: "XX000" } } : { data: [] }));
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await M.loadEventRequests(service.client as never, broken.client as never, EV, OFF1), { ok: false });
  } finally {
    console.error = quiet;
  }
});

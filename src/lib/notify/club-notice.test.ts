/**
 * Club notices (club-notice.ts), Dec 9, 2026, plan 4D: who hears a new event
 * or a Board post, and the one-push-a-day limit per club shared by both.
 *
 * Run with: node --test src/lib/notify/club-notice.test.ts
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
const G = globalThis as unknown as Record<string, unknown>;
const STUBS: Record<string, string> = {
  "@/lib/notify/insert-notice": stub("export async function insertNotice(rows, opts) { return globalThis.__insert(rows, opts); }"),
  "@/lib/notify/club-mute": stub("export async function clubMutedUsers() { return new Set(globalThis.__muted ?? []); }"),
  "@/lib/safety/hidden-users": stub(
    "export async function loadHiddenUsers() { return globalThis.__blocksFail ? { ok: false, error: 1 } : { ok: true, hidden: { blocked: new Set(globalThis.__blocked ?? []), muted: new Set(), ids: [] } }; }",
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

const M = await import("./club-notice");

test("only an exact Everyone event reaches followers; invited clubs reach their members; anything odd reaches members", () => {
  assert.equal(M.audienceForEvent("everyone"), "members_and_followers");
  assert.equal(M.audienceForEvent("invited"), "members_and_invited");
  // Fail closed (Dec 11, 2026): a value this build doesn't know never reaches followers.
  for (const v of ["members", undefined, null, "", "Everyone", "junk"]) assert.equal(M.audienceForEvent(v), "members", String(v));
});

test("the day starts at campus midnight, DST included", () => {
  // 3 PM in Indianapolis, Dec 10 (EST, UTC-5): midnight was 05:00Z.
  assert.equal(M.clubNoticeDayStart(Date.parse("2026-12-10T20:00:00Z")), "2026-12-10T05:00:00.000Z");
  // 11 PM Dec 9 on campus is still Dec 9 there, though Dec 10 in UTC.
  assert.equal(M.clubNoticeDayStart(Date.parse("2026-12-10T04:00:00Z")), "2026-12-09T05:00:00.000Z");
  // Summer (EDT, UTC-4).
  assert.equal(M.clubNoticeDayStart(Date.parse("2026-07-01T16:00:00Z")), "2026-07-01T04:00:00.000Z");
  // The fall-back day: midnight was still EDT.
  assert.equal(M.clubNoticeDayStart(Date.parse("2026-11-01T20:00:00Z")), "2026-11-01T04:00:00.000Z");
});

test("the plan drops the author, muted, blocked and restricted; noticed today goes quiet", () => {
  const plan = M.planClubNotice({
    candidates: ["a", "b", "me", "m", "x", "r", "t", "a", 7, ""],
    authorId: "me",
    muted: new Set(["m"]),
    blocked: new Set(["x"]),
    restricted: new Set(["r"]),
    noticedToday: new Set(["t", "m"]),
  });
  assert.deepEqual(plan, { loud: ["a", "b"], quiet: ["t"] });
});

// ── The send, against a fake service client ──────────────────────────────────

type Call = [string, ...unknown[]];
type Q = { table: string; calls: Call[] };
const METHODS = ["select", "eq", "in", "is", "or", "order", "range", "lte", "gte", "gt", "delete"];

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

const has = (q: Q, m: string, ...args: unknown[]) =>
  q.calls.some((c) => c[0] === m && args.every((a, i) => JSON.stringify(c[i + 1]) === JSON.stringify(a)));

/**
 * `today`: people with an earlier club notice today whose push went (or is
 * owed). `todaySkipped`: people whose earlier notice's push was skipped.
 */
function world(opts: {
  members: string[];
  followers?: string[];
  today?: string[];
  todaySkipped?: string[];
  restricted?: string[];
  /** Members of other clubs, by club id (invited clubs). */
  clubs?: Record<string, string[] | "fail">;
}) {
  const inserts: Array<{ rows: Array<{ userId: string; type: string }>; opts: { kick?: boolean } }> = [];
  G.__insert = (rows: Array<{ userId: string; type: string }>, o: { kick?: boolean }) => {
    inserts.push({ rows, opts: o ?? {} });
    return { ok: true, inserted: rows.length, skipped: 0 };
  };
  const svc = fakeService((q) => {
    if (q.table === "org_members") {
      for (const [id, people] of Object.entries(opts.clubs ?? {})) {
        if (!has(q, "eq", "org_id", id)) continue;
        return people === "fail" ? { error: { code: "XX000" } } : { data: people.map((user_id) => ({ user_id })) };
      }
      return { data: opts.members.map((user_id) => ({ user_id })) };
    }
    if (q.table === "org_followers") return { data: (opts.followers ?? []).map((user_id) => ({ user_id })) };
    if (q.table === "account_restrictions") return { data: (opts.restricted ?? []).map((user_id) => ({ user_id })) };
    if (q.table === "notifications" && has(q, "select", "id, user_id")) {
      const rows = [...(opts.today ?? []), ...(opts.todaySkipped ?? [])];
      return { data: rows.map((user_id) => ({ id: `n-${user_id}`, user_id })) };
    }
    if (q.table === "notifications" && has(q, "select", "id")) return { data: [{ id: "n-quiet" }] };
    // The outbox read: only rows not skipped (the server applies the is-null filter).
    if (q.table === "push_outbox" && has(q, "select", "notification_id") && has(q, "is", "skipped_reason", null)) {
      return { data: (opts.today ?? []).map((u) => ({ notification_id: `n-${u}` })) };
    }
    return { data: [] };
  });
  return { inserts, ...svc };
}

const NOW = Date.parse("2026-12-10T20:00:00Z");
const EVENT = { kind: "event_new" as const, orgId: "org", authorId: "me", eventId: "ev", eventTitle: "Rush", eventStartsAt: "2026-12-12T23:00:00Z" };

test("an Everyone event: members and followers once each, the first notice today pushes", async () => {
  G.__muted = ["m"];
  G.__blocked = ["x"];
  G.__blocksFail = false;
  const w = world({ members: ["me", "a", "m"], followers: ["a", "f", "x", "t"], today: ["t"], restricted: [] });
  const res = await M.sendClubNotice(w.client as never, { ...EVENT, audience: "members_and_followers" }, NOW);
  assert.deepEqual(res, { loud: 2, quiet: 1, failed: false });
  const [quiet, loud] = w.inserts;
  assert.deepEqual(quiet.rows.map((r) => r.userId), ["t"]);
  assert.equal(quiet.opts.kick, false, "the quiet rows never kick a drain");
  assert.deepEqual(loud.rows.map((r) => r.userId), ["a", "f"]);
  assert.ok(loud.rows.every((r) => r.type === "event_new"));
  // The quiet row's queued push is taken back, by its notification id.
  const outbox = w.queries.find((q) => q.table === "push_outbox" && has(q, "delete"));
  assert.ok(outbox && has(outbox, "in", "notification_id", ["n-quiet"]));
  // The day's count reads both kinds from campus midnight.
  const today = w.queries.find((q) => q.table === "notifications" && has(q, "select", "id, user_id"))!;
  assert.ok(has(today, "in", "type", ["event_new", "board_post"]));
  assert.ok(has(today, "gte", "created_at", "2026-12-10T05:00:00.000Z"));
});

test("a Board post reaches members only, never followers; a restricted member is skipped", async () => {
  G.__muted = [];
  G.__blocked = [];
  const w = world({ members: ["me", "a", "r"], followers: ["f"], restricted: ["r"] });
  const res = await M.sendClubNotice(w.client as never, { kind: "board_post", orgId: "org", authorId: "me", messageId: "msg" }, NOW);
  assert.deepEqual(res, { loud: 1, quiet: 0, failed: false });
  assert.equal(w.queries.some((q) => q.table === "org_followers"), false);
  assert.deepEqual(w.inserts[0].rows, [{ userId: "a", type: "board_post", actorId: "me", orgId: "org", messageId: "msg" }]);
  assert.equal(w.queries.some((q) => q.table === "push_outbox" && has(q, "delete")), false);
});

test("an earlier notice today whose push was skipped does not make the next one quiet", async () => {
  G.__muted = [];
  G.__blocked = [];
  // "s" had this morning's new event skipped (New events switched off);
  // "t" really got a push this morning.
  const w = world({ members: ["me", "s", "t"], todaySkipped: ["s"], today: ["t"] });
  const res = await M.sendClubNotice(w.client as never, { kind: "board_post", orgId: "org", authorId: "me", messageId: "msg" }, NOW);
  assert.deepEqual(res, { loud: 1, quiet: 1, failed: false });
  const [quiet, loud] = w.inserts;
  assert.deepEqual(quiet.rows.map((r) => r.userId), ["t"]);
  assert.deepEqual(loud.rows.map((r) => r.userId), ["s"]);
  const read = w.queries.find((q) => q.table === "push_outbox" && has(q, "select", "notification_id"))!;
  assert.ok(has(read, "in", "notification_id", ["n-t", "n-s"]));
});

test("blocks that can't be read send nothing", async () => {
  G.__blocksFail = true;
  const w = world({ members: ["me", "a"] });
  const res = await M.sendClubNotice(w.client as never, { ...EVENT, audience: "members" }, NOW);
  assert.deepEqual(res, { loud: 0, quiet: 0, failed: true });
  assert.equal(w.inserts.length, 0);
  G.__blocksFail = false;
});

test("an invited-clubs event: host members and the invited clubs' members once each, never followers", async () => {
  G.__muted = [];
  G.__blocked = ["x"];
  G.__blocksFail = false;
  const w = world({ members: ["me", "a"], followers: ["f"], clubs: { c1: ["a", "b", "x"], c2: ["c"] } });
  const res = await M.sendClubNotice(
    w.client as never,
    { ...EVENT, audience: "members_and_invited", invitedOrgIds: ["c1", "c2", "c1", "org"] },
    NOW,
  );
  assert.deepEqual(res, { loud: 3, quiet: 0, failed: false });
  assert.deepEqual(w.inserts[0].rows.map((r) => r.userId), ["a", "b", "c"]);
  assert.equal(w.queries.some((q) => q.table === "org_followers"), false, "followers are never read");
  // One read per invited club, the host never read twice.
  const reads = w.queries.filter((q) => q.table === "org_members").map((q) => q.calls.find((c) => c[0] === "eq")?.[2]);
  assert.deepEqual(reads.sort(), ["c1", "c2", "org"]);
});

test("an invited club whose members can't be read: nobody hears (never half)", async () => {
  G.__muted = [];
  G.__blocked = [];
  const w = world({ members: ["me", "a"], clubs: { c1: "fail" } });
  const quiet = console.error;
  console.error = () => {};
  try {
    const res = await M.sendClubNotice(w.client as never, { ...EVENT, audience: "members_and_invited", invitedOrgIds: ["c1"] }, NOW);
    assert.deepEqual(res, { loud: 0, quiet: 0, failed: true });
  } finally {
    console.error = quiet;
  }
  assert.equal(w.inserts.length, 0);
});

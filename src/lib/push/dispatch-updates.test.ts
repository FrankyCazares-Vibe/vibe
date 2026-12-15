/**
 * The real dispatcher on a small in-memory database, for the Dec 14, 2026
 * kinds: what an event update's queued pushes do when they are sent, and what
 * happens past the 200 rows one drain takes. The rules themselves are in
 * club-kind-decision.test.ts; this holds dispatch.ts to READING them (a fact
 * it forgets to read is a push that silently never goes).
 *
 * Run with: node --test src/lib/push/dispatch-updates.test.ts
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
const SRC_ROOT = new URL("../../", import.meta.url);
const W = "globalThis.__dispatch";
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "server-only": stub(""),
  "next/server": stub("export function after() {}"),
  "@/lib/supabase/service": stub(
    `export const isSupabaseServiceConfigured = () => true; export const createSupabaseServiceClient = () => ${W}.client;`,
  ),
  "@/lib/rate-limit": stub(`export async function rateLimit(key) { ${W}.limits.push(key); return { allowed: true }; }`),
  "@/lib/safety/hidden-users": stub("export async function loadHiddenUsers() { return { ok: true, hidden: { blocked: new Set(), muted: new Set(), ids: [] } }; }"),
  "./badge": stub("export async function loadBadgeCounts() { return { ok: true, total: 1 }; }"),
  "./send-fcm": stub("export async function sendFcm() { throw new Error('no app here'); }"),
  "./send-webpush": stub(
    `export async function sendWebPush(d, payload, opts) { ${W}.sent.push({ to: d.address, ...JSON.parse(payload).notification, opts }); return { ok: true }; }`,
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
Object.assign(process.env, { VERCEL_ENV: "production", PUSH_ENABLED: "true", PUSH_ALLOWLIST: "*" });

const { drainPushOutbox } = (await import(new URL("./dispatch.ts", import.meta.url).href)) as typeof import("./dispatch");
const { TERMS_VERSION } = (await import(new URL("../legal/terms.ts", import.meta.url).href)) as typeof import("../legal/terms");

type Row = Record<string, unknown>;
type World = { tables: Record<string, Row[]>; part: Record<string, string>; sent: Row[]; limits: string[]; selects: string[]; client: unknown };

/** PostgREST's filters, enough for dispatch.ts; a filter this doesn't know throws. */
function from(w: World, table: string) {
  const tests: Array<(r: Row) => boolean> = [];
  let patch: Row | null = null;
  const q = {
    select: (cols: string) => (w.selects.push(`${table}: ${cols}`), q),
    update: (p: Row) => ((patch = p), q),
    in: (c: string, ids: unknown[]) => (tests.push((r) => ids.includes(r[c])), q),
    eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), q),
    is: (c: string, v: unknown) => (tests.push((r) => (r[c] ?? null) === v), q),
    gt: (c: string, v: string) => (tests.push((r) => Date.parse(String(r[c])) > Date.parse(v)), q),
    lte: (c: string, v: string) => (tests.push((r) => Date.parse(String(r[c])) <= Date.parse(v)), q),
    or: () => q,
    then(resolve: (v: { data: Row[]; error: null }) => void) {
      const hit = (w.tables[table] ?? []).filter((r) => tests.every((t) => t(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      resolve({ data: hit, error: null });
    },
  };
  return q;
}

/** claim_push_outbox's own rule, as 20260924120000 has it: 30 minutes, three tries, oldest first. */
function claim(w: World, limit: number) {
  const rows = w.tables.push_outbox.filter((r) => !r.sent_at && !r.skipped_reason && !r.claimed_at);
  for (const r of rows) if (Date.now() - Date.parse(String(r.created_at)) > 30 * 60_000) r.skipped_reason = "stale";
  const got = rows.filter((r) => !r.skipped_reason).slice(0, limit);
  for (const r of got) Object.assign(r, { claimed_at: "now", attempts: Number(r.attempts) + 1 });
  return got;
}

const OFFICER = "officer-creator";
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

/** An event of `n` people, each Going, with a phone and one queued update. */
function world(n: number, type = "event_update"): World {
  const people = Array.from({ length: n }, (_, i) => `p${i}`);
  const now = new Date().toISOString();
  const w: World = {
    part: {}, sent: [], limits: [], selects: [], client: null,
    tables: {
      notifications: people.map((p) => ({
        id: `n-${p}`, user_id: p, actor_id: OFFICER, type, org_id: "club", read_at: null, created_at: now, post_id: null,
        comment_id: null, message_id: null, event_id: "ev", event_update_id: "up", event_title: "Trivia", event_starts_at: inHours(1),
      })),
      push_outbox: people.map((p) => ({
        id: `o-${p}`, recipient_id: p, source: "notification", notification_id: `n-${p}`, message_id: null, created_at: now, attempts: 0,
      })),
      push_devices: people.map((p) => ({
        id: `d-${p}`, user_id: p, transport: "webpush", address: p, p256dh: "k", auth: "a", platform: "ios-web",
        origin: "https://www.connectvibe.app", last_seen_at: now, created_at: now, failures: 0,
      })),
      users: [...people, OFFICER].map((id) => ({
        id, name: "Someone", handle: id, otto_settings: {}, is_platform_admin: false,
        terms_version: TERMS_VERSION, terms_accepted_at: now, age_attested_at: now,
      })),
      rsvps: people.map((p) => ({ event_id: "ev", user_id: p, status: "going" })),
      events: [{ id: "ev", org_id: "club", title: "Trivia", starts_at: inHours(1), ends_at: inHours(3), visibility: "everyone", deleted_at: null, admission: "open" }],
      event_updates: [{ id: "up", body: "Use the side door.", removed_at: null }],
      orgs: [{ id: "club", handle: "chess", name: "Chess Club", hidden_at: null, join_policy: "open", audience: "both", is_public: true, verified: true }],
    },
  };
  w.client = {
    from: (t: string) => from(w, t),
    rpc: async (fn: string, a: Record<string, unknown>) =>
      fn === "claim_push_outbox"
        ? { data: claim(w, Number(a.p_limit)), error: null }
        : fn === "event_part_state"
          ? { data: w.part[String(a.p_user)] ?? "ok", error: null }
          : { data: null, error: { code: `no ${fn}` } },
  };
  (globalThis as unknown as { __dispatch: World }).__dispatch = w;
  return w;
}
const info = console.info;
console.info = () => {};
test.after(() => { console.info = info; });

test("a queued update goes to the people still Going and still allowed, once each, with its words", async () => {
  const w = world(6);
  w.tables.rsvps[1].status = "maybe";
  w.tables.rsvps.splice(2, 1);
  w.part = { p3: "ask", p4: "outside" };
  // The event's creator is going, and another officer sent this one.
  for (const t of ["notifications", "push_outbox", "push_devices", "rsvps"]) {
    w.tables[t] = w.tables[t].map((r) => JSON.parse(JSON.stringify(r).replaceAll('"p5"', `"${OFFICER}"`)) as Row);
  }
  const out = await drainPushOutbox();
  assert.deepEqual(out, { claimed: 6, sent: 2, retry: 0, skipped: { not_going: 2, no_access: 2 } });
  assert.deepEqual(w.sent.map((s) => s.to).sort(), [OFFICER, "p0"].sort());
  const { to, opts, ...said } = w.sent[0];
  assert.ok(to);
  assert.deepEqual(said, {
    title: "Event update", body: "Chess Club: Use the side door.", navigate: "https://www.connectvibe.app/orgs/chess?event=ev",
    tag: "event_update:up", app_badge: 1,
  });
  assert.equal((opts as Row).urgency, "high");
  assert.equal((opts as Row).ttlSec, 21_600);
  // It spends neither the club's one push a day nor the 10-minute tag window.
  assert.equal(w.limits.some((k) => /^push-(club-day|tag):/.test(k)), false);
});

test("an update taken down, or an event cancelled, before the drain: nothing goes out", async () => {
  for (const [spoil, reason] of [
    [(w: World) => { w.tables.event_updates[0].removed_at = inHours(0); }, "removed"],
    [(w: World) => { w.tables.events[0].deleted_at = inHours(0); }, "source_gone"],
    [(w: World) => { w.tables.events[0].ends_at = inHours(-1); }, "ended"],
  ] as const) {
    const w = world(2);
    spoil(w);
    assert.deepEqual(await drainPushOutbox(), { claimed: 2, sent: 0, retry: 0, skipped: { [reason]: 2 } });
    assert.equal(w.sent.length, 0);
  }
});

test("a claim with no update never names the new column or table", async () => {
  const w = world(2, "event_changed");
  assert.equal((await drainPushOutbox()).sent, 2);
  assert.equal(w.selects.some((s) => /event_update|org_handovers/.test(s)), false, "a database that's behind is never asked");
});

test("past 200 people: the send's own drain takes 200, the five-minute drains take 200 each, and nobody is sent twice", async () => {
  const w = world(450);
  const claimed: number[] = [];
  for (let i = 0; i < 4; i++) claimed.push((await drainPushOutbox()).claimed);
  assert.deepEqual(claimed, [200, 200, 50, 0]);
  assert.equal(new Set(w.sent.map((s) => s.to)).size, 450);
  assert.equal(w.sent.length, 450);
});

test("an offer to take over a club pushes only while it stands", async () => {
  for (const [rows, skipped] of [
    [[{ org_id: "club", to_user: "p0", expires_at: inHours(24) }], {}],
    [[{ org_id: "club", to_user: "p0", expires_at: inHours(-1) }], { offer_closed: 1 }],
    [[{ org_id: "club", to_user: "someone-else", expires_at: inHours(24) }], { offer_closed: 1 }],
    [[], { offer_closed: 1 }],
  ] as const) {
    const w = world(1, "club_handover_offer");
    w.tables.org_handovers = [...rows];
    assert.deepEqual((await drainPushOutbox()).skipped, skipped);
    if (w.sent[0]) assert.equal(w.sent[0].body, "Chess Club wants you to be its owner");
  }
});

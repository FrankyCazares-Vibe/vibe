/**
 * `PATCH` and `DELETE /api/events/[id]` and the Event cards' stored text (S71
 * amendment F03, B3 / B4): an edit of the title or the start rewrites the
 * text of the event's chat cards; a cancel (only when notices go out, only
 * after the confirmed delete) rewrites it to "Event cancelled: <title>"; and a
 * failed card read or write changes neither the answer nor the notices.
 *
 * The route is driven end to end against fakes: the cookie and service
 * clients (one shared log tells the ORDER of the reads, the delete, the card
 * rewrite and the notices), the gates, the officer role and the two notice
 * helpers. `cards/refresh-event-cards.ts` and the validation are the real
 * files. Run with:
 *   node --test src/lib/events/event-route.test.ts
 *
 * It lives here, not next to the route: `node --test` reads its arguments as
 * globs, so a path with `[id]` in it never matches (remove-route.test.ts does
 * the same). Time is mocked (`mock.timers`, Date only), so "has it ended?" and
 * the edit's time rules do not depend on the day the tests run.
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
if (typeof registerHooks !== "function") throw new Error("event-route.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const EMPTY_MODULE = "data:text/javascript,";
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/supabase/server": stub("export async function createSupabaseServerClient() { return globalThis.__ev.cookie; }"),
  "@/lib/supabase/service": stub(
    "export function createSupabaseServiceClient() { return globalThis.__ev.service; }\n" +
      "export function isSupabaseServiceConfigured() { return true; }",
  ),
  "@/lib/rate-limit": stub(
    "export async function rateLimit() { return { allowed: true, retryAfterSec: 0 }; }\n" +
      "export function tooManyRequests() { return new Response('{}', { status: 429 }); }",
  ),
  "@/lib/moderation/access": stub(
    "export async function requireNotRestricted() { return null; }\n" +
      "export async function requireCanPublish() { return null; }\n" +
      "export function contentBlockedResponse(field) { return new Response(JSON.stringify({ field }), { status: 422 }); }",
  ),
  "@/lib/orgs/following": stub(
    "export async function loadOrgRole() { return { ok: true, role: globalThis.__ev.role }; }",
  ),
  // Event covers (Oct 23, 2026): storage on unless a test turns it off; a
  // cover delete is logged, and throws when a test says storage is down.
  "@/lib/r2": stub(
    "export function isR2Configured() { return globalThis.__ev.r2 !== false; }\n" +
      "export async function deleteEventCoverKey(key) { globalThis.__ev.log.push('cover:delete'); globalThis.__ev.coverDeletes.push(key); if (globalThis.__ev.coverDeleteFails) throw new Error('storage down'); }",
  ),
  // The Club log writer (Dec 7): lands in the shared log as `clubLog:<kind>`
  // and whole in `clubLog`, so the ORDER and the entry are both checked.
  "@/lib/club-log/record": stub(
    "export async function recordClubLog(service, entry) { globalThis.__ev.log.push('clubLog:' + entry.kind); globalThis.__ev.clubLog.push(entry); return true; }",
  ),
  "@/lib/events/notify-cancel": stub(
    "export async function collectCancelRecipients(service, eventId, actorId, opts) { globalThis.__ev.log.push('notices:collect'); globalThis.__ev.collectOpts.push(opts); return globalThis.__ev.collect; }\n" +
      "export async function sendCancelNotices(service, args) { globalThis.__ev.log.push('notices:send'); return globalThis.__ev.send; }",
  ),
  // The change notice's writer (Dec 9, 2026; notify-change.ts, loaded lazily):
  // lands in the shared log as `notices:insert` and whole in `notices`.
  // "You're in" after By request is turned off (Dec 11, 2026; B3's file):
  // lands in the shared log as `approved:notify` and whole in `approved`.
  "@/lib/events/event-requests": stub(
    "export async function notifyApproved(service, input) { globalThis.__ev.log.push('approved:notify'); globalThis.__ev.approved.push(input); return { notified: input.userIds.length }; }",
  ),
  "@/lib/notify/insert-notice": stub(
    "export async function insertNotice(rows, opts) { globalThis.__ev.log.push('notices:insert'); globalThis.__ev.notices.push(...rows); return { ok: true, inserted: rows.length, skipped: 0 }; }",
  ),
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: EMPTY_MODULE, format: "module", shortCircuit: true };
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

const specifier = "../../app/api/events/[id]/route.ts";
const { DELETE, PATCH } = (await import(specifier)) as typeof import("../../app/api/events/[id]/route");

// ── The world: one event, its club, its cards ────────────────────────────────

const EVENT = "eeeeeeee-0000-4000-8000-000000000001";
const ORG = "dddddddd-0000-4000-8000-000000000001";
const ME = "11111111-0000-4000-8000-000000000001";
const mid = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-10-01T12:00:00.000Z");

const UPCOMING = {
  id: EVENT,
  org_id: ORG,
  creator_id: ME,
  title: "Fall Formal",
  description: "Dress up",
  starts_at: "2026-10-08T23:30:00+00:00",
  ends_at: "2026-10-09T02:00:00+00:00",
  location: "The Union",
  created_at: "2026-09-20T00:00:00+00:00",
  // Every real row has the column (NOT NULL, default 'everyone'); a row
  // without it is read as closed (eventIsClosed fails closed, Dec 11, 2026).
  visibility: "everyone",
};
const ENDED = { ...UPCOMING, starts_at: "2026-09-29T23:30:00+00:00", ends_at: "2026-09-30T02:00:00+00:00" };
const ORG_ROW = { id: ORG, handle: "sae", name: "SAE", logo_url: null, verified: true, hidden_at: null };

type Err = { code?: string; message: string };
type World = {
  event: Record<string, unknown>;
  /** The row the service role's UPDATE of the event answers with (null: the write found no row). */
  updatedEvent?: Record<string, unknown> | null;
  updateError?: Err;
  deleteRows?: { id: string }[];
  deleteError?: Err;
  role?: "owner" | "admin" | "member" | null;
  /** Live Event cards of the event, as the messages read answers them. */
  cardIds?: string[];
  notes?: Record<string, string | null>;
  cardsReadError?: Err;
  notesReadError?: Err;
  cardsWriteError?: Err;
  collect?: { ok: true; ids: string[] } | { ok: false };
  send?: { notified: number; failed: boolean };
  /** What `event_checkin_state` answers (event check-in, Oct 19 2026). Unset: the RSVP rows, as before. */
  checkinState?: unknown[];
  checkinStateError?: Err;
  /** "Members only" flips (Oct 22, 2026): who RSVP'd, who of them is a member, a failing delete. */
  rsvpUserIds?: string[];
  /** Each RSVP's status (Dec 9: going and maybe hear the change notice). Unset: no status. */
  rsvpStatus?: Record<string, string>;
  memberIds?: string[];
  rsvpDeleteError?: Err;
  /** Event covers (Oct 23, 2026): what the cleanup and the takedown check read. */
  openReport?: boolean;
  reportsError?: Err;
  /** Keys an image_remove row of the club names. */
  removedCovers?: string[];
  moderationError?: Err;
  otherEventWithCover?: boolean;
  postWithCover?: boolean;
  /** The club's banner is this key (Oct 23, 2026 review: a crafted club PATCH can set one). */
  clubBanner?: string;
  r2?: boolean;
  coverDeleteFails?: boolean;
  /** Dec 11, 2026 (call 14): how many checked in; a failing count read. */
  checkins?: number;
  checkinsError?: Err;
  /** The hide UPDATE: rows it found (default 1), or an error. */
  hideRows?: number;
  hideError?: Err;
  /** event_prune_audience failing. */
  pruneError?: Err;
  /** Requests to go still waiting, and what event_part_state says of each (default "ok"). */
  pending?: string[];
  partState?: Record<string, string>;
  /** The stored invite list (event_invited_clubs). */
  invited?: string[];
  /** A failing invite-list write (delete or upsert). */
  invitedWriteError?: Err;
  /** D1 (Dec 12, 2026): ids restricted now, and their RSVPs and check-ins (service reads). */
  restricted?: string[];
  hiddenRsvps?: { event_id: string; status: string }[];
  hiddenCheckins?: { event_id: string }[];
};

type Call = [string, ...unknown[]];
type Write = { content: string; ids: string[]; kind: unknown };

function setup(w: World) {
  const log: string[] = [];
  const writes: Write[] = [];
  const updates: Record<string, unknown>[] = [];
  const dropped: string[][] = [];
  const collectOpts: unknown[] = [];
  const coverDeletes: string[] = [];
  const clubLog: Record<string, unknown>[] = [];
  const notices: Record<string, unknown>[] = [];
  const hides: Record<string, unknown>[] = [];
  const approved: Record<string, unknown>[] = [];
  const invitedWrites: [string, unknown][] = [];
  const goingUpserts: unknown[] = [];
  // The RSVPs as they stand: event_prune_audience takes the non-members off.
  let rsvpNow = [...(w.rsvpUserIds ?? [])];
  const answerService = (table: string, calls: Call[]): { data: unknown; error: unknown } => {
    const first = calls[0]?.[0];
    const eq = (column: string) => calls.find((c) => c[0] === "eq" && c[1] === column)?.[2];
    // D1 (Dec 12, 2026): who is restricted now (nobody unless a test says),
    // then their RSVPs, asked by event id list. Never their
    // check-ins: the database leaves those out (20261214100000).
    if (table === "account_restrictions") return { data: (w.restricted ?? []).map((user_id) => ({ user_id })), error: null };
    if (table === "rsvps" && first === "select" && calls.some((c) => c[0] === "in" && c[1] === "event_id")) {
      log.push(`hidden:${table}`);
      return { data: w.hiddenRsvps ?? [], error: null };
    }
    if (table === "events" && first === "select" && eq("cover_key") !== undefined) {
      log.push("cover:other-events");
      return { data: w.otherEventWithCover ? [{ id: mid(90) }] : [], error: null };
    }
    if (table === "reports") {
      log.push("cover:reports");
      assert.deepEqual([eq("target_type"), eq("target_id"), eq("status")], ["event", EVENT, "open"]);
      return { data: w.openReport ? [{ id: mid(80) }] : [], error: w.reportsError ?? null };
    }
    if (table === "moderation_actions") {
      // checkRemovedPicture reads the club's own rows, then its events' rows
      // (a cover's takedown is logged on the event, meta.org_id the club).
      const onEvents = eq("target_type") === "event";
      log.push(onEvents ? "cover:moderation:events" : "cover:moderation:club");
      if (onEvents) {
        assert.deepEqual(calls.find((c) => c[0] === "contains")?.slice(1), ["meta", { org_id: ORG }]);
      } else {
        assert.equal(eq("target_id"), ORG);
      }
      const rows = onEvents
        ? (w.removedCovers ?? []).map((k, i) => ({
            id: mid(70 + i),
            action: "image_remove",
            meta: { org_id: ORG, slots: ["cover"], previous: { cover: k } },
          }))
        : [];
      return { data: w.moderationError ? null : rows, error: w.moderationError ?? null };
    }
    if (table === "posts") {
      log.push("cover:posts");
      assert.equal(eq("org_id"), ORG);
      return { data: w.postWithCover && eq("media_url") !== undefined ? [{ id: mid(60) }] : [], error: null };
    }
    if (table === "events" && first === "select") return { data: w.event, error: null };
    if (table === "events" && first === "update" && "deleted_at" in (calls[0][1] as object)) {
      log.push("event:hide");
      hides.push({ patch: calls[0][1], calls: calls.slice(1) });
      return { data: w.hideError ? null : Array.from({ length: w.hideRows ?? 1 }, () => ({ id: EVENT })), error: w.hideError ?? null };
    }
    // The real grant: none (20261019120000), so a service read is refused.
    if (table === "event_checkins") {
      return { data: null, error: { code: "42501", message: "permission denied for table event_checkins" } };
    }
    if (table === "channels" && first === "delete") {
      log.push("chat:delete");
      assert.equal(eq("event_id"), EVENT);
      return { data: null, error: null };
    }
    // A hidden event's updates go too (Dec 14, 2026).
    if (table === "event_updates" && first === "delete") {
      assert.equal(eq("event_id"), EVENT);
      log.push("updates:delete");
      return { data: null, error: null };
    }
    if (table === "event_requests" && first === "delete") {
      log.push("requests:delete");
      return { data: null, error: null };
    }
    if (table === "event_requests" && first === "select") {
      const head = (calls[0][2] as { head?: boolean } | undefined)?.head;
      if (head) return { data: null, error: null, count: (w.pending ?? []).length } as { data: unknown; error: unknown };
      log.push("requests:read");
      return { data: (w.pending ?? []).map((user_id) => ({ user_id })), error: null };
    }
    if (table === "rsvps" && first === "upsert") {
      log.push("rsvps:going");
      goingUpserts.push(calls[0][1]);
      return { data: null, error: null };
    }
    if (table === "event_invited_clubs") {
      if (first === "select" && calls[0][1] === "org_id") return { data: (w.invited ?? []).map((org_id) => ({ org_id })), error: null };
      if (first === "select") return { data: (w.invited ?? []).map((org_id) => ({ event_id: EVENT, org_id })), error: null };
      log.push(`invited:${first}`);
      invitedWrites.push([String(first), first === "delete" ? calls.find((c) => c[0] === "in")?.[2] : calls[0][1]]);
      return { data: null, error: w.invitedWriteError ?? null };
    }
    if (table === "events" && first === "update") {
      log.push("event:update");
      updates.push(calls[0][1] as Record<string, unknown>);
      return { data: w.updatedEvent === undefined ? null : w.updatedEvent, error: w.updateError ?? null };
    }
    if (table === "rsvps" && first === "select") {
      log.push("rsvps:read");
      assert.equal(calls.find((c) => c[0] === "eq" && c[1] === "event_id")?.[2], EVENT);
      return { data: rsvpNow.map((user_id) => ({ user_id, status: w.rsvpStatus?.[user_id] })), error: null };
    }
    if (table === "org_members") {
      log.push("members:read");
      assert.equal(calls.find((c) => c[0] === "eq" && c[1] === "org_id")?.[2], ORG);
      const asked = (calls.find((c) => c[0] === "in" && c[1] === "user_id")?.[2] as string[]) ?? [];
      return { data: asked.filter((id) => (w.memberIds ?? []).includes(id)).map((user_id) => ({ user_id })), error: null };
    }
    if (table === "rsvps" && first === "delete") {
      log.push("rsvps:delete");
      assert.equal(calls.find((c) => c[0] === "eq" && c[1] === "event_id")?.[2], EVENT);
      const ids = (calls.find((c) => c[0] === "in" && c[1] === "user_id")?.[2] as string[]) ?? [];
      dropped.push(ids);
      return { data: w.rsvpDeleteError ? null : ids.map((user_id) => ({ user_id })), error: w.rsvpDeleteError ?? null };
    }
    // checkInvitedClubs (Dec 11): each newly invited club is checked, on the host's campus.
    if (table === "orgs" && first === "select" && String(calls[0][1]).includes("verified") && calls.some((c) => c[0] === "in")) {
      const asked = (calls.find((c) => c[0] === "in")?.[2] as string[]) ?? [];
      return { data: asked.map((id) => ({ id, campus_id: "campus-a", verified: true, hidden_at: null })), error: null };
    }
    if (table === "orgs" && first === "select" && calls[0][1] === "id,campus_id") {
      return { data: { id: ORG, campus_id: "campus-a" }, error: null };
    }
    if (table === "orgs" && calls.some((c) => c[0] === "in")) {
      return { data: (w.invited ?? []).map((id, i) => ({ id, name: `Club ${i + 1}`, handle: `club${i + 1}` })), error: null };
    }
    if (table === "orgs") return { data: { ...ORG_ROW, banner_url: w.clubBanner ?? null }, error: null };
    // The change notice (Dec 9): nobody heard about this event lately, and
    // the older unread ones it clears are none.
    if (table === "notifications") {
      assert.equal(eq("type"), "event_changed");
      assert.equal(eq("event_id"), EVENT);
      return { data: [], error: null };
    }
    if (table === "messages" && first === "select") {
      log.push("cards:read");
      return { data: (w.cardIds ?? []).map((id) => ({ id })), error: w.cardsReadError ?? null };
    }
    if (table === "chat_event_cards") {
      log.push("cards:read-notes");
      const rows = Object.entries(w.notes ?? {}).map(([message_id, note]) => ({ message_id, note }));
      return { data: rows, error: w.notesReadError ?? null };
    }
    if (table === "messages" && first === "update") {
      log.push("cards:write");
      const patch = calls[0][1] as { content: string };
      const ids = (calls.find((c) => c[0] === "in")?.[2] as string[]) ?? [];
      const kind = calls.find((c) => c[0] === "eq" && c[1] === "kind")?.[2];
      writes.push({ content: patch.content, ids, kind });
      return { data: ids.map((id) => ({ id })), error: w.cardsWriteError ?? null };
    }
    throw new Error(`unexpected service ${first} on ${table}`);
  };
  const answerCookie = (table: string, calls: Call[]): { data: unknown; error: unknown } => {
    const first = calls[0]?.[0];
    if (table === "events" && first === "delete") {
      log.push("event:delete");
      return { data: w.deleteRows ?? [{ id: EVENT }], error: w.deleteError ?? null };
    }
    if (table === "rsvps") return { data: null, error: null };
    if (table === "event_checkins" && first === "select" && calls.some((c) => c[0] === "eq" && c[1] === "event_id")) {
      log.push("checkins:count");
      assert.equal(calls.find((c) => c[0] === "eq")?.[2], EVENT);
      return { data: null, error: w.checkinsError ?? null, count: w.checkins ?? 0 } as { data: unknown; error: unknown };
    }
    if (table === "event_checkins" && first === "select" && calls.some((c) => c[0] === "in" && c[1] === "user_id")) {
      log.push("hidden:event_checkins");
      return { data: w.hiddenCheckins ?? [], error: null };
    }
    throw new Error(`unexpected cookie ${first} on ${table}`);
  };
  const chain = (table: string, answer: (t: string, c: Call[]) => { data: unknown; error: unknown }) => {
    const calls: Call[] = [];
    const builder: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "not", "order", "limit", "range", "update", "delete", "upsert", "gt", "gte", "lte", "or", "contains"]) {
      builder[m] = (...args: unknown[]) => {
        calls.push([m, ...args]);
        return builder;
      };
    }
    builder.maybeSingle = () =>
      Promise.resolve().then(() => {
        const r = answer(table, calls);
        const rows = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
        return { data: rows[0] ?? null, error: r.error };
      });
    builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
      Promise.resolve()
        .then(() => answer(table, calls))
        .then(resolve, reject);
    return builder;
  };
  const service = {
    from: (table: string) => chain(table, answerService),
    // Dec 11, 2026: the audience prune (takes the non-members' RSVPs off and
    // answers how many) and each waiting asker's part state.
    rpc: async (name: string, args: { p_event_id: string; p_user: string | null }) => {
      assert.equal(args.p_event_id, EVENT);
      if (name === "event_prune_audience") {
        log.push("rsvps:prune");
        if (w.pruneError) return { data: null, error: w.pruneError };
        const out = rsvpNow.filter((id) => !(w.memberIds ?? []).includes(id));
        if (out.length > 0) dropped.push(out);
        rsvpNow = rsvpNow.filter((id) => !out.includes(id));
        return { data: out.length, error: null };
      }
      if (name === "event_part_state") return { data: w.partState?.[String(args.p_user)] ?? "ok", error: null };
      throw new Error(`unexpected service rpc ${name}`);
    },
  };
  const cookie = {
    auth: { getUser: async () => ({ data: { user: { id: ME } }, error: null }) },
    from: (table: string) => chain(table, answerCookie),
    // Every RPC answers the RSVP count rows, unless a test sets the check-in
    // state (those rows read as "nothing known" to parseCheckinStateRows).
    rpc: async (name: string) =>
      name === "event_checkin_state" && (w.checkinState || w.checkinStateError)
        ? { data: w.checkinStateError ? null : w.checkinState, error: w.checkinStateError ?? null }
        : { data: [{ event_id: EVENT, going_count: 3, maybe_count: 1 }], error: null },
  };
  (globalThis as unknown as { __ev: unknown }).__ev = {
    cookie,
    service,
    log,
    role: w.role === undefined ? "admin" : w.role,
    collect: w.collect ?? { ok: true, ids: ["u1", "u2"] },
    send: w.send ?? { notified: 2, failed: false },
    collectOpts,
    r2: w.r2,
    coverDeleteFails: w.coverDeleteFails,
    coverDeletes,
    clubLog,
    notices,
    approved,
  };
  return { log, writes, updates, dropped, collectOpts, coverDeletes, clubLog, notices, hides, approved, invitedWrites, goingUpserts };
}

const CTX = { params: Promise.resolve({ id: EVENT }) };
const patch = async (body: unknown) =>
  PATCH(new Request("http://vibe.test/", { method: "PATCH", body: JSON.stringify(body) }), CTX);
const del = async () => DELETE(new Request("http://vibe.test/", { method: "DELETE" }), CTX);
const answer = async (res: Response) => ({ status: res.status, text: await res.text() });

/** Time is fixed; console noise from the failure cases is swallowed. */
function quiet(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
}

const CARDS = [mid(1), mid(2)];
const NOTES = { [mid(1)]: null, [mid(2)]: "Wear red" };
const EDITED_TITLE = { ...UPCOMING, title: "Fall Formal 2" };
const MOVED = { ...UPCOMING, starts_at: "2026-10-09T23:30:00+00:00", ends_at: "2026-10-10T02:00:00+00:00" };

// ── DELETE ───────────────────────────────────────────────────────────────────

test("DELETE (not ended): cards are read BEFORE the delete, rewritten AFTER it, then the notices go out", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES });
  const res = await answer(await del());
  assert.deepEqual(res, { status: 200, text: JSON.stringify({ ok: true, notified: 2 }) });
  assert.deepEqual(log, [
    "notices:collect",
    "cards:read",
    "cards:read-notes",
    "event:delete",
    "cards:write",
    "notices:send",
  ]);
  assert.deepEqual(writes, [{ content: "Event cancelled: Fall Formal", ids: CARDS, kind: "event_card" }]);
});

test("DELETE (cancel): the route writes no Club log line; the database does (trigger club_log_event_deleted)", async (t) => {
  quiet(t);
  // "cancelled an event" is written by the AFTER DELETE trigger in
  // 20261207120000_club_log.sql, so a delete made straight through the API is
  // listed too. A route-side line would be a second one. A HIDE deletes no
  // row (Dec 11, 2026, call 14), so the route writes that line itself (below).
  const world = setup({ event: UPCOMING, cardIds: [] });
  assert.equal((await del()).status, 200);
  assert.deepEqual(world.clubLog, []);
});

test("DELETE (not ended, nobody RSVP'd): the cards are still rewritten; the answer is { ok, notified: 0 }", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, collect: { ok: true, ids: [] } });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 0 }) });
  assert.deepEqual(log, ["notices:collect", "cards:read", "cards:read-notes", "event:delete", "cards:write"]);
  assert.equal(writes.length, 1);
});

test("DELETE (not ended, no cards): no card write", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, cardIds: [] });
  assert.equal((await del()).status, 200);
  assert.deepEqual(log, ["notices:collect", "cards:read", "event:delete", "notices:send"]);
  assert.deepEqual(writes, []);
});

test("DELETE (ended): hidden quietly (call 14), never reads or rewrites a card, its own Club log line", async (t) => {
  quiet(t);
  const { log, writes, hides, clubLog } = setup({ event: ENDED, cardIds: CARDS, notes: NOTES });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 0, hidden: true }) });
  // No check-in count (an ended event hides whatever it says), no delete,
  // no notice: the row stays for who came this term.
  assert.deepEqual(log, ["event:hide", "chat:delete", "requests:delete", "updates:delete", "clubLog:event_cancelled"]);
  assert.deepEqual(hides, [{ patch: { deleted_at: NOW.toISOString(), cover_key: null }, calls: [["eq", "id", EVENT], ["is", "deleted_at", null], ["select", "id"]] }]);
  assert.deepEqual(clubLog, [{ orgId: ORG, actorId: ME, kind: "event_cancelled", subjectId: EVENT, detail: { title: "Fall Formal", ended: true } }]);
  assert.deepEqual(writes, []);
});

const UNDER_WAY = { ...UPCOMING, starts_at: "2026-10-01T11:00:00+00:00", ends_at: "2026-10-01T14:00:00+00:00" };

test("DELETE (under way, someone checked in): hidden, its people told it was cancelled, the cards rewritten", async (t) => {
  quiet(t);
  const { log, writes, clubLog } = setup({ event: UNDER_WAY, cardIds: CARDS, notes: NOTES, checkins: 4 });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 2, hidden: true }) });
  assert.deepEqual(log, [
    "checkins:count",
    "notices:collect",
    "cards:read",
    "cards:read-notes",
    "event:hide",
    "chat:delete",
    "requests:delete",
    "updates:delete",
    "clubLog:event_cancelled",
    "cards:write",
    "notices:send",
  ]);
  assert.deepEqual(clubLog.map((e) => e.detail), [{ title: "Fall Formal" }], "not 'ended'");
  assert.deepEqual(writes, [{ content: "Event cancelled: Fall Formal", ids: CARDS, kind: "event_card" }]);
});

test("DELETE (under way, nobody checked in): cancelled as before; a failed count read stops everything", async (t) => {
  quiet(t);
  const plain = setup({ event: UNDER_WAY, cardIds: [] });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 2 }) });
  assert.deepEqual(plain.log, ["checkins:count", "notices:collect", "cards:read", "event:delete", "notices:send"]);
  const broken = setup({ event: UNDER_WAY, checkinsError: { code: "XX000", message: "boom" } });
  assert.equal((await del()).status, 500);
  assert.deepEqual(broken.log, ["checkins:count"]);
  // Upcoming, more than an hour out: check-in can't have opened, so no count.
  const early = setup({ event: UPCOMING, cardIds: [] });
  assert.equal((await del()).status, 200);
  assert.equal(early.log.includes("checkins:count"), false);
});

test("DELETE (hide): a row already hidden (0 rows) is 404, nothing else happens; an error is 500", async (t) => {
  quiet(t);
  const gone = setup({ event: ENDED, hideRows: 0 });
  assert.equal((await del()).status, 404);
  assert.deepEqual(gone.log, ["event:hide"]);
  const broken = setup({ event: ENDED, hideError: { code: "XX000", message: "boom" } });
  assert.equal((await del()).status, 500);
  assert.deepEqual(broken.log, ["event:hide"]);
  // A hidden row is never even read as an officer's event.
  const hidden = setup({ event: { ...ENDED, deleted_at: "2026-09-30T05:00:00+00:00" } });
  assert.equal((await del()).status, 404);
  assert.deepEqual(hidden.log, []);
});

test("DELETE (cancel) that removes no row because a check-in came in meanwhile: hidden instead", async (t) => {
  quiet(t);
  // Upcoming more than an hour out at the first look, so no count; the
  // refusal's re-read counts 1 (the database refuses a checked-in delete).
  const raced = setup({ event: UPCOMING, cardIds: [], deleteRows: [], checkins: 1 });
  const res = await answer(await del());
  assert.deepEqual(res, { status: 200, text: JSON.stringify({ ok: true, notified: 2, hidden: true }) });
  assert.deepEqual(raced.log.slice(0, 4), ["notices:collect", "cards:read", "event:delete", "checkins:count"]);
  assert.ok(raced.log.includes("event:hide"));
});

test("DELETE: a delete that removes no row (RLS) answers 404 and rewrites nothing", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, deleteRows: [] });
  const res = await del();
  assert.equal(res.status, 404, "re-read: not ended, no check-in");
  assert.ok(!log.includes("event:hide"));
  assert.deepEqual(writes, []);
  assert.ok(!log.includes("cards:write") && !log.includes("notices:send"));
});

test("DELETE: a delete that errors answers 500 and rewrites nothing", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, deleteError: { code: "XX000", message: "boom" } });
  assert.equal((await del()).status, 500);
  assert.deepEqual(writes, []);
  assert.ok(!log.includes("cards:write"));
});

test("DELETE: a failed recipients read stops before the cards are read or anything is deleted", async (t) => {
  quiet(t);
  const { log } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, collect: { ok: false } });
  assert.equal((await del()).status, 500);
  assert.deepEqual(log, ["notices:collect"]);
});

/** The answer of a DELETE with nothing wrong, to compare a failing run against. */
async function healthyDelete() {
  setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES });
  return answer(await del());
}

test("DELETE: a card read that fails changes nothing: same answer, same notices, nothing rewritten", async (t) => {
  quiet(t);
  const expected = await healthyDelete();
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, cardsReadError: { code: "XX000", message: "boom" } });
  assert.deepEqual(await answer(await del()), expected);
  assert.deepEqual(log, ["notices:collect", "cards:read", "event:delete", "notices:send"]);
  assert.deepEqual(writes, []);
});

test("DELETE: a notes read that fails changes nothing either", async (t) => {
  quiet(t);
  const expected = await healthyDelete();
  const { log, writes } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, notesReadError: { code: "XX000", message: "boom" } });
  assert.deepEqual(await answer(await del()), expected);
  assert.deepEqual(log, ["notices:collect", "cards:read", "cards:read-notes", "event:delete", "notices:send"]);
  assert.deepEqual(writes, []);
});

test("DELETE: a rewrite that fails changes nothing: same answer, the notices still go out after it", async (t) => {
  quiet(t);
  const expected = await healthyDelete();
  const { log } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, cardsWriteError: { code: "XX000", message: "boom" } });
  assert.deepEqual(await answer(await del()), expected);
  assert.deepEqual(log, ["notices:collect", "cards:read", "cards:read-notes", "event:delete", "cards:write", "notices:send"]);
});

test("DELETE: a failed notice send is still { ok, notified, notify_failed }, whatever the cards did", async (t) => {
  quiet(t);
  setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, send: { notified: 0, failed: true } });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 0, notify_failed: true }) });
});

test("DELETE: a database without the chat schema (no cards table) deletes as before", async (t) => {
  quiet(t);
  const missing = { code: "42703", message: "column messages.kind does not exist" };
  const { log, writes } = setup({ event: UPCOMING, cardsReadError: missing });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 2 }) });
  assert.deepEqual(log, ["notices:collect", "cards:read", "event:delete", "notices:send"]);
  assert.deepEqual(writes, []);
});

test("DELETE: the refusals are untouched (a member is not an officer: 403, nothing read)", async (t) => {
  quiet(t);
  const { log } = setup({ event: UPCOMING, cardIds: CARDS, notes: NOTES, role: "member" });
  const res = await del();
  assert.equal(res.status, 403);
  assert.deepEqual(log, []);
});

// ── PATCH ────────────────────────────────────────────────────────────────────

test("PATCH: a new title rewrites every card's text, per note, after the update and before the answer", async (t) => {
  quiet(t);
  const { log, writes } = setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES });
  const res = await patch({ title: "Fall Formal 2" });
  assert.equal(res.status, 200);
  assert.deepEqual(log, ["event:update", "cards:read", "cards:read-notes", "cards:write", "cards:write"]);
  assert.deepEqual(
    writes.map((w) => [w.content, w.ids, w.kind]).sort(),
    [
      ["Event: Fall Formal 2 · Thu Oct 8, 7:30 PM — Wear red", [mid(2)], "event_card"],
      ["Event: Fall Formal 2 · Thu Oct 8, 7:30 PM", [mid(1)], "event_card"],
    ].sort(),
  );
});

test("PATCH: a moved start rewrites the day and time, the title kept", async (t) => {
  quiet(t);
  const { writes } = setup({ event: UPCOMING, updatedEvent: MOVED, cardIds: [mid(1)], notes: { [mid(1)]: null } });
  const res = await patch({ starts_at: "2026-10-09T23:30:00Z", ends_at: "2026-10-10T02:00:00Z" });
  assert.equal(res.status, 200);
  assert.deepEqual(writes, [{ content: "Event: Fall Formal · Fri Oct 9, 7:30 PM", ids: [mid(1)], kind: "event_card" }]);
});

test("PATCH: an edit of the description or the place only touches no card", async (t) => {
  quiet(t);
  const { log, writes } = setup({
    event: UPCOMING,
    updatedEvent: { ...UPCOMING, description: "New text", location: "Room 5" },
    cardIds: CARDS,
    notes: NOTES,
  });
  const res = await patch({ description: "New text", location: "Room 5" });
  assert.equal(res.status, 200);
  // The place moved, so the Club log has a line (Dec 7) and the people going
  // hear about it (Dec 9); no card is touched.
  assert.deepEqual(log, ["event:update", "clubLog:event_changed", "notices:collect", "notices:insert"]);
  assert.deepEqual(writes, []);
});

test("PATCH: the same start written another way (Z vs +00:00) is not a change", async (t) => {
  quiet(t);
  const { log } = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, starts_at: "2026-10-08T23:30:00Z" }, cardIds: CARDS, notes: NOTES });
  assert.equal((await patch({ title: "Fall Formal" })).status, 200);
  assert.deepEqual(log, ["event:update"]);
});

test("PATCH: the Club log line says was / now for a moved time or place, and nothing for any other edit", async (t) => {
  quiet(t);
  const was = { starts_at: UPCOMING.starts_at, ends_at: UPCOMING.ends_at };
  const now = { starts_at: MOVED.starts_at, ends_at: MOVED.ends_at };
  const line = (detail: Record<string, unknown>) => [
    { orgId: ORG, actorId: ME, kind: "event_changed", subjectId: EVENT, detail: { title: "Fall Formal", ...detail } },
  ];
  const timeOnly = setup({ event: UPCOMING, updatedEvent: MOVED, cardIds: [] });
  assert.equal((await patch({ starts_at: MOVED.starts_at, ends_at: MOVED.ends_at })).status, 200);
  assert.deepEqual(timeOnly.clubLog, line({ time: { was, now } }));
  const both = setup({ event: UPCOMING, updatedEvent: { ...MOVED, location: "Room 5" }, cardIds: [] });
  assert.equal((await patch({ starts_at: MOVED.starts_at, ends_at: MOVED.ends_at, location: "Room 5" })).status, 200);
  assert.deepEqual(both.clubLog, line({ time: { was, now }, place: { was: "The Union", now: "Room 5" } }));
  // A title, a description, the same start written another way: no line.
  for (const [saved, body] of [
    [EDITED_TITLE, { title: "Fall Formal 2" }],
    [{ ...UPCOMING, description: "x" }, { description: "x" }],
    [{ ...UPCOMING, starts_at: "2026-10-08T23:30:00Z" }, { title: "Fall Formal" }],
  ] as const) {
    const quietEdit = setup({ event: UPCOMING, updatedEvent: saved, cardIds: [] });
    assert.equal((await patch(body)).status, 200, JSON.stringify(body));
    assert.deepEqual(quietEdit.clubLog, [], JSON.stringify(body));
  }
});

test("PATCH: a card read or write that fails leaves the answer byte for byte the same", async (t) => {
  quiet(t);
  setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES });
  const expected = await answer(await patch({ title: "Fall Formal 2" }));
  assert.equal(expected.status, 200);
  for (const fault of [
    { cardsReadError: { code: "XX000", message: "boom" } },
    { notesReadError: { code: "XX000", message: "boom" } },
    { cardsWriteError: { code: "XX000", message: "boom" } },
    { cardsReadError: { code: "42703", message: "column messages.kind does not exist" } },
  ] as Partial<World>[]) {
    setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES, ...fault });
    assert.deepEqual(await answer(await patch({ title: "Fall Formal 2" })), expected, JSON.stringify(fault));
  }
});

test("PATCH: an update that finds no row (404) or errors (500) refreshes nothing", async (t) => {
  quiet(t);
  const gone = setup({ event: UPCOMING, updatedEvent: null, cardIds: CARDS, notes: NOTES });
  assert.equal((await patch({ title: "Fall Formal 2" })).status, 404);
  assert.deepEqual(gone.log, ["event:update"]);
  const failed = setup({ event: UPCOMING, updateError: { code: "XX000", message: "boom" }, cardIds: CARDS, notes: NOTES });
  assert.equal((await patch({ title: "Fall Formal 2" })).status, 500);
  assert.deepEqual(failed.log, ["event:update"]);
});

test("PATCH: the refusals touch no card (ended 409, not an officer 403, invalid times 400)", async (t) => {
  quiet(t);
  const ended = setup({ event: ENDED, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES });
  assert.equal((await patch({ title: "Fall Formal 2" })).status, 409);
  assert.deepEqual(ended.log, []);
  const member = setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES, role: "member" });
  assert.equal((await patch({ title: "Fall Formal 2" })).status, 403);
  assert.deepEqual(member.log, []);
  const times = setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: CARDS, notes: NOTES });
  assert.equal((await patch({ starts_at: "2026-10-12T00:00:00Z" })).status, 400);
  assert.deepEqual(times.log, []);
});

// ── PATCH: the event check-in fields (Oct 19 2026, contract 3.6) ─────────────

type PatchAnswer = { ok: boolean; event: Record<string, unknown> | null };

test("PATCH: the answer's event carries the check-in state, the three keys, then visibility, icon and cover_url, last", async (t) => {
  quiet(t);
  setup({
    event: UPCOMING,
    updatedEvent: { ...UPCOMING, description: "New text" },
    checkinState: [{ event_id: EVENT, is_open: true, viewer_checked_in: true, checked_in_count: 7 }],
  });
  const res = await patch({ description: "New text" });
  assert.equal(res.status, 200);
  const { event } = (await res.json()) as PatchAnswer;
  assert.ok(event);
  assert.deepEqual(Object.keys(event).slice(-13), [
    "org", "checkin_open", "checked_in_count", "viewer_checked_in", "visibility", "icon", "cover_url",
    // Dec 11, 2026: By request and invited clubs; an officer's own row adds the last two.
    "admission", "viewer_request", "viewer_ask", "viewer_invited", "pending_requests", "invited_clubs",
  ]);
  assert.deepEqual([event.admission, event.viewer_ask, event.pending_requests, event.invited_clubs], ["open", null, 0, []]);
  assert.deepEqual([event.checkin_open, event.checked_in_count, event.viewer_checked_in], [true, 7, true]);
  assert.deepEqual([event.going_count, event.interested_count], [3, 1]);
});

test("PATCH: restricted accounts come off Going and Interested; the check-in number is the database's, never lowered twice (D1)", async (t) => {
  quiet(t);
  const { log } = setup({
    event: UPCOMING,
    updatedEvent: { ...UPCOMING, description: "New text" },
    checkinState: [{ event_id: EVENT, is_open: true, viewer_checked_in: false, checked_in_count: 6 }],
    restricted: [mid(40)],
    hiddenRsvps: [{ event_id: EVENT, status: "going" }, { event_id: EVENT, status: "maybe" }],
    hiddenCheckins: [{ event_id: EVENT }, { event_id: EVENT }],
  });
  const res = await patch({ description: "New text" });
  assert.equal(res.status, 200);
  const { event } = (await res.json()) as PatchAnswer;
  assert.ok(event);
  assert.deepEqual([event.going_count, event.interested_count, event.checked_in_count], [2, 0, 6]);
  assert.deepEqual(log.filter((l) => l.startsWith("hidden:")).sort(), ["hidden:rsvps"]);
});

test("PATCH: a failed check-in state read still saves and answers, the fields 'nothing known', the log code only", async (t) => {
  quiet(t);
  const seen: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => {
    seen.push(args);
  });
  setup({
    event: UPCOMING,
    updatedEvent: { ...UPCOMING, description: "New text" },
    checkinStateError: { code: "PGRST202", message: `function event_checkin_state(${EVENT}) missing` },
  });
  const res = await patch({ description: "New text" });
  assert.equal(res.status, 200);
  const { ok, event } = (await res.json()) as PatchAnswer;
  assert.equal(ok, true);
  assert.ok(event);
  assert.deepEqual([event.checkin_open, event.checked_in_count, event.viewer_checked_in], [false, null, false]);
  assert.deepEqual([event.going_count, event.interested_count], [3, 1], "the RSVP counts are untouched");
  const lines = seen.filter((a) => String(a[0]).includes("checkin state"));
  assert.deepEqual(lines, [["[events/:id PATCH checkin state]", { code: "PGRST202" }]]);
});

// ── "Members only" events (Oct 22, 2026; PLAN-2.md E1) ──────────────────────

const MEMBERS_ONLY = { ...UPCOMING, visibility: "members" };
const EVERYONE = { ...UPCOMING, visibility: "everyone" };
const MEMBER_A = mid(11);
const MEMBER_B = mid(12);
const STRANGER = mid(13);
const LEFT_CLUB = mid(14);

test("PATCH to Members only: saved, then event_prune_audience takes the non-members' RSVPs off, before the answer", async (t) => {
  quiet(t);
  const { log, updates, dropped } = setup({
    event: EVERYONE,
    updatedEvent: MEMBERS_ONLY,
    rsvpUserIds: [MEMBER_A, STRANGER, MEMBER_B, LEFT_CLUB],
    memberIds: [MEMBER_A, MEMBER_B],
  });
  const res = await patch({ visibility: "members" });
  assert.equal(res.status, 200);
  const { event } = (await res.json()) as PatchAnswer;
  assert.equal(event?.visibility, "members");
  assert.equal(updates[0].visibility, "members", "the column is written");
  // Read around the prune (it answers only a count): no status here, so
  // nobody is "dropped" for the notice and the second read is still made.
  assert.deepEqual(log, ["event:update", "rsvps:read", "rsvps:prune", "rsvps:read"], "after the save; no card touched");
  assert.deepEqual(dropped, [[STRANGER, LEFT_CLUB]], "members keep theirs");
});

test("PATCH to Members only: a non-member going or interested whose RSVP came off gets the change notice (Dec 9)", async (t) => {
  quiet(t);
  const { log, dropped, notices } = setup({
    event: EVERYONE,
    updatedEvent: MEMBERS_ONLY,
    rsvpUserIds: [MEMBER_A, STRANGER, LEFT_CLUB],
    rsvpStatus: { [MEMBER_A]: "going", [STRANGER]: "going", [LEFT_CLUB]: "not_going" },
    memberIds: [MEMBER_A],
  });
  assert.equal((await patch({ visibility: "members" })).status, 200);
  assert.deepEqual(dropped, [[STRANGER, LEFT_CLUB]]);
  // No new day, time or place: nobody else is collected; only the dropped
  // "going" one hears, the "not going" one and the member don't.
  assert.deepEqual(log, ["event:update", "rsvps:read", "rsvps:prune", "rsvps:read", "notices:insert"]);
  assert.deepEqual(notices, [
    {
      userId: STRANGER,
      type: "event_changed",
      actorId: ME,
      orgId: ORG,
      eventId: EVENT,
      eventTitle: MEMBERS_ONLY.title,
      eventStartsAt: MEMBERS_ONLY.starts_at,
    },
  ]);
});

test("PATCH: a moved place tells the people going (once each, never the editor); a title edit tells nobody", async (t) => {
  quiet(t);
  const moved = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, location: "Room 5" }, collect: { ok: true, ids: ["u1", "u2"] } });
  assert.equal((await patch({ location: "Room 5" })).status, 200);
  assert.deepEqual(moved.notices.map((n) => [n.userId, n.type, n.eventId]), [
    ["u1", "event_changed", EVENT],
    ["u2", "event_changed", EVENT],
  ]);
  const titled = setup({ event: UPCOMING, updatedEvent: EDITED_TITLE, cardIds: [] });
  assert.equal((await patch({ title: "Fall Formal 2" })).status, 200);
  assert.deepEqual(titled.notices, []);
  assert.equal(titled.log.includes("notices:collect"), false);
});

test("PATCH that keeps Members only, or stays Everyone, or goes back to Everyone: no RSVP is touched", async (t) => {
  quiet(t);
  for (const [stored, body, saved] of [
    [MEMBERS_ONLY, { location: "Room 2" }, { ...MEMBERS_ONLY, location: "Room 2" }],
    [EVERYONE, { location: "Room 2" }, { ...EVERYONE, location: "Room 2" }],
    [MEMBERS_ONLY, { visibility: "everyone" }, EVERYONE],
    [UPCOMING, { description: "x" }, { ...UPCOMING, description: "x" }],
  ] as const) {
    const { log, updates } = setup({ event: stored, updatedEvent: saved, rsvpUserIds: [STRANGER] });
    assert.equal((await patch(body)).status, 200, JSON.stringify(body));
    // A moved place writes the Club log line (Dec 7) and the change notice
    // (Dec 9); nothing else does.
    const logged = "location" in body ? ["clubLog:event_changed", "notices:collect", "notices:insert"] : [];
    assert.deepEqual(log, ["event:update", ...logged], JSON.stringify(body));
    assert.equal(updates[0].visibility, (saved as { visibility?: string }).visibility ?? "everyone", "a field left out keeps its stored value");
  }
});

test("PATCH with a visibility that isn't one of the two: 400 invalid_visibility, nothing written", async (t) => {
  quiet(t);
  const { log } = setup({ event: EVERYONE, updatedEvent: MEMBERS_ONLY });
  const res = await patch({ visibility: "secret" });
  assert.equal(res.status, 400);
  const body = (await res.json()) as { code: string; error: string };
  assert.equal(body.code, "invalid_visibility");
  assert.deepEqual(log, []);
});

test("PATCH to Members only whose prune fails: still saved and answered (200), logged without names", async (t) => {
  quiet(t);
  const errors: unknown[][] = [];
  t.mock.method(console, "error", (...args: unknown[]) => errors.push(args));
  setup({
    event: EVERYONE,
    updatedEvent: MEMBERS_ONLY,
    rsvpUserIds: [STRANGER],
    memberIds: [],
    pruneError: { code: "57014", message: "canceling statement" },
  });
  assert.equal((await patch({ visibility: "members" })).status, 200);
  assert.ok(errors.some((args) => String(args[0]).includes("members-only")), "said in the log");
  assert.equal(JSON.stringify(errors).includes(STRANGER), false, "never a person's id");
});

test("DELETE of a members-only event: the notices go to the club's current members only; an Everyone event asks nothing more", async (t) => {
  quiet(t);
  const members = setup({ event: MEMBERS_ONLY });
  assert.equal((await del()).status, 200);
  assert.deepEqual(members.collectOpts, [{ membersOf: ORG }]);
  const everyone = setup({ event: EVERYONE });
  assert.equal((await del()).status, 200);
  assert.deepEqual(everyone.collectOpts, [{ membersOf: null }]);
  // Dec 11, 2026: fail closed. A row read without the column is treated as
  // not open to everyone (eventIsClosed), so only members hear.
  const { visibility: _v, ...noColumn } = UPCOMING;
  void _v;
  const legacy = setup({ event: noColumn });
  assert.equal((await del()).status, 200);
  assert.deepEqual(legacy.collectOpts, [{ membersOf: ORG }], "a row read without the column is closed");
});

// ── Event icons (Oct 23, 2026; club view wave 3, batch B4) ──────────────────

test("PATCH with an icon: written and answered; null takes it off; left out keeps the stored one", async (t) => {
  quiet(t);
  const withFood = { ...UPCOMING, icon: "food" };
  for (const [stored, body, written, saved] of [
    [UPCOMING, { icon: "food" }, "food", withFood],
    [withFood, { icon: "party" }, "party", { ...UPCOMING, icon: "party" }],
    [withFood, { icon: null }, null, { ...UPCOMING, icon: null }],
    [withFood, { location: "Room 2" }, "food", { ...withFood, location: "Room 2" }],
    [UPCOMING, { description: "x" }, null, { ...UPCOMING, description: "x" }],
  ] as const) {
    const { log, updates } = setup({ event: stored, updatedEvent: saved });
    const res = await patch(body);
    assert.equal(res.status, 200, JSON.stringify(body));
    // A moved place writes the Club log line (Dec 7) and the change notice
    // (Dec 9); an icon never does.
    const logged = "location" in body ? ["clubLog:event_changed", "notices:collect", "notices:insert"] : [];
    assert.deepEqual(log, ["event:update", ...logged], JSON.stringify(body));
    assert.equal(updates[0].icon, written, JSON.stringify(body));
    const { event } = (await res.json()) as PatchAnswer;
    assert.equal(event?.icon, (saved as { icon?: string | null }).icon ?? null);
  }
});

test("PATCH with an icon that isn't one of the twelve: 400 invalid_icon, nothing written", async (t) => {
  quiet(t);
  for (const icon of ["Food", "calendar", "", 5]) {
    const { log } = setup({ event: UPCOMING, updatedEvent: UPCOMING });
    const res = await patch({ icon });
    assert.equal(res.status, 400, JSON.stringify(icon));
    assert.equal(((await res.json()) as { code: string }).code, "invalid_icon");
    assert.deepEqual(log, []);
  }
});

// ── Cover photos (Oct 23, 2026; COVERS-PLAN.md, batch B1) ──────────────────

const coverKey = (n: number, ext = "jpg") => `orgs/${ORG}/events/${mid(n).replace(/^aaaaaaaa/, "3f0e7c1a")}.${ext}`;
const OLD_COVER = coverKey(1);
const NEW_COVER = coverKey(2, "webp");
const WITH_COVER = { ...UPCOMING, cover_key: OLD_COVER };
/** The cleanup's reads, in any order (they run side by side). */
const CLEANUP_READS = [
  "cover:moderation:club",
  "cover:moderation:events",
  "cover:other-events",
  "cover:posts",
  "cover:posts",
  "cover:reports",
];
/** The takedown check before a new cover is saved: the club's rows, then its events'. */
const TAKEDOWN_READS = ["cover:moderation:club", "cover:moderation:events"];
const coverReads = (log: string[]) => log.filter((l) => l.startsWith("cover:") && l !== "cover:delete").sort();

test("PATCH adding a cover: the takedown log is read, the key written, the answer carries its address only", async (t) => {
  quiet(t);
  const { log, updates, coverDeletes } = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, cover_key: NEW_COVER } });
  const res = await patch({ cover_key: NEW_COVER });
  assert.equal(res.status, 200);
  assert.deepEqual(log, [...TAKEDOWN_READS, "event:update"], "nothing to clean up: there was no cover");
  assert.equal(updates[0].cover_key, NEW_COVER);
  const text = await res.text();
  assert.equal(text.includes(NEW_COVER), false, "the key never leaves the server");
  const { event } = JSON.parse(text) as PatchAnswer;
  assert.equal(event?.cover_url, `/api/events/${EVENT}/cover?v=${NEW_COVER.split("/").pop()}`);
  assert.deepEqual(coverDeletes, []);
});

test("PATCH replacing or removing a cover: saved first, then the old file goes when nothing needs it", async (t) => {
  quiet(t);
  for (const [body, saved] of [
    [{ cover_key: NEW_COVER }, NEW_COVER],
    [{ cover_key: null }, null],
  ] as const) {
    const { log, updates, coverDeletes } = setup({ event: WITH_COVER, updatedEvent: { ...UPCOMING, cover_key: saved } });
    assert.equal((await patch(body)).status, 200, JSON.stringify(body));
    assert.equal(updates[0].cover_key, saved);
    assert.ok(log.indexOf("event:update") < log.indexOf("cover:delete"), "deleted only after the save");
    assert.deepEqual(coverReads(log.slice(log.indexOf("event:update"))), CLEANUP_READS);
    assert.deepEqual(coverDeletes, [OLD_COVER], JSON.stringify(body));
  }
});

test("PATCH keeping the cover (left out, or sent back as stored): no takedown read, no delete", async (t) => {
  quiet(t);
  for (const body of [{ location: "Room 2" }, { location: "Room 2", cover_key: OLD_COVER }]) {
    const { log, updates, coverDeletes } = setup({ event: WITH_COVER, updatedEvent: { ...WITH_COVER, location: "Room 2" } });
    assert.equal((await patch(body)).status, 200, JSON.stringify(body));
    // The place moved: the Club log line (Dec 7), and no cover work.
    assert.deepEqual(log, ["event:update", "clubLog:event_changed", "notices:collect", "notices:insert"], JSON.stringify(body));
    // Not written back (Oct 23, 2026 review): a takedown in between would be undone.
    assert.equal("cover_key" in updates[0], false, JSON.stringify(body));
    assert.deepEqual(coverDeletes, []);
  }
});

test("PATCH racing a moderator's takedown: the cover isn't written back, and the removed file stays", async (t) => {
  quiet(t);
  // Read with the cover; the takedown cleared it before the save landed.
  const { updates, coverDeletes } = setup({
    event: WITH_COVER,
    updatedEvent: { ...UPCOMING, location: "Room 2", cover_key: null },
    removedCovers: [OLD_COVER],
  });
  assert.equal((await patch({ location: "Room 2" })).status, 200);
  assert.equal("cover_key" in updates[0], false, "the edit doesn't put the picture back");
  assert.deepEqual(coverDeletes, [], "the takedown keeps the file as the record");
});

test("PATCH removing a cover something still needs (or that can't be checked): saved, and the old file stays", async (t) => {
  quiet(t);
  // Removing, not replacing: a replacement's own takedown check would
  // answer the failing log read first (500, tested below).
  for (const keepIt of [
    { openReport: true },
    { removedCovers: [OLD_COVER] },
    { otherEventWithCover: true },
    { postWithCover: true },
    { clubBanner: OLD_COVER },
    { reportsError: { code: "XX000", message: "boom" } },
    { moderationError: { code: "XX000", message: "boom" } },
    { r2: false },
  ] as Partial<World>[]) {
    const { updates, coverDeletes } = setup({ event: WITH_COVER, updatedEvent: { ...UPCOMING, cover_key: null }, ...keepIt });
    const res = await patch({ cover_key: null });
    assert.equal(res.status, 200, JSON.stringify(keepIt));
    assert.equal(updates[0].cover_key, null, JSON.stringify(keepIt));
    assert.deepEqual(coverDeletes, [], JSON.stringify(keepIt));
  }
  // A replacement whose old file an open report names keeps it too.
  const { coverDeletes } = setup({ event: WITH_COVER, updatedEvent: { ...UPCOMING, cover_key: NEW_COVER }, openReport: true });
  assert.equal((await patch({ cover_key: NEW_COVER })).status, 200);
  assert.deepEqual(coverDeletes, []);
});

test("PATCH whose old-file delete fails still answers the same 200", async (t) => {
  quiet(t);
  setup({ event: WITH_COVER, updatedEvent: { ...UPCOMING, cover_key: NEW_COVER } });
  const expected = await answer(await patch({ cover_key: NEW_COVER }));
  const { coverDeletes } = setup({ event: WITH_COVER, updatedEvent: { ...UPCOMING, cover_key: NEW_COVER }, coverDeleteFails: true });
  assert.deepEqual(await answer(await patch({ cover_key: NEW_COVER })), expected);
  assert.deepEqual(coverDeletes, [OLD_COVER], "it was tried");
});

test("PATCH with a cover moderators took down: 422 picture_removed; a failed log read: 500; nothing written", async (t) => {
  quiet(t);
  const removed = setup({ event: WITH_COVER, updatedEvent: WITH_COVER, removedCovers: [NEW_COVER] });
  const res = await patch({ cover_key: NEW_COVER });
  assert.equal(res.status, 422);
  assert.equal(((await res.json()) as { code: string }).code, "picture_removed");
  assert.deepEqual([[...removed.log].sort(), removed.updates, removed.coverDeletes], [TAKEDOWN_READS, [], []]);
  const failed = setup({ event: WITH_COVER, updatedEvent: WITH_COVER, moderationError: { code: "XX000", message: "boom" } });
  assert.equal((await patch({ cover_key: NEW_COVER })).status, 500);
  // Only the takedown log was read (the club's rows, and its events' rows
  // when checkRemovedPicture asks both side by side); nothing is written.
  assert.ok(failed.log.includes("cover:moderation:club"), JSON.stringify(failed.log));
  assert.ok(failed.log.every((l) => TAKEDOWN_READS.includes(l)), JSON.stringify(failed.log));
  assert.deepEqual(failed.updates, []);
});

test("PATCH with a key that isn't this club's cover: 400 invalid_cover before anything is read or written", async (t) => {
  quiet(t);
  for (const key of [
    `orgs/bbbbbbbb-0000-4000-8000-000000000009/events/3f0e7c1a-0000-4000-8000-000000000002.jpg`,
    `orgs/${ORG}/banner/3f0e7c1a-0000-4000-8000-000000000002.jpg`,
    "",
    7,
  ]) {
    const { log, updates } = setup({ event: WITH_COVER, updatedEvent: WITH_COVER });
    const res = await patch({ cover_key: key });
    assert.equal(res.status, 400, JSON.stringify(key));
    assert.equal(((await res.json()) as { code: string }).code, "invalid_cover");
    assert.deepEqual([log, updates], [[], []]);
  }
});

test("DELETE of an event with a cover: after the delete, the file goes; an open report keeps it", async (t) => {
  quiet(t);
  const gone = setup({ event: { ...WITH_COVER }, collect: { ok: true, ids: [] } });
  assert.equal((await del()).status, 200);
  assert.ok(gone.log.indexOf("event:delete") < gone.log.indexOf("cover:delete"));
  assert.deepEqual(coverReads(gone.log), CLEANUP_READS);
  assert.deepEqual(gone.coverDeletes, [OLD_COVER]);
  const reported = setup({ event: { ...WITH_COVER }, openReport: true });
  assert.deepEqual(await answer(await del()), { status: 200, text: JSON.stringify({ ok: true, notified: 2 }) });
  assert.deepEqual(reported.coverDeletes, []);
  const ended = setup({ event: { ...ENDED, cover_key: OLD_COVER } });
  assert.equal((await del()).status, 200);
  assert.deepEqual(ended.coverDeletes, [OLD_COVER], "an ended event's cover goes too");
  const refused = setup({ event: { ...WITH_COVER }, deleteRows: [] });
  assert.equal((await del()).status, 404);
  assert.deepEqual(refused.coverDeletes, [], "nothing deleted, nothing cleaned");
});

// ── By request and invited clubs (Dec 11, 2026; design 2.3, B2) ─────────────

const CLUB_1 = "cccccccc-0000-4000-8000-000000000001";
const CLUB_2 = "cccccccc-0000-4000-8000-000000000002";

test("PATCH By request -> open: kept askers go Going, every request row goes, 'You're in' LAST to them only", async (t) => {
  quiet(t);
  const [A, B, C] = [mid(21), mid(22), mid(23)];
  const { log, approved, goingUpserts, updates } = setup({
    event: { ...UPCOMING, admission: "request" },
    updatedEvent: { ...UPCOMING, admission: "open" },
    pending: [A, B, C],
    partState: { [B]: "kept_out" },
  });
  assert.equal((await patch({ admission: "open" })).status, 200);
  assert.equal(updates[0].admission, "open");
  assert.equal("invited_org_ids" in updates[0], false, "not a column");
  assert.deepEqual(log, ["event:update", "requests:read", "rsvps:going", "requests:delete", "approved:notify"]);
  assert.deepEqual(goingUpserts, [[
    { event_id: EVENT, user_id: A, status: "going" },
    { event_id: EVENT, user_id: C, status: "going" },
  ]], "the one kept out is not let in");
  assert.deepEqual(approved, [{
    eventId: EVENT,
    orgId: ORG,
    officerId: ME,
    userIds: [A, C],
    eventTitle: UPCOMING.title,
    eventStartsAt: UPCOMING.starts_at,
  }]);
});

test("PATCH open -> By request: nothing to do here (the database's trigger keeps who is going)", async (t) => {
  quiet(t);
  const { log, approved } = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, admission: "request" }, pending: [mid(21)] });
  assert.equal((await patch({ admission: "request" })).status, 200);
  assert.deepEqual(log, ["event:update"]);
  assert.deepEqual(approved, []);
});

test("PATCH: Members only + By request is refused before anything is written", async (t) => {
  quiet(t);
  const { log } = setup({ event: UPCOMING, updatedEvent: UPCOMING });
  const res = await patch({ visibility: "members", admission: "request" });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { code: string }).code, "invalid_admission");
  assert.deepEqual(log, []);
});

test("PATCH shrinking an invite list: the list is replaced as a set, then the audience is pruned", async (t) => {
  quiet(t);
  const invitedEvent = { ...UPCOMING, visibility: "invited" };
  const { log, invitedWrites, updates } = setup({ event: invitedEvent, updatedEvent: invitedEvent, invited: [CLUB_1, CLUB_2] });
  assert.equal((await patch({ invited_org_ids: [CLUB_1] })).status, 200);
  assert.equal("invited_org_ids" in updates[0], false);
  assert.deepEqual(invitedWrites, [["delete", [CLUB_2]]], "no club newly added, so none checked or upserted");
  assert.deepEqual(log, ["event:update", "invited:delete", "rsvps:read", "rsvps:prune"]);
});

test("PATCH of an invited event that leaves the list out keeps it: no write, no prune", async (t) => {
  quiet(t);
  const invitedEvent = { ...UPCOMING, visibility: "invited" };
  const { log, invitedWrites } = setup({ event: invitedEvent, updatedEvent: { ...invitedEvent, description: "x" }, invited: [CLUB_1] });
  assert.equal((await patch({ description: "x" })).status, 200);
  assert.deepEqual(invitedWrites, []);
  assert.deepEqual(log, ["event:update"]);
});

test("PATCH invited -> Everyone: the list is emptied and nobody is pruned (it widened)", async (t) => {
  quiet(t);
  const invitedEvent = { ...UPCOMING, visibility: "invited" };
  const { log, invitedWrites } = setup({ event: invitedEvent, updatedEvent: UPCOMING, invited: [CLUB_1, CLUB_2] });
  assert.equal((await patch({ visibility: "everyone" })).status, 200);
  assert.deepEqual(invitedWrites, [["delete", [CLUB_1, CLUB_2]]]);
  assert.equal(log.includes("rsvps:prune"), false);
});

test("PATCH of a hidden event is 404 and touches nothing", async (t) => {
  quiet(t);
  const { log } = setup({ event: { ...ENDED, deleted_at: "2026-09-30T05:00:00+00:00" }, updatedEvent: UPCOMING });
  assert.equal((await patch({ description: "x" })).status, 404);
  assert.deepEqual(log, []);
});

test("PATCH whose invite-list write fails: 500; a Members only narrowing is still pruned, an invited one waits for the re-save", async (t) => {
  quiet(t);
  const invitedEvent = { ...UPCOMING, visibility: "invited" };
  const boom = { code: "57014", message: "timeout" };
  // Invited -> Members only: the members rule ignores the list, so prune now.
  const members = setup({ event: invitedEvent, updatedEvent: MEMBERS_ONLY, invited: [CLUB_1], invitedWriteError: boom });
  assert.equal((await patch({ visibility: "members" })).status, 500);
  assert.deepEqual(members.log, ["event:update", "invited:delete", "rsvps:read", "rsvps:prune"]);
  // Everyone -> invited: the list may be partial, so no prune now...
  const first = setup({ event: UPCOMING, updatedEvent: invitedEvent, invitedWriteError: boom });
  assert.equal((await patch({ visibility: "invited", invited_org_ids: [CLUB_1] })).status, 500);
  assert.equal(first.log.includes("rsvps:prune"), false);
  // ...and the re-save (the event now invited, its list still empty) writes it and prunes.
  const again = setup({ event: invitedEvent, updatedEvent: invitedEvent, invited: [] });
  assert.equal((await patch({ visibility: "invited", invited_org_ids: [CLUB_1] })).status, 200);
  assert.deepEqual(again.log, ["event:update", "invited:upsert", "rsvps:read", "rsvps:prune"]);
});

test("PATCH of an open event still holding waiting requests (an earlier turn-off's clean-up failed): any save finishes it", async (t) => {
  quiet(t);
  const A = mid(21);
  const stale = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, description: "x" }, pending: [A] });
  assert.equal((await patch({ description: "x" })).status, 200);
  assert.deepEqual(stale.log, ["event:update", "requests:read", "rsvps:going", "requests:delete", "approved:notify"]);
  assert.deepEqual(stale.approved.map((a) => a.userIds), [[A]]);
  // Nobody waiting: the head count only, nothing written.
  const clean = setup({ event: UPCOMING, updatedEvent: { ...UPCOMING, description: "x" } });
  assert.equal((await patch({ description: "x" })).status, 200);
  assert.deepEqual(clean.log, ["event:update"]);
});

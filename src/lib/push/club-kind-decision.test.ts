/**
 * Who gets the Dec 9, 2026 club pushes (club-kind-decision.ts): one case per
 * send-time rule, the club mute set, the self skip, and the one-a-day backstop.
 *
 * Run with: node --test src/lib/push/club-kind-decision.test.ts
 *
 * WHY THE RESOLVE HOOK: the module imports "@/..." and extensionless relative
 * paths, which tsc and Next resolve and Node's type stripping doesn't.
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks: (hooks: { resolve: (s: string, c: unknown, n: NextResolve) => unknown }) => void;
};
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const M = await import("./club-kind-decision");
type Facts = import("./club-kind-decision").ClubFacts;
type Org = import("./club-kind-decision").ClubOrg;

const NOW = Date.parse("2026-12-09T18:00:00Z");
const LATER = "2026-12-10T03:00:00Z";
const EARLIER = "2026-12-09T12:00:00Z";
const ME = "user-me";
const CLUB = "club-1";

const club = (over: Partial<Org> = {}): Org => ({
  id: CLUB, handle: "club", name: "The Club", hidden_at: null, join_policy: null, audience: null, is_public: true,
  verified: false, ...over,
});
const facts = (over: Partial<Facts> = {}): Facts => ({
  noticeEvent: new Map([["n-ev", "ev-1"]]),
  events: new Map([["ev-1", { id: "ev-1", org_id: CLUB, title: "Game night", starts_at: LATER, ends_at: LATER, visibility: "everyone" }]]),
  roles: new Map(),
  going: new Set(),
  muted: new Set(),
  access: new Set(),
  pendingAsks: new Set(),
  updates: new Map(),
  goingOnly: new Set(),
  audienceOk: new Set(),
  liveOffers: new Set(),
  ...over,
});

function decide(
  type: string,
  opts: { facts?: Facts; org?: Org | null; admin?: boolean; messageId?: string | null; messages?: Map<string, { removed_at: string | null }> } = {},
) {
  const org = opts.org === undefined ? club() : opts.org;
  return M.decideClubKind({
    notice: { id: type.startsWith("event_") ? "n-ev" : "n-club", type, org_id: CLUB, message_id: opts.messageId ?? null },
    recipient: { id: ME, is_platform_admin: opts.admin ?? false },
    orgs: new Map(org ? [[org.id, org]] : []),
    messages: opts.messages ?? new Map(),
    eventNotices: new Map(),
    facts: opts.facts ?? facts(),
    now: NOW,
  });
}
const reason = (d: ReturnType<typeof decide>) => (d.go ? "go" : d.reason);
const role = (r: string) => facts({ roles: new Map([[`${CLUB}:${ME}`, r]]) });

test("a hidden or missing club stops every club kind", () => {
  assert.equal(reason(decide("org_role_given", { org: null, facts: role("owner") })), "source_gone");
  assert.equal(reason(decide("board_post", { org: club({ hidden_at: EARLIER }), facts: role("member") })), "hidden_club");
  assert.equal(reason(decide("event_new", { org: club({ hidden_at: EARLIER }) })), "hidden_club");
});

test("org_role_given: only someone still an owner or officer", () => {
  assert.equal(reason(decide("org_role_given")), "not_officer");
  assert.equal(reason(decide("org_role_given", { facts: role("member") })), "not_officer");
  assert.equal(reason(decide("org_role_given", { facts: role("admin") })), "go");
});

test("org_verified: the club still verified, and the recipient still runs it", () => {
  assert.equal(reason(decide("org_verified", { facts: role("owner") })), "not_verified");
  assert.equal(reason(decide("org_verified", { org: club({ verified: true }), facts: role("member") })), "not_officer");
  assert.equal(reason(decide("org_verified", { org: club({ verified: true }), facts: role("owner") })), "go");
});

test("org_verify_asked: founders only, and only while the club isn't verified", () => {
  assert.equal(reason(decide("org_verify_asked", { facts: role("owner") })), "not_admin");
  assert.equal(reason(decide("org_verify_asked", { admin: true, org: club({ verified: true }) })), "already_verified");
  assert.equal(reason(decide("org_verify_asked", { admin: true })), "go");
});

test("board_post: members only, not muted, and the post not deleted", () => {
  assert.equal(reason(decide("board_post")), "not_member");
  const mutedMember = facts({ roles: new Map([[`${CLUB}:${ME}`, "member"]]), muted: new Set([`${CLUB}:${ME}`]) });
  assert.equal(reason(decide("board_post", { facts: mutedMember })), "club_muted");
  assert.equal(reason(decide("board_post", { facts: role("member"), messageId: "m-1" })), "removed");
  const gone = new Map([["m-1", { removed_at: EARLIER }]]);
  assert.equal(reason(decide("board_post", { facts: role("member"), messageId: "m-1", messages: gone })), "removed");
  const live = new Map([["m-1", { removed_at: null }]]);
  const d = decide("board_post", { facts: role("member"), messageId: "m-1", messages: live });
  assert.ok(d.go);
  assert.equal(d.clubId, CLUB);
});

test("a club mute stops event_new and board_post, never event_changed", () => {
  const muted = new Set([`${CLUB}:${ME}`]);
  assert.equal(reason(decide("event_new", { facts: facts({ muted }) })), "club_muted");
  assert.equal(reason(decide("event_changed", { facts: facts({ muted }) })), "go");
});

test("event_new: an event not open to everyone needs the database's yes (access), whatever the role", () => {
  const closed = (visibility: string | null, access: Set<string>, roles = new Map<string, string>()) =>
    facts({
      roles,
      access,
      events: new Map([["ev-1", { id: "ev-1", org_id: CLUB, title: "Retreat", starts_at: LATER, ends_at: LATER, visibility }]]),
    });
  // Members only, invited clubs, and anything unknown fail closed.
  for (const v of ["members", "invited", "junk", null]) {
    assert.equal(reason(decide("event_new", { facts: closed(v, new Set()) })), "no_access", String(v));
    // A role alone is no longer the test: the access read decides (call 13 included).
    assert.equal(reason(decide("event_new", { facts: closed(v, new Set(), new Map([[`${CLUB}:${ME}`, "member"]])) })), "no_access");
  }
  const d = decide("event_new", { facts: closed("members", new Set([`ev-1:${ME}`])) });
  assert.ok(d.go);
  assert.equal(d.clubId, CLUB);
  assert.equal(d.event.kind, "event_new");
});

test("an event that is gone or has ended sends nothing", () => {
  assert.equal(reason(decide("event_changed", { facts: facts({ events: new Map() }) })), "source_gone");
  const ended = facts({
    events: new Map([["ev-1", { id: "ev-1", org_id: CLUB, title: "x", starts_at: EARLIER, ends_at: EARLIER, visibility: "everyone" }]]),
  });
  assert.equal(reason(decide("event_changed", { facts: ended })), "ended");
});

test("both reminders need the recipient still going or maybe", () => {
  for (const type of ["event_reminder_day", "event_reminder_hour"]) {
    assert.equal(reason(decide(type)), "not_going");
    assert.equal(reason(decide(type, { facts: facts({ going: new Set([`ev-1:${ME}`]) }) })), "go");
  }
});

test("the self skip spares reminders: an event's creator is still reminded", () => {
  assert.equal(M.skipsSelf("event_reminder_day", ME, ME), false);
  assert.equal(M.skipsSelf("event_reminder_hour", ME, ME), false);
  // An update's actor is the creator standing in too: another officer's reaches them.
  assert.equal(M.skipsSelf("event_update", ME, ME), false);
  assert.equal(M.skipsSelf("event_new", ME, ME), true);
  assert.equal(M.skipsSelf("like", ME, ME), true);
  assert.equal(M.skipsSelf("like", "someone-else", ME), false);
});

test("clubMuteKeys: a muted room row mutes; a page mute counts only without a room row", () => {
  const keys = M.clubMuteKeys({
    orgs: [CLUB, "club-2"],
    recipients: ["a", "b", "c"],
    rooms: [{ id: "lounge-1", org_id: CLUB }, { id: "lounge-2", org_id: "club-2" }],
    roomRows: [
      { channel_id: "lounge-1", user_id: "a", muted_until: LATER },
      { channel_id: "lounge-1", user_id: "b", muted_until: null },
      { channel_id: "lounge-2", user_id: "a", muted_until: EARLIER },
    ],
    postMutes: [
      { org_id: CLUB, user_id: "b" },
      { org_id: CLUB, user_id: "c" },
      { org_id: "club-2", user_id: "outsider" },
    ],
    now: new Date(NOW),
  });
  assert.deepEqual([...keys].sort(), [`${CLUB}:a`, `${CLUB}:c`]);
});

test("the one-a-day backstop: new events and Board posts only, keyed by club and campus day", () => {
  const l = M.clubDailyLimit("event_new", CLUB, ME, NOW);
  assert.ok(l);
  assert.equal(l.limit, 1);
  assert.equal(l.windowSec, 86_400);
  assert.equal(l.reason, "club_daily");
  assert.equal(l.key, `push-club-day:${ME}:${CLUB}:2026-12-09`);
  assert.equal(M.clubDailyLimit("board_post", CLUB, ME, NOW)?.key, l.key);
  // 11 PM on campus is still Dec 9; 1 AM is Dec 10.
  assert.equal(M.clubDailyLimit("event_new", CLUB, ME, Date.parse("2026-12-10T04:30:00Z"))?.key, l.key);
  assert.notEqual(M.clubDailyLimit("event_new", CLUB, ME, Date.parse("2026-12-10T06:30:00Z"))?.key, l.key);
  for (const kind of ["event_changed", "event_cancelled", "event_reminder_day", "event_reminder_hour", "like"]) {
    assert.equal(M.clubDailyLimit(kind, CLUB, ME, NOW), null);
  }
  assert.equal(M.clubDailyLimit("event_new", null, ME, NOW), null);
});

// ── "By request" events and hidden events (Dec 11, 2026) ───────────────────

const ev1 = (over: Record<string, unknown> = {}) =>
  new Map([["ev-1", { id: "ev-1", org_id: CLUB, title: "Game night", starts_at: LATER, ends_at: LATER, visibility: "everyone", ...over }]]);

test("an event the club deleted (hidden, call 14) sends nothing of any kind", () => {
  const hidden = { deleted_at: EARLIER };
  for (const type of ["event_new", "event_changed", "event_reminder_day", "event_request", "event_request_approved"]) {
    const f = facts({
      events: ev1(hidden),
      going: new Set([`ev-1:${ME}`]),
      access: new Set([`ev-1:${ME}`]),
      pendingAsks: new Set(["ev-1"]),
      roles: new Map([[`${CLUB}:${ME}`, "owner"]]),
    });
    assert.equal(reason(decide(type, { facts: f })), "source_gone", type);
  }
});

test("event_request: only a current owner or officer, and only while a request still waits", () => {
  const f = (role: string | null, pending: boolean) =>
    facts({
      events: ev1({ admission: "request" }),
      roles: role ? new Map([[`${CLUB}:${ME}`, role]]) : new Map(),
      pendingAsks: pending ? new Set(["ev-1"]) : new Set(),
    });
  assert.equal(reason(decide("event_request", { facts: f(null, true) })), "not_officer");
  assert.equal(reason(decide("event_request", { facts: f("member", true) })), "not_officer");
  assert.equal(reason(decide("event_request", { facts: f("admin", false) })), "request_closed");
  const d = decide("event_request", { facts: f("admin", true) });
  assert.ok(d.go);
  assert.equal(d.kind, "event_request");
  assert.equal(d.event.kind, "event_request");
  assert.equal(d.clubId, CLUB);
  assert.equal(reason(decide("event_request", { facts: f("owner", true), org: club({ hidden_at: EARLIER }) })), "hidden_club");
});

test("event_request_approved: only while the asker may still go (not outside, not kept out)", () => {
  assert.equal(reason(decide("event_request_approved", { facts: facts({ events: ev1({ admission: "request" }) }) })), "no_access");
  const d = decide("event_request_approved", {
    facts: facts({ events: ev1({ admission: "request" }), access: new Set([`ev-1:${ME}`]) }),
  });
  assert.ok(d.go);
  assert.equal(d.event.kind, "event_request_approved");
  // A club mute never stops a "You're in": it's the answer to their own request.
  const muted = facts({ events: ev1(), access: new Set([`ev-1:${ME}`]), muted: new Set([`${CLUB}:${ME}`]) });
  assert.equal(reason(decide("event_request_approved", { facts: muted })), "go");
  assert.equal(M.ROLE_KINDS.has("event_request"), true);
  assert.equal(M.MUTABLE_KINDS.has("event_request"), false);
});

// ── An event update, and handing a club over (Dec 14, 2026) ────────────────

const UPD = { id: "up-1", body: "Use the side door.", removed_at: null as string | null };
const key = `ev-1:${ME}`;
const updateFacts = (over: Partial<Facts> = {}) =>
  facts({ updates: new Map([["n-ev", UPD]]), goingOnly: new Set([key]), audienceOk: new Set([key]), ...over });

test("event_update: still there, the recipient still Going and still allowed", () => {
  const d = decide("event_update", { facts: updateFacts() });
  assert.ok(d.go);
  assert.deepEqual(d.event, { kind: "event_update", eventId: "ev-1", updateId: "up-1", club: club(), text: "Use the side door." });
  assert.equal(d.clubId, null, "never spends the club's one push a day");
  assert.equal(reason(decide("event_update", { facts: updateFacts({ updates: new Map() }) })), "removed");
  const removed = new Map([["n-ev", { ...UPD, removed_at: EARLIER }]]);
  assert.equal(reason(decide("event_update", { facts: updateFacts({ updates: removed }) })), "removed");
  // Interested counts as "going" for a reminder, and "ask" as access: neither does here.
  assert.equal(reason(decide("event_update", { facts: updateFacts({ goingOnly: new Set(), going: new Set([key]) }) })), "not_going");
  assert.equal(reason(decide("event_update", { facts: updateFacts({ audienceOk: new Set(), access: new Set([key]) }) })), "no_access");
});

test("event_update: not for an event that ended or was cancelled or a hidden club; a club mute doesn't stop it", () => {
  assert.equal(reason(decide("event_update", { facts: updateFacts({ events: ev1({ ends_at: EARLIER }) }) })), "ended");
  assert.equal(reason(decide("event_update", { facts: updateFacts({ events: ev1({ deleted_at: EARLIER }) }) })), "source_gone");
  assert.equal(reason(decide("event_update", { facts: updateFacts(), org: club({ hidden_at: EARLIER }) })), "hidden_club");
  assert.equal(reason(decide("event_update", { facts: updateFacts({ muted: new Set([`${CLUB}:${ME}`]) }) })), "go");
  assert.equal(M.MUTABLE_KINDS.has("event_update"), false);
  assert.equal(M.clubDailyLimit("event_update", CLUB, ME, NOW), null);
});

test("a hand-over: the offer only while it stands, and an answer only while it's still true", () => {
  assert.equal(reason(decide("club_handover_offer", { facts: role("admin") })), "offer_closed");
  const d = decide("club_handover_offer", { facts: facts({ liveOffers: new Set([`${CLUB}:${ME}`]) }) });
  assert.ok(d.go);
  assert.deepEqual(d.event, { kind: "club_handover_offer", orgId: CLUB, club: club() });
  assert.equal(reason(decide("club_handover_done", { facts: role("admin") })), "go");
  assert.equal(reason(decide("club_handover_done")), "go", "they can have left already");
  assert.equal(reason(decide("club_handover_done", { facts: role("owner") })), "owner_again");
  assert.equal(reason(decide("club_handover_declined", { facts: role("owner") })), "go");
  assert.equal(reason(decide("club_handover_declined", { facts: role("admin") })), "not_owner");
  assert.equal(reason(decide("club_handover_offer", { org: club({ hidden_at: EARLIER }) })), "hidden_club");
});

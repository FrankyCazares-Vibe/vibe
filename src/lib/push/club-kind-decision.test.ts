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

test("event_new: a Members only event needs the recipient to be a member", () => {
  const membersOnly = (roles: Map<string, string>) =>
    facts({
      roles,
      events: new Map([["ev-1", { id: "ev-1", org_id: CLUB, title: "Retreat", starts_at: LATER, ends_at: LATER, visibility: "members" }]]),
    });
  assert.equal(reason(decide("event_new", { facts: membersOnly(new Map()) })), "no_access");
  const d = decide("event_new", { facts: membersOnly(new Map([[`${CLUB}:${ME}`, "member"]])) });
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

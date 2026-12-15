/**
 * Who gets the Dec 9, 2026 club pushes (migration 20261209120000), decided
 * at send time. Pulled out of dispatch.ts so every rule is unit-tested
 * without web-push, Next or a database (club-kind-decision.test.ts):
 * dispatch.ts reads the rows, this file answers.
 *
 * PURE: plain data in, a decision out. Its imports are pure too.
 */

import { campusDay } from "@/components/campus/tonight/campus-time";
import { eventIsClosed } from "@/lib/events/admission";
import { mutedFrom, type MuteRoomRow, type PostMuteRow } from "@/lib/notify/club-mute";
import { isEventNoticeType, isReminderType } from "@/lib/notify/notice-kinds";
import { OFFICER_ROLES } from "@/lib/orgs/join-state";

import type { ClubPushKind, PushClub, PushEvent } from "./payload";

/**
 * The kinds that send-time checks read the recipient's club role for (Dec 9;
 * Dec 11 adds `event_request`: only a current owner or officer hears it;
 * Dec 14 the two answers to a hand-over, which a later one can overtake).
 */
export const ROLE_KINDS: ReadonlySet<string> = new Set([
  "org_role_given", "org_verified", "event_new", "board_post", "event_request",
  "club_handover_done", "club_handover_declined",
]);
/** The Dec 9 kinds a club mute silences (Franky: never a change or a cancel). */
export const MUTABLE_KINDS: ReadonlySet<string> = new Set(["event_new", "board_post"]);
/** The kinds that share one push a day per club per person (Franky, Dec 9). */
export const CLUB_DAILY_KINDS: ReadonlySet<string> = MUTABLE_KINDS;

/**
 * True when a row is skipped because its actor is its recipient. A reminder's
 * actor is only the event's creator standing in for the NOT NULL column: the
 * creator going to their own event is still reminded. The same stand-in is on
 * an update (the database never sends one to the officer who wrote it), so a
 * creator who is going hears another officer's.
 */
export function skipsSelf(type: string | null | undefined, actorId: string, recipientId: string): boolean {
  return actorId === recipientId && !isReminderType(type) && type !== "event_update";
}

/** A club as the checks read it; dispatch.ts's OrgRow fits. */
export type ClubOrg = PushClub & { id: string; verified: boolean | null };
/** An event a Dec 9 notice is about. */
export type ClubEvent = {
  id: string;
  org_id: string | null;
  title: string | null;
  starts_at: string | null;
  ends_at: string | null;
  visibility: string | null;
  /** Set when the club deleted it after it ended or after check-ins (call 14): it sends nothing. */
  deleted_at?: string | null;
  /** "open" | "request" (By request). */
  admission?: string | null;
};
/** What the Dec 9 notices are asked again at send time, keyed by the claim's ids. */
export type ClubFacts = {
  /** An event kind's `event_id`, by notification id. */
  noticeEvent: Map<string, string | null>;
  events: Map<string, ClubEvent>;
  /** `${org}:${user}` → role, for the recipients of a club kind. */
  roles: Map<string, string>;
  /** `${event}:${user}` for a reminder's recipient still going or maybe. */
  going: Set<string>;
  /** `${org}:${user}` for a recipient who muted the club (club-mute.ts's rule). */
  muted: Set<string>;
  /**
   * `${event}:${user}` for a recipient who may still see the event and take
   * part (`event_part_state` is "ok" or "ask", not "outside" or "kept_out"),
   * read by dispatch with the service role for a new event that isn't open
   * to everyone and for every "You're in". Missing means no push.
   */
  access: Set<string>;
  /** Event ids with at least one request to go still waiting. */
  pendingAsks: Set<string>;
  /** An `event_update`'s update, by notification id. Missing means no push. */
  updates: Map<string, { id: string; body: string; removed_at: string | null }>;
  /** `${event}:${user}` for an update's recipient still Going: never maybe, unlike `going`. */
  goingOnly: Set<string>;
  /** `${event}:${user}` for an update's recipient `event_audience_ok` allows: "ok" only, unlike `access`. */
  audienceOk: Set<string>;
  /** `${org}:${user}` for an officer whose offer to take over a club still stands. */
  liveOffers: Set<string>;
};

/**
 * club-mute.ts's rule, club by club, as `${org}:${user}` keys: a muted Lounge
 * or Board row mutes; the club page's "Mute posts" counts only for someone
 * with no such row.
 */
export function clubMuteKeys(input: {
  orgs: readonly string[];
  recipients: readonly string[];
  rooms: ReadonlyArray<{ id: string; org_id: string }>;
  roomRows: ReadonlyArray<MuteRoomRow & { channel_id: string }>;
  postMutes: ReadonlyArray<PostMuteRow & { org_id: string }>;
  now: Date;
}): Set<string> {
  const orgOfRoom = new Map(input.rooms.map((r) => [r.id, r.org_id]));
  const muted = new Set<string>();
  for (const org of input.orgs) {
    const roomRowsHere = input.roomRows.filter((r) => orgOfRoom.get(r.channel_id) === org);
    const postHere = input.postMutes.filter((m) => m.org_id === org);
    for (const user of mutedFrom(input.recipients, roomRowsHere, postHere, input.now)) muted.add(`${org}:${user}`);
  }
  return muted;
}

type EventKind =
  | "event_new" | "event_changed" | "event_reminder_day" | "event_reminder_hour"
  | "event_request" | "event_request_approved";
type ClubKind = ClubPushKind | EventKind | "event_update";

export type ClubDecision =
  | { go: true; kind: ClubKind; event: PushEvent; clubId: string | null }
  | { go: false; reason: string };

const stop = (reason: string): ClubDecision => ({ go: false, reason });
const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

/**
 * The Dec 9 club kinds. All are from the club (their actor was never
 * checked). Each needs its club still visible, and then:
 * - org_role_given: the recipient is still an owner or officer;
 * - org_verified: the club is still verified, and the recipient still runs it;
 * - org_verify_asked: the recipient is a founder, and the club isn't verified yet;
 * - board_post: the recipient is still a member, hasn't muted the club, and
 *   the post (when the row names it) wasn't deleted;
 * - an event kind: the event still exists, hasn't ended and wasn't deleted
 *   (hidden, call 14); a new event also needs the club unmuted and, when it
 *   isn't open to everyone (Members only, invited clubs), the recipient's
 *   access (`facts.access`); a reminder needs the recipient still going or
 *   maybe. A change always pushes, mute or not (Franky).
 * - event_request (Dec 11): the recipient still runs the club and a request
 *   to go still waits; event_request_approved: the asker's access.
 * - event_update (Dec 14): the club hasn't removed it, and the recipient is
 *   still Going and still allowed. Mute or not: they said they're going.
 * - club_handover_offer: the offer still stands; club_handover_done: they
 *   aren't the owner again; club_handover_declined: they still are.
 * The Settings switch is asked by the caller (pushKindOn), after this.
 */
export function decideClubKind(input: {
  notice: { id: string; type: string; org_id: string | null; message_id: string | null };
  recipient: { id: string; is_platform_admin: boolean | null };
  orgs: ReadonlyMap<string, ClubOrg>;
  messages: ReadonlyMap<string, { removed_at: string | null }>;
  eventNotices: ReadonlyMap<string, { event_title: string | null; event_starts_at: string | null }>;
  facts: ClubFacts;
  now: number;
}): ClubDecision {
  const { notice: n, facts: f, orgs } = input;
  const r = input.recipient.id;
  const roleIn = (orgId: string) => f.roles.get(`${orgId}:${r}`) ?? null;
  const runs = (orgId: string) => {
    const role = roleIn(orgId);
    return role != null && (OFFICER_ROLES as readonly string[]).includes(role);
  };

  if (!isEventNoticeType(n.type)) {
    const org = n.org_id ? orgs.get(n.org_id) : undefined;
    if (!org) return stop("source_gone");
    if (org.hidden_at) return stop("hidden_club");
    const kind = n.type as ClubPushKind;
    if (kind === "org_role_given" && !runs(org.id)) return stop("not_officer");
    if (kind === "org_verified") {
      if (org.verified !== true) return stop("not_verified");
      if (!runs(org.id)) return stop("not_officer");
    }
    if (kind === "org_verify_asked") {
      if (input.recipient.is_platform_admin !== true) return stop("not_admin");
      if (org.verified === true) return stop("already_verified");
    }
    if (kind === "club_handover_offer" && !f.liveOffers.has(`${org.id}:${r}`)) return stop("offer_closed");
    if (kind === "club_handover_done" && roleIn(org.id) === "owner") return stop("owner_again");
    if (kind === "club_handover_declined" && roleIn(org.id) !== "owner") return stop("not_owner");
    if (kind === "board_post") {
      if (roleIn(org.id) == null) return stop("not_member");
      if (f.muted.has(`${org.id}:${r}`)) return stop("club_muted");
      if (n.message_id) {
        const msg = input.messages.get(n.message_id);
        if (!msg || msg.removed_at) return stop("removed");
      }
    }
    return { go: true, kind, event: { kind, orgId: org.id, club: org }, clubId: org.id };
  }

  const eventId = f.noticeEvent.get(n.id) ?? null;
  const ev = eventId ? f.events.get(eventId) : undefined;
  if (!ev || ev.deleted_at) return stop("source_gone");
  const org = ev.org_id ? orgs.get(ev.org_id) : undefined;
  if (ev.org_id && (!org || org.hidden_at)) return stop("hidden_club");
  if (!(time(ev.ends_at) > input.now)) return stop("ended");
  if (n.type === "event_update") {
    const u = f.updates.get(n.id);
    if (!u || u.removed_at) return stop("removed");
    if (!f.goingOnly.has(`${ev.id}:${r}`)) return stop("not_going");
    if (!f.audienceOk.has(`${ev.id}:${r}`)) return stop("no_access");
    return {
      go: true,
      kind: "event_update",
      event: { kind: "event_update", eventId: ev.id, updateId: u.id, club: org ?? null, text: u.body },
      clubId: null,
    };
  }
  const kind = n.type as EventKind;
  const clubId = n.org_id ?? ev.org_id;
  const access = f.access.has(`${ev.id}:${r}`);
  if (kind === "event_new") {
    if (clubId && f.muted.has(`${clubId}:${r}`)) return stop("club_muted");
    // Fail closed: anything but exactly "everyone" needs the database's yes.
    if (eventIsClosed(ev.visibility) && !access) return stop("no_access");
  }
  if (kind === "event_request") {
    if (!clubId || !runs(clubId)) return stop("not_officer");
    if (!f.pendingAsks.has(ev.id)) return stop("request_closed");
  }
  if (kind === "event_request_approved" && !access) return stop("no_access");
  if ((kind === "event_reminder_day" || kind === "event_reminder_hour") && !f.going.has(`${ev.id}:${r}`)) {
    return stop("not_going");
  }
  const copy = input.eventNotices.get(n.id);
  return {
    go: true,
    kind,
    event: {
      kind,
      eventId: ev.id,
      club: org ?? null,
      eventTitle: copy?.event_title ?? ev.title,
      eventStartsAt: copy?.event_starts_at ?? ev.starts_at,
    },
    clubId: clubId ?? null,
  };
}

/**
 * The send-time backstop for one push a day per club per person (new events
 * and Board posts share it). The limit is meant to be spent when the notices
 * are written (src/lib/notify/club-notice.ts sends a second one quietly);
 * this stops a drain that raced that write. The key carries the campus day,
 * so it starts over at campus midnight. The limiter's 86,400 s windows start
 * at midnight UTC, so a racing pair split across that edge (7 or 8 PM on
 * campus) can still both go: the write-time rule covers every other case.
 * Null for any other kind, or a push with no club.
 */
export function clubDailyLimit(
  kind: string,
  clubId: string | null | undefined,
  recipientId: string,
  nowMs: number,
): { key: string; limit: number; windowSec: number; reason: string } | null {
  if (!CLUB_DAILY_KINDS.has(kind) || !clubId) return null;
  return {
    key: `push-club-day:${recipientId}:${clubId}:${campusDay(nowMs).key}`,
    limit: 1,
    windowSec: 86_400,
    reason: "club_daily",
  };
}

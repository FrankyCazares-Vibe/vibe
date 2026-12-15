/**
 * Every notification kind, and the in-app words and taps for the kinds added
 * since Dec 9, 2026 (migration 20261209120000_notice_kinds.sql; Franky:
 * "literally everything, think of Instagram").
 *
 * PURE AND CLIENT-SAFE: two runtime imports, event-notice.ts (pure, the campus
 * clock) and request-copy.ts (pure words), so the Otto renderers can use it
 * and node:test can load it.
 * public/html/_otto.js (the static profile's Otto) hand-copies the words:
 * change both together.
 *
 * FROM THE CLUB (or from Vibe), NEVER A PERSON. Every new kind except
 * `repost` is a club notice: its `actor_id` (the officer, the admin, or the
 * event's creator for a reminder) is never shown, and blocking that person
 * doesn't hide it (CLUB_NOTICE_TYPES in event-notice.ts).
 *
 * HONESTY (desk.ts's rule): nothing here says Otto or Vibe will remind or
 * send anything. A reminder row says "Reminder", never "in an hour", because
 * it may be read long after it landed.
 */

import { REQUEST_COPY } from "../events/request-copy";
import { clubNameText, eventTitleText, eventWhenText } from "../push/event-notice";

/**
 * Every type `notifications_type_check` allows, old ones first: the Dec 9
 * kinds (20261209120000), the two "By request" kinds (20261211180000), then
 * the event update and the three hand-over kinds (Dec 14, 2026).
 */
export const NOTICE_TYPES = [
  "follow",
  "connection",
  "like",
  "comment",
  "mention",
  "org_invite",
  "org_request_approved",
  "event_cancelled",
  "org_join_request",
  "org_role_given",
  "org_verified",
  "org_verify_asked",
  "event_changed",
  "event_new",
  "board_post",
  "event_reminder_day",
  "event_reminder_hour",
  "repost",
  "event_request",
  "event_request_approved",
  "event_update",
  "club_handover_offer",
  "club_handover_done",
  "club_handover_declined",
] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

/** The nine kinds 20261209120000 adds, in the CHECK's order. */
export const NEW_NOTICE_TYPES = NOTICE_TYPES.slice(9, 18) as readonly NoticeType[];

/**
 * The two kinds 20261211180000 adds ("By request" events, Dec 11, 2026):
 * - `event_request`: to a club's owner and officers, "New requests to go to
 *   <event>". It never names who asked (the list is one tap away, behind the
 *   officer check); its `actor_id` is the first asker only because the
 *   column is NOT NULL, and is never sent or shown.
 * - `event_request_approved`: to the asker, "<Club> approved your request to
 *   go to <event>." Its `actor_id` is the officer, never shown.
 * Both are club notices and both carry the event and its club.
 */
export const REQUEST_NOTICE_TYPES: readonly NoticeType[] = ["event_request", "event_request_approved"];

/**
 * An update from a club to the people going to its event (Dec 14, 2026). The
 * row holds `event_update_id`, never the words: they stay in `event_updates`
 * and the readers fetch them (withEventNotices in event-notice.ts). Only the
 * database writes these rows (`event_update_send`: the cap, who is going and
 * the notices are one transaction), so planNoticeRows refuses the kind. Its
 * `actor_id` is the event's creator, never shown.
 */
export const UPDATE_NOTICE_TYPES: readonly NoticeType[] = ["event_update"];

/**
 * Handing a club to one of its officers (Dec 14, 2026): the offer, to the
 * officer asked; done, to the old owner; declined, to the owner. They name
 * the club, never a person (src/lib/orgs/handover-notices.ts writes them).
 */
export const HANDOVER_NOTICE_TYPES: readonly NoticeType[] = [
  "club_handover_offer",
  "club_handover_done",
  "club_handover_declined",
];

/** The two reminder kinds: one each per student per event (a unique index). */
export const REMINDER_TYPES: readonly NoticeType[] = ["event_reminder_day", "event_reminder_hour"];

/** Kinds about one event: the row carries `event_id` and a copy of its title and start. */
export const EVENT_NOTICE_TYPES: readonly NoticeType[] = [
  "event_changed",
  "event_new",
  "event_reminder_day",
  "event_reminder_hour",
  "event_request",
  "event_request_approved",
  "event_update",
];

/** Kinds about one club: the row carries `org_id`. */
export const ORG_NOTICE_TYPES: readonly NoticeType[] = [
  "org_role_given",
  "org_verified",
  "org_verify_asked",
  "event_new",
  "board_post",
  "event_request",
  "event_request_approved",
  "event_update",
  ...HANDOVER_NOTICE_TYPES,
];

/**
 * The new kinds that are from a club (or Vibe), never a person: the Dec 9
 * kinds but `repost`, both request kinds, the event update and the hand-over
 * kinds.
 */
export const NEW_CLUB_NOTICE_TYPES: readonly NoticeType[] = [
  ...NEW_NOTICE_TYPES.filter((t) => t !== "repost"),
  ...REQUEST_NOTICE_TYPES,
  ...UPDATE_NOTICE_TYPES,
  ...HANDOVER_NOTICE_TYPES,
];

const has = (list: readonly string[], t: unknown): boolean => typeof t === "string" && list.includes(t);

export function isNoticeType(t: unknown): t is NoticeType {
  return has(NOTICE_TYPES, t);
}
export function isReminderType(t: unknown): boolean {
  return has(REMINDER_TYPES, t);
}
export function isEventNoticeType(t: unknown): boolean {
  return has(EVENT_NOTICE_TYPES, t);
}
/** One of the club kinds added since Dec 9 (not `event_cancelled`, which has its own words). */
export function isNewClubNotice(t: unknown): boolean {
  return has(NEW_CLUB_NOTICE_TYPES, t);
}

// ── The words ───────────────────────────────────────────────────────────────

/** What a row knows: the club and the event come from the readers' joins. */
export type NoticeFacts = {
  type: string;
  orgName?: string | null;
  orgHandle?: string | null;
  eventId?: string | null;
  eventTitle?: string | null;
  eventStartsAt?: string | null;
  postId?: string | null;
  /** An `event_update`'s words; the readers fetch them (event-notice.ts). */
  updateText?: string | null;
};

/**
 * How much of an update a row shows. With "Update · " and the time it fits a
 * row's two lines on a computer; a phone's row cuts at two lines by itself.
 * The whole text is on the event, one tap away.
 */
const UPDATE_ROW_MAX = 60;

/** An update's words on one line, cut to UPDATE_ROW_MAX; null when unread. */
function updateRowText(text: string | null | undefined): string | null {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  const chars = Array.from(flat);
  return chars.length <= UPDATE_ROW_MAX ? flat : `${chars.slice(0, UPDATE_ROW_MAX - 1).join("").trimEnd()}…`;
}

/**
 * The words for one of the club kinds added since Dec 9, or null for any other type.
 * - `title`: the desk row's title. An event kind is titled with the event's
 *   name, so a narrow row never cuts it off (the cancelled row's rule); a
 *   club kind with what happened ("New on the Board"), never the club.
 * - `detail`: the desk row's second line: an event kind's label, time and
 *   club; a club kind's club name (the part a narrow row cuts).
 * - `line`: one sentence for the plain lists (OttoActivity, the legacy panel).
 */
export function clubNoticeWords(f: NoticeFacts): { title: string; detail?: string; line: string } | null {
  const club = clubNameText({ name: f.orgName });
  const event = eventTitleText(f.eventTitle);
  const when = eventWhenText(f.eventStartsAt);
  const dot = (...parts: Array<string | null>) => parts.filter(Boolean).join(" · ");
  // The time before the club (R23, Dec 10): when a narrow row cuts the
  // second line, the club's name goes, never the time.
  const eventRow = (label: string, line: string) => ({
    title: event,
    detail: dot(label, when, f.orgName?.trim() ? club : null),
    line: dot(line, when),
  });
  // A club kind leads with what happened and puts the club on the second line
  // (N8, Dec 10): a phone row cuts each line at two, so a long club name in
  // the title cut the verb ("Riverside Night Photo / Collective posted on…")
  // and the Board and role rows read alike. Now the name is what gets cut.
  // A club that couldn't be read keeps the one sentence ("A club gave you…").
  const clubRow = (title: string, line: string) =>
    f.orgName?.trim() ? { title, detail: club, line } : { title: line, line };
  switch (f.type) {
    case "org_role_given":
      // Officer or a first title (Dec 10, 2026): words that fit both.
      return clubRow("You have a new role", `${club} gave you a new role`);
    case "org_verified":
      return clubRow("Verified by Vibe", `Vibe verified ${club}`);
    case "org_verify_asked":
      return clubRow("Asked to be verified", `${club} asked to be verified`);
    case "board_post":
      return clubRow("New on the Board", `${club} posted on the Board`);
    case "event_new":
      return eventRow("New event", `${club} added ${event}`);
    case "event_changed":
      // The row can't tell which moved (no column says, and none is added in
      // this wave), so it never reads as if the time moved when only the place
      // did (R27, Dec 10): "time or place", then the event's start as saved.
      return eventRow("New time or place", `${club} changed the time or place of ${event}`);
    case "event_reminder_day":
    case "event_reminder_hour":
      return eventRow("Reminder", `Reminder: ${event}`);
    case "event_request":
      // Never the person who asked: the officers' list is one tap away.
      return eventRow(REQUEST_COPY.noticeAskTitle, REQUEST_COPY.noticeAskDesk(event));
    case "event_request_approved": {
      const said = f.orgName?.trim()
        ? REQUEST_COPY.noticeApprovedNamed(club, event)
        : REQUEST_COPY.noticeApprovedGeneric(event);
      // The sentence's full stop goes when the time follows it.
      return eventRow(REQUEST_COPY.noticeApprovedTitle, said.replace(/\.$/, ""));
    }
    case "event_update":
      // No start time beside it: it would read as when the update came.
      return {
        title: event,
        detail: dot("Update", updateRowText(f.updateText)),
        line: `${club} sent an update about ${event}`,
      };
    case "club_handover_offer":
      return clubRow("Wants you to be its owner", `${club} wants you to be its owner`);
    case "club_handover_done":
      return clubRow("Has a new owner", `${club} has a new owner`);
    case "club_handover_declined":
      return clubRow("Your officer said no to taking over", `Your officer said no to taking over ${f.orgName?.trim() ? club : "your club"}`);
    default:
      return null;
  }
}

/**
 * The words after the club's name, for rows that print the club as their
 * bold lead (the legacy desktop panel, the static profile's Otto). An event
 * kind's event title follows in bold, then its time (an `event_update` shows
 * no time: it would read as when the update came). `lead`: the words come
 * BEFORE the club's name. Null for other types.
 */
export function clubNoticeVerb(type: string): { verb: string; event: boolean; lead?: true } | null {
  switch (type) {
    case "org_role_given": return { verb: "gave you a new role", event: false };
    case "org_verified": return { verb: "is verified by Vibe", event: false };
    case "org_verify_asked": return { verb: "asked to be verified", event: false };
    case "board_post": return { verb: "posted on the Board", event: false };
    case "event_new": return { verb: "added", event: true };
    case "event_changed": return { verb: "changed the time or place of", event: true };
    case "event_reminder_day":
    case "event_reminder_hour": return { verb: "reminder:", event: true };
    case "event_request": return { verb: "has new requests to go to", event: true };
    case "event_request_approved": return { verb: "approved your request to go to", event: true };
    case "event_update": return { verb: "sent an update about", event: true };
    case "club_handover_offer": return { verb: "wants you to be its owner", event: false };
    case "club_handover_done": return { verb: "has a new owner", event: false };
    case "club_handover_declined": return { verb: "Your officer said no to taking over", event: false, lead: true };
    default: return null;
  }
}

// ── Where a tap lands ───────────────────────────────────────────────────────

const enc = encodeURIComponent;

/**
 * Where one of the kinds added since Dec 9 opens, or null for any other type:
 * - an event kind opens the event on its club's page (`/orgs/<h>?event=<id>`,
 *   clubEventPath's shape), else the club, else the Events tab;
 * - a request to go opens the club's Requests (`/orgs/<h>/tools/requests`),
 *   else the Clubs tab; an approved one opens the event like any event kind;
 * - a verify request opens Admin > Clubs (only founders get one);
 * - a repost opens the post;
 * - a Board post opens the club on its Board tab (`?tab=board`);
 * - an offer to take over a club, and the answer "no", open Club settings,
 *   where the offer is (or says it's gone);
 * - every other club kind opens the club, or the Clubs tab without one.
 */
export function noticeKindHref(f: NoticeFacts): string | null {
  const handle = f.orgHandle?.trim() || null;
  const club = handle ? `/orgs/${enc(handle)}` : null;
  if (f.type === "event_request") return club ? `${club}/tools/requests` : "/campus?tab=orgs";
  if (isEventNoticeType(f.type)) {
    if (club && f.eventId) return `${club}?event=${enc(f.eventId)}`;
    if (club) return club;
    return f.eventId ? `/campus?tab=events&event=${enc(f.eventId)}` : "/campus?tab=events";
  }
  switch (f.type) {
    case "org_verify_asked":
      return "/admin?tab=clubs";
    case "repost":
      return f.postId ? `/posts/${enc(f.postId)}` : null;
    case "board_post":
      // The club page opens on Posts unless asked (R24): land on the Board.
      return club ? `${club}?tab=board` : "/campus?tab=orgs";
    case "club_handover_offer":
    case "club_handover_declined":
      return club ? `${club}/tools/settings` : "/campus?tab=orgs";
    case "org_role_given":
    case "org_verified":
    case "club_handover_done":
      return club ?? "/campus?tab=orgs";
    default:
      return null;
  }
}

// ── Planning the rows insertNotice writes (pure, so node:test covers it) ────

/** One notice to write. insert-notice.ts documents each field. */
export type NoticeInput = {
  userId: string;
  type: NoticeType;
  actorId?: string | null;
  orgId?: string | null;
  eventId?: string | null;
  postId?: string | null;
  commentId?: string | null;
  messageId?: string | null;
  eventTitle?: string | null;
  eventStartsAt?: string | null;
};

/** The event facts insertNotice reads when a row leaves them out. */
export type NoticeEventFacts = {
  id: string;
  title: string | null;
  starts_at: string | null;
  org_id: string | null;
  creator_id: string | null;
};

/** A notifications row, column for column. */
export type NoticeDbRow = {
  user_id: string;
  actor_id: string;
  type: NoticeType;
  org_id: string | null;
  event_id: string | null;
  post_id: string | null;
  comment_id: string | null;
  message_id: string | null;
  event_title: string | null;
  event_starts_at: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuidOrNull = (v: unknown): string | null => (typeof v === "string" && UUID_RE.test(v) ? v : null);

/** events_title_length's cap, which notifications_event_title_length repeats. */
const EVENT_TITLE_MAX = 120;

/**
 * Turn inputs into rows, or say why one can't be written. Rules:
 * - ids must be UUIDs; `connection` and unknown types are refused, and so is
 *   `event_update`, which only the database writes (UPDATE_NOTICE_TYPES);
 * - an event kind needs an event that still exists (`events` holds the ones
 *   read); its title, start, club and (when no actor is given) its creator
 *   fill in whatever the input left out;
 * - a club kind needs its club, a repost its post;
 * - nobody is told about their own action, except a reminder, whose "actor"
 *   is only the event's creator standing in for the NOT NULL column.
 */
export function planNoticeRows(
  inputs: readonly NoticeInput[],
  events: ReadonlyMap<string, NoticeEventFacts>,
): { rows: NoticeDbRow[]; skipped: Array<{ index: number; reason: string }> } {
  const rows: NoticeDbRow[] = [];
  const skipped: Array<{ index: number; reason: string }> = [];
  inputs.forEach((n, index) => {
    const skip = (reason: string) => skipped.push({ index, reason });
    if (!isNoticeType(n.type) || n.type === "connection") return skip("bad_type");
    if (has(UPDATE_NOTICE_TYPES, n.type)) return skip("database_only");
    const userId = uuidOrNull(n.userId);
    if (!userId) return skip("bad_user");
    const eventId = uuidOrNull(n.eventId);
    const ev = eventId ? events.get(eventId) : undefined;
    if (isEventNoticeType(n.type)) {
      if (!eventId) return skip("no_event");
      if (!ev) return skip("event_gone");
    }
    const actorId = uuidOrNull(n.actorId) ?? uuidOrNull(ev?.creator_id);
    if (!actorId) return skip("no_actor");
    if (actorId === userId && !isReminderType(n.type)) return skip("self");
    const orgId = uuidOrNull(n.orgId) ?? uuidOrNull(ev?.org_id);
    if (has(ORG_NOTICE_TYPES, n.type) && !orgId) return skip("no_club");
    const postId = uuidOrNull(n.postId);
    if (n.type === "repost" && !postId) return skip("no_post");
    const rawTitle = (n.eventTitle ?? ev?.title ?? "").replace(/\s+/g, " ").trim();
    const title = rawTitle ? Array.from(rawTitle).slice(0, EVENT_TITLE_MAX).join("") : null;
    const startsAt = n.eventStartsAt ?? ev?.starts_at ?? null;
    const eventRow = isEventNoticeType(n.type) || n.type === "event_cancelled";
    rows.push({
      user_id: userId,
      actor_id: actorId,
      type: n.type,
      org_id: orgId,
      event_id: isEventNoticeType(n.type) ? eventId : null,
      post_id: postId,
      comment_id: uuidOrNull(n.commentId),
      message_id: uuidOrNull(n.messageId),
      event_title: eventRow ? title : null,
      event_starts_at: eventRow ? startsAt : null,
    });
  });
  return { rows, skipped };
}

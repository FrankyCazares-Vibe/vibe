/**
 * The opened event's words and its small rules (round 5, "New event, one
 * card", Dec 7, 2026; board R5_4_Seen in
 * vibe-marketing/design-boards/2026-12-06-posting).
 *
 * The Events card and the opened event share these, so "Going" on the list
 * and "Going" in the sheet can never drift apart.
 *
 * By request events (Dec 11, 2026, design 2.2 and 4.2): the asker's one key
 * and the line under it, the officers' "N asking to go" and "Requests" item,
 * and the Delete confirm for an event that has ended (it is hidden, call 14).
 * Every new word is REQUEST_COPY's (src/lib/events/request-copy.ts).
 *
 * PURE: no React, no DOM, so node:test can load it.
 */
import type { EventRequestStatus, ViewerAsk } from "@/lib/events/admission";
import { REQUEST_COPY } from "@/lib/events/request-copy";

import { UPDATE_COPY } from "../updates/update-copy";

/** A club's count shows from 5 people up (the app-wide "counts public from 5" rule, Tonight's TONIGHT_COUNT_FLOOR). */
export const COUNT_FLOOR = 5;

export const OPENED_COPY = {
  /** The sheet's title, like "New event." */
  title: "Event.",
  /** The "···" button's name. */
  more: "More options for this event",
  going: "Going",
  goingOn: "Going ✓",
  interested: "Interested",
  interestedOn: "Interested ✓",
  /**
   * Under the counts, for the club's members. Both answers put a member in
   * the event chat (going and maybe, chat_v2_rooms.sql), so the line names
   * both: the board's "Going puts you…" would leave Interested unsaid.
   */
  chatLine: "Going or Interested puts you in the event chat.",
  calendar: "Add to calendar",
  share: "Share",
  club: "The club",
  report: "Report event",
  edit: "Edit event",
  postAgain: "Post again",
  update: UPDATE_COPY.action,
  whoGoing: "Who's going",
  cancel: "Cancel event",
  remove: "Delete event",
} as const;

/** A count as a whole number, never below 0; junk reads as 0. */
function whole(n: unknown): number {
  return typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/**
 * The card footer's count: "14 going". Officers see the exact number (even
 * "0 going": it's their event); everyone else only from 5 up, else nothing.
 */
export function goingWords(going: number, exact: boolean, floor = COUNT_FLOOR): string | null {
  const n = whole(going);
  if (!exact && n < floor) return null;
  return `${n.toLocaleString("en-US")} going`;
}

/** A pill's words: "Going", or "Going ✓" once it's the student's answer. */
export function pillWords(kind: "going" | "maybe", on: boolean): string {
  if (kind === "going") return on ? OPENED_COPY.goingOn : OPENED_COPY.going;
  return on ? OPENED_COPY.interestedOn : OPENED_COPY.interested;
}

/**
 * A pill's spoken name away from home (visiting a campus, C5): the reason
 * it's off, or what a tap on the student's own answer does. Null at home
 * (the words alone are the name).
 */
export function pillSpoken(words: string, blockedTitle?: string, removeHint?: string): string | null {
  if (blockedTitle) return `${words}. ${blockedTitle}`;
  if (removeHint) return `${words}. ${removeHint}`;
  return null;
}

export type OpenedMenuKind = "report" | "edit" | "post_again" | "update" | "requests" | "who" | "remove";

/**
 * What "···" holds, in order: Edit and Who's going and Cancel (or Delete,
 * once it has ended) for the club's officers, Report for anyone who didn't
 * make it. Mirrors today's card: Edit and Cancel only on a club event (the
 * routes answer 404 for a legacy event with no club), Edit only before the
 * end, Report never on your own event (the route refuses its creator).
 * Requests (Dec 11, 2026): officers of a By request club event, before it
 * ends (no asks or answers after; design 2.4).
 * Send an update (Dec 14, 2026): after Edit, by Edit's rule.
 * Post again (Dec 16, 2026, launch call 9): right after Edit, for the club's
 * officers on upcoming, live and ended events alike (hidden ones too, as
 * long as the officer still sees them): it opens a NEW event filled from
 * this one, so the event's own state doesn't matter. Only on a club event
 * (POST /api/events needs a club).
 */
export function menuKinds(ev: {
  viewer_can_manage: boolean;
  is_creator: boolean;
  org_id: string | null;
  ended: boolean;
  admission?: unknown;
}): OpenedMenuKind[] {
  const out: OpenedMenuKind[] = [];
  if (ev.viewer_can_manage && ev.org_id && !ev.ended) out.push("edit");
  if (ev.viewer_can_manage && ev.org_id) out.push("post_again");
  if (ev.viewer_can_manage && ev.org_id && !ev.ended) out.push("update");
  if (ev.viewer_can_manage && ev.org_id && !ev.ended && ev.admission === "request") out.push("requests");
  if (ev.viewer_can_manage) out.push("who");
  if (ev.viewer_can_manage && ev.org_id) out.push("remove");
  if (!ev.is_creator) out.push("report");
  return out;
}

/**
 * The "···" of an event opened from the club's past events (PastEventSheet,
 * Dec 16, 2026): Post again only, for the club's officers; nothing (no
 * "···") for anyone else.
 */
export function pastMenuKinds(ev: { viewer_can_manage: boolean; org_id: string | null }): OpenedMenuKind[] {
  return ev.viewer_can_manage && ev.org_id ? ["post_again"] : [];
}

/** A menu item's words; `pending` is the officers' waiting count ("Requests (3)"). */
export function menuWords(kind: OpenedMenuKind, ended: boolean, pending = 0): string {
  if (kind === "edit") return OPENED_COPY.edit;
  if (kind === "post_again") return OPENED_COPY.postAgain;
  if (kind === "update") return OPENED_COPY.update;
  if (kind === "requests") return whole(pending) > 0 ? REQUEST_COPY.menuItemCount(whole(pending)) : REQUEST_COPY.menuItem;
  if (kind === "who") return OPENED_COPY.whoGoing;
  if (kind === "remove") return ended ? OPENED_COPY.remove : OPENED_COPY.cancel;
  return OPENED_COPY.report;
}

// ── By request (Dec 11, 2026) ───────────────────────────────────────────────

/** The asker's one key (design 2.2): "Ask to go", "Requested", "Not this time". */
export function askKeyWords(ask: Exclude<ViewerAsk, null>): string {
  if (ask === "requested") return REQUEST_COPY.requested;
  if (ask === "declined") return REQUEST_COPY.declined;
  return REQUEST_COPY.ask;
}

/**
 * The line under the keys in the opened event: what asking does, that Vibe
 * tells them, "You're in." once approved (the usual keys are back), or that
 * the club didn't approve it. Null on an open event or for a member.
 */
export function askNote(p: { ask: ViewerAsk | undefined; request: EventRequestStatus | null | undefined }): string | null {
  if (p.ask === "ask") return REQUEST_COPY.askLine;
  if (p.ask === "requested") return REQUEST_COPY.requestedLine;
  if (p.ask === "declined") return REQUEST_COPY.declinedLine;
  return p.request === "approved" ? REQUEST_COPY.youreIn : null;
}

/** The officers' line under the counts on a By request event: "3 asking to go" (the dot only from 1). */
export function askingWords(p: { canManage: boolean; admission: unknown; pending: unknown }): string | null {
  if (!p.canManage || p.admission !== "request") return null;
  return REQUEST_COPY.askingLine(whole(p.pending));
}

/**
 * The Cancel / Delete confirm. Ended: the event is hidden, not erased (call
 * 14), and the words say what stays. Upcoming: today's cancel line, plus
 * that who checked in stays when the event is under way with check-ins.
 */
export function removeConfirmWords(p: { title: string; ended: boolean; rsvpCount: number | null; checkedIn: unknown }): {
  message: string;
  confirm: string;
  busy: string;
} {
  if (p.ended) {
    return { message: `${REQUEST_COPY.deleteEndedTitle} ${REQUEST_COPY.deleteEndedBody}`, confirm: OPENED_COPY.remove, busy: "Deleting…" };
  }
  const lead = `Cancel ${p.title}? It's removed for everyone`;
  const n = p.rsvpCount;
  const line =
    n === null
      ? `${lead}, and everyone who RSVP'd gets a notice.`
      : n === 0
        ? `${lead}.`
        : n === 1
          ? `${lead}, and the 1 person who RSVP'd gets a notice.`
          : `${lead}, and the ${n} people who RSVP'd get a notice.`;
  const kept = whole(p.checkedIn) > 0 ? ` ${REQUEST_COPY.cancelWithCheckinsLine}` : "";
  return { message: `${line}${kept}`, confirm: OPENED_COPY.cancel, busy: "Cancelling…" };
}

/**
 * The toast after DELETE /api/events/[id] answered ok. The server's answer
 * decides "cancelled" over the card's clock: any notice sent (or tried) means
 * it hadn't ended; `hidden` on an ended event is the call-14 delete.
 */
export function removedToastWords(
  ended: boolean,
  data: { notified?: unknown; notify_failed?: unknown; hidden?: unknown },
): { message: string; tone: "info" | "error" } {
  if (data.notify_failed === true) return { message: "Event cancelled, but the notices didn't send", tone: "error" };
  const n = whole(data.notified);
  if (n > 0) return { message: `Event cancelled · ${n} notified`, tone: "info" };
  if (ended) return { message: data.hidden === true ? REQUEST_COPY.deleteEndedToast : "Event deleted", tone: "info" };
  return { message: "Event cancelled", tone: "info" };
}

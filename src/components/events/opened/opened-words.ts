/**
 * The opened event's words and its small rules (round 5, "New event, one
 * card", Dec 7, 2026; board R5_4_Seen in
 * vibe-marketing/design-boards/2026-12-06-posting).
 *
 * The Events card and the opened event share these, so "Going" on the list
 * and "Going" in the sheet can never drift apart.
 *
 * PURE: no React, no DOM, so node:test can load it.
 */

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

export type OpenedMenuKind = "report" | "edit" | "who" | "remove";

/**
 * What "···" holds, in order: Edit and Who's going and Cancel (or Delete,
 * once it has ended) for the club's officers, Report for anyone who didn't
 * make it. Mirrors today's card: Edit and Cancel only on a club event (the
 * routes answer 404 for a legacy event with no club), Edit only before the
 * end, Report never on your own event (the route refuses its creator).
 */
export function menuKinds(ev: {
  viewer_can_manage: boolean;
  is_creator: boolean;
  org_id: string | null;
  ended: boolean;
}): OpenedMenuKind[] {
  const out: OpenedMenuKind[] = [];
  if (ev.viewer_can_manage && ev.org_id && !ev.ended) out.push("edit");
  if (ev.viewer_can_manage) out.push("who");
  if (ev.viewer_can_manage && ev.org_id) out.push("remove");
  if (!ev.is_creator) out.push("report");
  return out;
}

/** A menu item's words. */
export function menuWords(kind: OpenedMenuKind, ended: boolean): string {
  if (kind === "edit") return OPENED_COPY.edit;
  if (kind === "who") return OPENED_COPY.whoGoing;
  if (kind === "remove") return ended ? OPENED_COPY.remove : OPENED_COPY.cancel;
  return OPENED_COPY.report;
}

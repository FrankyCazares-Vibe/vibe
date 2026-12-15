/**
 * Handing a club to another officer (Dec 14, 2026; decided Oct 20): the owner
 * asks one officer, who says yes or no thanks. A yes swaps the two in one
 * transaction (SQL `org_handover_accept`): the officer is the owner, the old
 * owner an officer. Contract:
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part B.
 *
 * This file is what the screens and the routes share: the answer's shape,
 * the refusal codes and their words. Client-safe on purpose: no
 * `next/server`, no Supabase. The reads and writes are in
 * handover-server.ts.
 */

import { OFFICER_EMAIL_CODE, OFFICER_EMAIL_STATUS } from "@/lib/orgs/officer-school-email";

/** The end of every "you own this club" refusal: deleting an account, leaving. */
export const HAND_CLUB_LINE = "Hand it to one of its officers first, in Club settings.";

export type HandoverPerson = { id: string; name: string | null; handle: string | null };

/** The offer, as one of its two people sees it. Nobody else gets one. */
export type HandoverView = {
  id: string;
  /** Which of the two the reader is: the owner who asked, or the officer asked. */
  side: "owner" | "officer";
  /** The other person: the officer asked (side "owner"), or the owner ("officer"). */
  person: HandoverPerson;
  /** When it can no longer be used, 7 days after the ask (ISO). */
  expires_at: string;
};

/** GET and POST /api/orgs/[slug]/handover, 200. */
export type HandoverResponse = {
  ok: true;
  /** False before the migration is in place: the screen keeps the help line. */
  available: boolean;
  handover: HandoverView | null;
};

export type HandoverCode =
  | "handover_pending"
  | "handover_gone"
  | "handover_expired"
  | "club_hidden"
  | "restricted"
  | "school_email_required"
  | "not_officer"
  | "owner_only"
  | "not_found"
  | "unavailable"
  | "try_again"
  | "failed";

export type HandoverRefusal = { ok: false; code: HandoverCode; error: string };

/** The status and the words of every refusal. The words are safe to show as written. */
export const HANDOVER_REFUSALS: Record<HandoverCode, { status: number; words: string }> = {
  handover_pending: { status: 409, words: "You've already asked someone. Call that off first." },
  handover_gone: { status: 409, words: "This was called off or already answered." },
  handover_expired: { status: 409, words: "This ran out. Ask the owner to send it again." },
  club_hidden: { status: 403, words: "This club is hidden, so it can't change hands right now." },
  restricted: { status: 403, words: "This can't be done right now. Email help@connectvibe.app." },
  // For the person the owner picked. The officer themselves gets
  // officer-school-email.ts `selfRefusalBody` (same code), with the button.
  [OFFICER_EMAIL_CODE]: { status: OFFICER_EMAIL_STATUS, words: "They need to confirm their school email before they can be the owner." },
  not_officer: { status: 409, words: "Only an officer can take over. Make someone an officer first." },
  owner_only: { status: 403, words: "Only the owner can hand the club on." },
  not_found: { status: 404, words: "Not found" },
  // Before the migration is in place: the by-hand way still works.
  unavailable: { status: 503, words: "This can't be done right now. Email help@connectvibe.app." },
  try_again: { status: 503, words: "Try again." },
  failed: { status: 500, words: "That didn't work. Try again." },
};

/** What `org_handover_accept` answers, and the refusal each word becomes (null = it worked). */
const ACCEPT_WORDS: Record<string, HandoverCode | null> = {
  accepted: null,
  already: null,
  not_found: "not_found",
  hidden: "club_hidden",
  gone: "handover_gone",
  expired: "handover_expired",
  restricted: "restricted",
  needs_school_email: OFFICER_EMAIL_CODE,
};

/** Null when the club changed hands (now, or on an earlier tap). A word we don't know is a failure, never a yes. */
export function acceptRefusal(word: unknown): HandoverCode | null {
  return typeof word === "string" && Object.hasOwn(ACCEPT_WORDS, word) ? ACCEPT_WORDS[word] : "failed";
}

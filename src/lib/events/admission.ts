/**
 * How people come to an event, and what an asker sees (Dec 11, 2026; "By
 * request" events and invited clubs, design sections 1.1 and 2.2).
 *
 * Two settings, read separately:
 *  - who can see it = `events.visibility`: "everyone" | "members" |
 *    "invited" (the host club's members and the members of the clubs it
 *    invites);
 *  - how people come = `events.admission`: "open" (Going / Interested) |
 *    "request" (people outside the club tap Ask to go, an officer approves).
 *
 * The database decides who may take part (`event_part_state`, the one rule
 * behind the RSVP policies, check-in, reminders and asking); these helpers
 * only read stored values safely for payloads and screens.
 *
 * FAIL CLOSED. `eventIsClosed` answers true for everything but an exact
 * "everyone": a third visibility value must never be read as public. Every
 * place that used to test `visibility === "members"` to mean "not public"
 * asks this instead (the source scan in fail-open-scan.test.ts holds it).
 *
 * Pure: no imports, so `node --test` loads it (admission.test.ts).
 */

export const EVENT_ADMISSIONS = ["open", "request"] as const;
export type EventAdmission = (typeof EVENT_ADMISSIONS)[number];

/** A stored or sent `admission`, read for a payload: only an exact "request" is By request. */
export function eventAdmissionOf(v: unknown): EventAdmission {
  return v === "request" ? "request" : "open";
}

export type EventRequestStatus = "pending" | "approved" | "declined";

/** An `event_requests.status`, or null for anything else (no row, junk). */
export function eventRequestStatusOf(v: unknown): EventRequestStatus | null {
  return v === "pending" || v === "approved" || v === "declined" ? v : null;
}

/**
 * The asker's key (table 2.2): "ask" (never asked), "requested" (waiting),
 * "declined" (Not this time), or null (the normal Going / Interested keys:
 * an open event, a host member of any role, or an approved request).
 * Host members never ask. Someone kept out (call 13) reads as above: the
 * card can't know, and the server's refusal says it in neutral words.
 */
export type ViewerAsk = "ask" | "requested" | "declined" | null;

export function viewerAskFor(i: {
  admission: unknown;
  isHostMember: boolean;
  request: EventRequestStatus | null;
}): ViewerAsk {
  if (eventAdmissionOf(i.admission) !== "request") return null;
  if (i.isHostMember) return null;
  switch (eventRequestStatusOf(i.request)) {
    case "approved":
      return null;
    case "pending":
      return "requested";
    case "declined":
      return "declined";
    default:
      return "ask";
  }
}

/** True unless exactly "everyone": members-only, invited, junk and null are all closed. */
export function eventIsClosed(visibility: unknown): boolean {
  return visibility !== "everyone";
}

/** `event_part_state`'s four answers (design 1.4). */
export type PartState = "ok" | "outside" | "kept_out" | "ask";

/** One of the four answers, or null for anything else (a failed or junk read). */
export function partStateOf(v: unknown): PartState | null {
  return v === "ok" || v === "outside" || v === "kept_out" || v === "ask" ? v : null;
}

/** At most this many invited clubs per event (the composer and the routes). */
export const INVITED_CLUBS_MAX = 10;

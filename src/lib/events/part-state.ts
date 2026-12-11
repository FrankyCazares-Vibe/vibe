import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { partStateOf, type PartState } from "./admission";
import { REQUEST_COPY } from "./request-copy";

/**
 * Who may take part in one event, as the database decides it (Dec 11, 2026;
 * design 1.4): `event_part_state(p_event_id, p_user)` answers "ok",
 * "outside" (can't see it: Members only or invited clubs, a hidden event, no
 * such event), "kept_out" (call 13: taken out of the club, or blocked by one
 * of its owner or officers) or "ask" (By request, not a host member, not
 * approved). The SAME rule sits behind the RSVP policies, check-in,
 * reminders and asking; the routes call it first only to answer with clean
 * codes instead of a refused write.
 *
 * SERVICE ROLE ONLY: for a signed-in client the function answers "outside"
 * about anyone but the caller, which is right for the browser but useless
 * for a route asking about a person.
 */

/** The person's state for this event; null when the read failed (the route answers 500). */
export async function loadPartState(
  service: SupabaseClient,
  eventId: string,
  userId: string,
): Promise<PartState | null> {
  const { data, error } = await service.rpc("event_part_state", { p_event_id: eventId, p_user: userId });
  if (error) {
    // The code only: the message can carry ids.
    console.error("[events part state]", { code: error.code });
    return null;
  }
  const state = partStateOf(data);
  if (!state) console.error("[events part state] unexpected answer");
  return state;
}

/**
 * The refusal a route sends for a state, or null for "ok". Never names a
 * block or a removal: "kept_out" reads like `join_unavailable` does.
 *   outside  -> 404 not_found "Event not found" (as an id that matches nothing)
 *   kept_out -> 403 event_unavailable
 *   ask      -> 409 ask_first
 */
export function partStateRefusal(s: PartState): { status: number; code: string; message: string } | null {
  switch (s) {
    case "outside":
      return { status: 404, code: "not_found", message: "Event not found" };
    case "kept_out":
      return { status: 403, code: "event_unavailable", message: REQUEST_COPY.unavailable };
    case "ask":
      return { status: 409, code: "ask_first", message: REQUEST_COPY.askFirst };
    default:
      return null;
  }
}

/**
 * The quick start's words for a code or a club link that can't let someone
 * in (POST /api/auth/start; the database answers with the sign-up gate's
 * reasons, public.start_claim in 20261202100000_start_codes_and_links.sql).
 * Most are the gate's own words (gateRefusalCopy). Two change, because the
 * quick start never holds a place for an email: "in use" means someone else
 * is signing up with it right now.
 *
 * Pure, with only type imports and one pure import, so the node test
 * runner loads it.
 */

import type { GateRefusal } from "../waitlist/types";
import { gateRefusalCopy } from "../waitlist/view";

/** What POST /api/auth/start may answer as `code` when a code or link says no. */
export const START_REFUSALS = [
  "access_code_required",
  "access_code_invalid",
  "access_code_expired",
  "access_code_used",
  "access_code_in_use",
  "access_code_full",
  "club_link_invalid",
  "club_link_used",
  "club_link_expired",
  "club_link_off",
  "club_link_full",
  "club_link_in_use",
] as const satisfies readonly GateRefusal[];
export type StartRefusal = (typeof START_REFUSALS)[number];

export function isStartRefusal(value: unknown): value is StartRefusal {
  return typeof value === "string" && (START_REFUSALS as readonly string[]).includes(value);
}

/** True for a refusal about the access code, so the page goes back to the code box. */
export function isCodeRefusal(reason: StartRefusal): boolean {
  return reason.startsWith("access_code_");
}

const OWN_WORDS: Partial<Record<StartRefusal, string>> = {
  access_code_required: "Vibe is opening in waves. Add the access code from your invite to join.",
  access_code_in_use:
    "Someone is signing up with that code right now. Try again in 15 minutes, or reply to your invite email.",
  club_link_in_use: "Someone is signing up with that setup link right now. If that wasn't you, ask Vibe for a new link.",
};

/** The sentence to show for a refusal: plain, and it says what to do next. */
export function startRefusalCopy(reason: StartRefusal): string {
  return OWN_WORDS[reason] ?? gateRefusalCopy(reason);
}

/** The code screen's words (sign-up closed, no code in the link yet). */
export const CODE_STEP_COPY = {
  headline: "You need an access code",
  sub: "Vibe is opening in waves. Type the code from your invite, or one someone gave you.",
  label: "Access code",
  hint: "from your invite",
  placeholder: "VIBE-XXXX-XXXX",
  // The old sign-up form's words, kept the same.
  shape: "Codes look like VIBE-7KQ2-M9XD. Check it against your invite email.",
  lost: "Can't find it? Search your email for \u201cYour Vibe access code\u201d, or write to",
  lostAddress: "help@connectvibe.app",
  lostHref: "mailto:help@connectvibe.app?subject=My%20Vibe%20access%20code",
  added: "Access code added.",
  change: "Change",
  noCode: "No code yet?",
  waitlist: "Join the waitlist",
} as const;

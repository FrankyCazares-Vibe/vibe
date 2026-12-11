/**
 * The New event sheet's "who will hear" line (Dec 9, 2026, notices wave,
 * plan 4D): one quiet sentence under the "Posting as" line, so an officer
 * knows who gets a notice before tapping Post or Save.
 *
 * It says what the server really does:
 *  - Posting an Everyone event sends a notice to the club's members and
 *    followers; a Members only event to its members (src/lib/notify/club-notice.ts).
 *  - Saving a new day, time or place sends a notice to the people going or
 *    interested (src/lib/events/notify-change.ts). A title or details edit
 *    sends nothing, so the line names only those three.
 *
 *  - "Clubs you invite" (Dec 11, 2026): its members and the invited clubs'
 *    members, never followers (club-notice.ts `members_and_invited`).
 *
 * PURE: no React, no DOM, so node:test loads it.
 */
import { REQUEST_COPY } from "@/lib/events/request-copy";

export type WhoHearsInput = {
  editing: boolean;
  visibility: "everyone" | "members" | "invited";
};

export const WHO_HEARS_COPY = {
  everyone: "Its members and followers get a notice.",
  members: "Only its members get a notice.",
  invited: REQUEST_COPY.whoHearsInvited,
  edit: "If the day, time or place changes, people going or interested get a notice.",
} as const;

export function whoHearsLine(p: WhoHearsInput): string {
  if (p.editing) return WHO_HEARS_COPY.edit;
  if (p.visibility === "members") return WHO_HEARS_COPY.members; // fail-open-scan: ok composer state: words for the picked choice
  return p.visibility === "invited" ? WHO_HEARS_COPY.invited : WHO_HEARS_COPY.everyone;
}

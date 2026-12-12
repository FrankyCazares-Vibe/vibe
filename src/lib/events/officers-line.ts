/**
 * The one quiet line at RSVP and check-in (D9, Dec 12, 2026): before someone
 * who isn't in the host club answers an event of a CHECKED club, it says who
 * sees the answer. "Officers" are the host club's owner and admins (the
 * people `can_manage_event` lets read the Going / Interested and check-in
 * lists); Privacy Policy 5f already says what those lists show.
 *
 * Shown only when all hold: there is a club, its name isn't blank, it isn't
 * known to be unchecked (`verified !== false`), and the viewer is known NOT
 * to be in it (`inClub === false`). An unchecked club keeps its own confirm
 * box and line (unchecked-club.ts), word for word; members already get the
 * chat line; unknown membership says nothing.
 *
 * The club named is the HOST club: its officers are the ones who see the
 * answer, also for a member of an invited club.
 *
 * "Officers of <Club>", not "<Club>'s officers": no possessive trouble with
 * names that end in s or a period. Pure, no imports.
 */

export type OfficersLineAction = "rsvp" | "going" | "checkin";
export type OfficersLineClub = { name: string | null | undefined; verified?: boolean | null } | null | undefined;

const WHAT_THEY_SEE: Record<OfficersLineAction, string> = {
  rsvp: "can see who's going or interested.",
  going: "can see who's going.",
  checkin: "can see who checks in.",
};

/** null unless: a club, a non-blank name, verified !== false, inClub === false. */
export function officersSeeLine(
  action: OfficersLineAction,
  club: OfficersLineClub,
  inClub: boolean | null,
): string | null {
  if (inClub !== false) return null;
  if (!club || club.verified === false) return null;
  const name = typeof club.name === "string" ? club.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return null;
  const tail = WHAT_THEY_SEE[action];
  if (!tail) return null;
  return `Officers of ${name} ${tail}`;
}

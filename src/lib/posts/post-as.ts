/**
 * The phone Campus feed's + (Dec 7, 2026, "Door C, both doors": the posting
 * board's C_Door_Both and ROUND4.md). What the + opens, decided from the
 * clubs-you-run cache alone (club-switch.ts):
 *
 * - Someone who runs at least one club (owner or officer): the "Post as."
 *   sheet, with "You" first and then one row per club they run.
 * - Everyone else: New post, straight away, as before.
 * - The list not known yet (still loading, or the read failed): New post too.
 *   Posting as yourself is always right; a wrong or half list never shows.
 *
 * Pure: no React, no window, so post-as.test.ts runs it under plain Node.
 */
import type { ClubYouRun } from "@/lib/orgs/club-switch";

/** One club row of "Post as.", in the shape the club's own tray (PlusSheet) takes. */
export type PostAsClubRow = {
  orgId: string;
  orgHandle: string;
  orgName: string;
  /** Through orgAssetProxyUrl; null draws the initial. */
  logoUrl: string | null;
  /** A checked club: only one may hold events. */
  verified: boolean;
  viewerRole: "owner" | "admin";
  /** The club's Board; null leaves "Board post or poll" out. */
  boardId: string | null;
};

export type PostAsChoice = { kind: "composer" } | { kind: "post-as"; clubs: PostAsClubRow[] };

/** What the clubs-you-run hook holds (its `status` and `clubs`). */
export type ClubsYouRunKnown = {
  status: "idle" | "loading" | "ok" | "error";
  clubs: readonly ClubYouRun[];
};

const COMPOSER: PostAsChoice = Object.freeze({ kind: "composer" }) as PostAsChoice;

/** The words, in one place (no "Create", "Publish" or "on behalf of"). */
export const POST_AS_COPY = Object.freeze({
  title: "Post as.",
  you: "You",
  youSub: "On your profile and the campus feed",
  clubsLabel: "Clubs you run",
  clubSub: "People see the club, not you",
  /** The +'s name when it opens "Post as.". */
  fabPostAs: "Post",
  /** The +'s name when it opens the composer (unchanged from before). */
  fabComposer: "New post",
});

/** What the + opens. Only a known list with at least one club runs gets "Post as.". */
export function postAsChoice(known: ClubsYouRunKnown | null | undefined): PostAsChoice {
  if (!known || known.status !== "ok") return COMPOSER;
  const seen = new Set<string>();
  const clubs: PostAsClubRow[] = [];
  for (const c of known.clubs) {
    if (!c || (c.role !== "owner" && c.role !== "admin")) continue;
    if (!c.org_id || !c.handle || !c.name || seen.has(c.org_id)) continue;
    seen.add(c.org_id);
    clubs.push({
      orgId: c.org_id,
      orgHandle: c.handle,
      orgName: c.name,
      logoUrl: c.logo_url ?? null,
      verified: c.verified === true,
      viewerRole: c.role,
      boardId: typeof c.board_id === "string" && c.board_id ? c.board_id : null,
    });
  }
  return clubs.length > 0 ? { kind: "post-as", clubs } : COMPOSER;
}

/** The +'s accessible name for a choice. */
export function postAsFabLabel(choice: PostAsChoice): string {
  return choice.kind === "post-as" ? POST_AS_COPY.fabPostAs : POST_AS_COPY.fabComposer;
}

/** A club's initial for the logo square when it has no logo ("?" for no letters). */
export function clubInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toLocaleUpperCase("en") : "?";
}

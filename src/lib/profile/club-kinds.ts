/**
 * Club kinds: the one fixed list a student picks from on "What are you
 * into?" (onboarding, the Finish your profile card, Settings) and a club picks
 * 1 or 2 from (Start a club, the club's Edit page). Franky, Dec 9, 2026.
 *
 * WHERE THEY LIVE
 * - A student's picks: `users.interest_kinds` (text[], migration
 *   20261210100000). OWNER ONLY, exactly like `looking_for`: no browser role
 *   can read or write the column; the server reads and writes it with the
 *   service role for the signed-in owner, and never sends it to anyone else.
 *   For you may USE it to order the owner's own lists ("Fits Sports &
 *   fitness", built only from the viewer's own pick).
 * - A club's kinds: the existing `orgs.tags` (public on the club). Validated
 *   in the API (`parseClubKindsBody`), not by a database CHECK: old rows may
 *   hold other tags, which are kept as they are and never shown as kinds.
 *
 * THE LIST. Franky's draft of Dec 9. Checked against IU Indianapolis's own
 * student-organization pages (studentaffairs.indianapolis.iu.edu, "Student
 * Organizations & The CUBE", read Dec 10, 2026): they name "Fraternities &
 * Sororities", student government and the programming board, and send
 * students to The Spot (thespot.indianapolis.iu.edu) for the 400+ groups.
 * The Spot's own category filter could not be read from here (the page
 * renders in the browser), so the draft names stand; "Greek life" is kept
 * over "Fraternities & Sororities" because it is what students say and fits
 * a chip at 375px. Re-check against The Spot's categories when someone can
 * open it signed in.
 *
 * IDS ARE STABLE. They are stored; a label can change, an id never does. A
 * removed kind must stay readable (drop it from `CLUB_KIND_PICKABLE` instead).
 *
 * Pure: zero imports, safe on the server, the phone bundle and in node:test.
 */

export const CLUB_KIND_IDS = [
  "greek-life",
  "cultural-identity",
  "academic-major",
  "professional-career",
  "service-volunteering",
  "faith",
  "sports-fitness",
  "arts-music",
  "gaming-tech",
  "advocacy-politics",
  "health-wellness",
  "just-for-fun",
] as const;

export type ClubKind = (typeof CLUB_KIND_IDS)[number];

/** On-screen names, in list order. Plain, short, no banned words. */
export const CLUB_KIND_LABELS: Readonly<Record<ClubKind, string>> = Object.freeze({
  "greek-life": "Greek life",
  "cultural-identity": "Cultural & identity",
  "academic-major": "Academic & major",
  "professional-career": "Professional & career",
  "service-volunteering": "Service & volunteering",
  faith: "Faith",
  "sports-fitness": "Sports & fitness",
  "arts-music": "Arts & music",
  "gaming-tech": "Gaming & tech",
  "advocacy-politics": "Advocacy & politics",
  "health-wellness": "Health & wellness",
  "just-for-fun": "Just for fun",
});

/** Every kind with its label, list order (what a chip group renders). */
export const CLUB_KINDS: ReadonlyArray<Readonly<{ id: ClubKind; label: string }>> = Object.freeze(
  CLUB_KIND_IDS.map((id) => Object.freeze({ id, label: CLUB_KIND_LABELS[id] })),
);

/** A club picks at least one kind and at most two. */
export const CLUB_KINDS_MIN = 1;
export const CLUB_KINDS_MAX = 2;

/** A student picks at least one; there is no maximum. The UI nudges toward 3. */
export const INTEREST_KINDS_MIN = 1;
export const INTEREST_KINDS_NUDGE = 3;

/** Exact match on a string, no trimming. */
export function isClubKind(v: unknown): v is ClubKind {
  return typeof v === "string" && (CLUB_KIND_IDS as readonly string[]).includes(v);
}

/** The label for a kind id, or null for anything else. */
export function clubKindLabel(v: unknown): string | null {
  return isClubKind(v) ? CLUB_KIND_LABELS[v] : null;
}

/**
 * The known kinds in `v` (each string trimmed first), deduplicated, in list
 * order. Unknown entries are dropped, never shown. Not an array → `[]`.
 * Read a club's kinds from `orgs.tags` with this: old non-kind tags vanish.
 */
export function clubKindsOf(v: unknown): ClubKind[] {
  if (!Array.isArray(v)) return [];
  const present = new Set<string>();
  for (const item of v) {
    if (typeof item === "string") present.add(item.trim());
  }
  return CLUB_KIND_IDS.filter((id) => present.has(id));
}

/**
 * A request body's `interest_kinds` (a student's own picks):
 * - `undefined` — absent: leave the column alone;
 * - `null` — clears the answer (`[]`);
 * - not an array, or any entry that isn't a known kind → `"invalid"`. Fixed
 *   ids come from our own chips, so junk means a broken or hand-made client,
 *   and silently dropping it could save less than the person picked;
 * - otherwise the kinds, deduplicated, list order (no maximum).
 */
export function parseInterestKindsBody(v: unknown): ClubKind[] | undefined | "invalid" {
  if (v === undefined) return undefined;
  if (v === null) return [];
  if (!Array.isArray(v)) return "invalid";
  if (!v.every((item) => typeof item === "string" && isClubKind(item.trim()))) return "invalid";
  return clubKindsOf(v);
}

export type ClubKindsParse =
  | { ok: true; kinds: ClubKind[] | undefined }
  | { ok: false; code: "kinds_invalid" | "kinds_required" | "kinds_too_many"; error: string };

/** Copy for a refused club kinds field (Start a club and Edit). */
export const CLUB_KINDS_ERROR_COPY = Object.freeze({
  kinds_invalid: "Pick from the list of kinds.",
  kinds_required: "Pick what kind of club this is.",
  kinds_too_many: "Pick up to 2 kinds.",
});

/**
 * A request body's `kinds` for a club (POST /api/orgs, PATCH
 * /api/orgs/[slug]):
 * - `undefined` → `{ok:true, kinds:undefined}`: an older client that sends no
 *   kinds still works and the club's tags are left alone;
 * - an array of 1 or 2 known kinds (after dedupe) → those, list order;
 * - `[]`/`null` → `kinds_required` (a club that has picked keeps a kind);
 * - more than 2 → `kinds_too_many`; anything else → `kinds_invalid`.
 */
export function parseClubKindsBody(v: unknown): ClubKindsParse {
  if (v === undefined) return { ok: true, kinds: undefined };
  const refuse = (code: "kinds_invalid" | "kinds_required" | "kinds_too_many"): ClubKindsParse => ({
    ok: false,
    code,
    error: CLUB_KINDS_ERROR_COPY[code],
  });
  if (v === null) return refuse("kinds_required");
  if (!Array.isArray(v)) return refuse("kinds_invalid");
  if (!v.every((item) => typeof item === "string" && isClubKind(item.trim()))) {
    return refuse("kinds_invalid");
  }
  const kinds = clubKindsOf(v);
  if (kinds.length < CLUB_KINDS_MIN) return refuse("kinds_required");
  if (kinds.length > CLUB_KINDS_MAX) return refuse("kinds_too_many");
  return { ok: true, kinds };
}

/**
 * The `orgs.tags` value that stores `kinds` for a club whose tags are
 * `existing`: every kind already there is replaced by the new pick; any other
 * (old) tag is kept, in its place, ahead of the kinds. Deduplicated.
 */
export function tagsWithKinds(existing: unknown, kinds: readonly ClubKind[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(existing)) {
    for (const item of existing) {
      if (typeof item !== "string") continue;
      if (isClubKind(item.trim()) || seen.has(item)) continue;
      seen.add(item);
      out.push(item);
    }
  }
  for (const k of clubKindsOf(kinds)) {
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

/**
 * The kinds a club shares with the viewer's own picks, list order. Empty when
 * either side has none. For you orders by this and names only the FIRST
 * match ("Fits Sports & fitness"), which is the viewer's own pick by
 * construction.
 */
export function sharedKinds(clubTags: unknown, viewerKinds: unknown): ClubKind[] {
  const mine = new Set(clubKindsOf(viewerKinds));
  if (mine.size === 0) return [];
  return clubKindsOf(clubTags).filter((k) => mine.has(k));
}

/** The For you reason line for a match: "Fits Sports & fitness". */
export function fitsKindLine(kind: ClubKind): string {
  return `Fits ${CLUB_KIND_LABELS[kind]}`;
}

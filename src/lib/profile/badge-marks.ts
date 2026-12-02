/**
 * The two marks Vibe draws next to a name (Franky, Dec 1, 2026):
 *
 * - A GREEN RING for a person: an outline circle with a check inside, never
 *   a filled disc. It says "School email confirmed" and comes only from
 *   `users.school_verified`, which only the emailed school code sets. Being
 *   able to use Vibe (`open_access`) never draws it, and someone without it
 *   shows nothing at all: no "unverified" word, no empty ring.
 * - ONE GOLD SEAL for a club: a filled, scalloped seal with a check cut out.
 *   It says "Verified by Vibe" and comes only from `orgs.verified === true`.
 *
 * In Light the two colours are almost equally bright (1.11:1 against each
 * other), so the shapes and the words are what tell them apart, never the
 * colour alone.
 *
 * Words, colours and shapes live here so every screen draws the same mark.
 * The static pages (public/html/profile.html, public/html/onboarding.html)
 * carry hand copies that `badge-marks.test.ts` keeps in step.
 *
 * Pure: no React, no Next, no imports, so `node --test` loads it as it is.
 */

// ── Words ───────────────────────────────────────────────────────────────────

/** The person's mark: its accessible name and its visible words. */
export const SCHOOL_CHECK_LABEL = "School email confirmed";

/** What a tap or key press on the ring says, after the label. */
export const SCHOOL_CHECK_DETAIL =
  "Someone using this account entered a code sent to an IU or Purdue email. It doesn't prove their name, age, that they're enrolled, or that this is their only account.";

/** The whole explanation, as one line. */
export const SCHOOL_CHECK_EXPLAINER = `${SCHOOL_CHECK_LABEL}. ${SCHOOL_CHECK_DETAIL}`;

/** The club's mark: its accessible name and its visible words. */
export const CLUB_SEAL_LABEL = "Verified by Vibe";

// ── Colours ─────────────────────────────────────────────────────────────────

/**
 * The mark colours, Light and Night. The CSS tokens `--school-check` and
 * `--club-seal` (src/app/globals.css and both static pages) carry the same
 * values. Contrast, calculated: the green is 5.39:1 on white and 10.04:1 on
 * Night's #0C0B0B; the gold is 4.86:1 and 10.65:1.
 */
export const MARK_COLORS = {
  schoolCheck: { light: "#147A45", night: "#4FD08A" },
  clubSeal: { light: "#A06410", night: "#F0B45A" },
} as const;

/** A CSS colour for a mark: the theme token, or the Night value on surfaces that are dark in both looks. */
export function markColor(mark: keyof typeof MARK_COLORS, tone: "auto" | "night" = "auto"): string {
  const c = MARK_COLORS[mark];
  if (tone === "night") return c.night;
  return mark === "schoolCheck" ? `var(--school-check, ${c.light})` : `var(--club-seal, ${c.light})`;
}

// ── Shapes (16×16) ──────────────────────────────────────────────────────────

/** The ring: a stroked circle and a stroked check, both in `currentColor`. */
export const SCHOOL_CHECK_SVG = {
  viewBox: "0 0 16 16",
  ring: { cx: 8, cy: 8, r: 6.75, strokeWidth: 1.5 },
  check: { d: "M5 8.2l2 2 4-4.5", strokeWidth: 1.7 },
} as const;

/** The seal: one filled, scalloped shape with the check cut out of it. */
export const CLUB_SEAL_SVG = {
  viewBox: "0 0 16 16",
  d: "M8 .5l1.7 1.7L12 1.5l.5 2.3 2.3.5-.7 2.3 1.7 1.7-1.7 1.7.7 2.3-2.3.5-.5 2.3-2.3-.7L8 15.5l-1.7-1.7-2.3.7-.5-2.3-2.3-.5.7-2.3L.2 8l1.7-1.7-.7-2.3 2.3-.5.5-2.3L6.3 2.2 8 .5zm-.6 9.7 4-4-1-1L7.5 8 6 6.5l-1 1L7.5 10z",
} as const;

/** The smallest tap target a ring button gets, in px (WCAG 2.2 2.5.8). */
export const MARK_MIN_TARGET_PX = 24;

// ── Who gets which mark ─────────────────────────────────────────────────────

/**
 * The ring, from a `users` row (or any object carrying its column). Only a
 * real `true` counts; `open_access` and every other field are ignored.
 */
export function hasSchoolCheck(row: { school_verified?: unknown } | null | undefined): boolean {
  return !!row && row.school_verified === true;
}

/**
 * The ring, from the profile shape `buildVibeUserV1FromProfile` sends
 * (`studentVerification` is there only when `school_verified` is true).
 */
export function vibeUserHasSchoolCheck(
  user: { studentVerification?: { status?: unknown } | null } | null | undefined,
): boolean {
  return !!user && !!user.studentVerification && user.studentVerification.status === "verified";
}

/** The seal, from an `orgs` row (or any object carrying its column). Only a real `true` counts. */
export function clubHasSeal(verified: unknown): boolean {
  return verified === true;
}

// ── The owner's own row ─────────────────────────────────────────────────────

/**
 * The one quiet row on your own profile when you don't have the check. It
 * opens Settings' school email section. "Not now" hides it on every device:
 * it saves `school_check_row: "hidden"` in `users.otto_settings` through
 * PATCH /api/me/otto/settings (src/lib/otto/settings.ts allows the key).
 */
export const SCHOOL_CHECK_ROW_COPY = {
  add: "Add a school email check",
  notNow: "Not now",
  saveFailed: "We couldn't save that. Try again.",
} as const;

/** Where the row goes. */
export const SCHOOL_CHECK_ROW_HREF = "/settings#school-email";

/** The settings key "Not now" writes, and its two values. */
export const SCHOOL_CHECK_ROW_SETTING = "school_check_row";
export const SCHOOL_CHECK_ROW_VALUES = ["hidden", "shown"] as const;
export type SchoolCheckRowValue = (typeof SCHOOL_CHECK_ROW_VALUES)[number];

export function isSchoolCheckRowValue(v: unknown): v is SchoolCheckRowValue {
  return v === "hidden" || v === "shown";
}

/**
 * Whether the owner's profile shows the row: only without the check, and
 * only until they said Not now. The owner's bootstrap answers this; a public
 * profile never carries it.
 */
export function showSchoolCheckRow(i: { schoolVerified: unknown; ottoSettings: unknown }): boolean {
  if (i.schoolVerified === true) return false;
  const s = i.ottoSettings;
  if (s && typeof s === "object" && !Array.isArray(s)) {
    if ((s as Record<string, unknown>)[SCHOOL_CHECK_ROW_SETTING] === "hidden") return false;
  }
  return true;
}

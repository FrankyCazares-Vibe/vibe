/**
 * Careers off (Dec 9, 2026). Vibe is the social app for your campus, built
 * around clubs; careers are "later". Until they come back, the four career
 * parts of a profile are hidden for EVERYONE, the profile's owner included:
 *
 *   experience  → users.work_experience (+ work_order_manual)
 *   skills      → users.skills
 *   working_on  → users.current_on
 *   resume      → users.resume_url, resume_docs, resume_redactions
 *
 * Nothing is deleted (there are no backups on the free plan), and the owner
 * gets no nag about it. What reads this switch:
 *   - hidden-fields.ts: a non-owner's copy of a profile never carries the
 *     career fields, and no one passes the résumé rule;
 *   - /api/resume/[...path]: answers 404 to everyone, the owner included;
 *   - ProfileMobile.tsx: no career sections, editors or upload, and the
 *     "Portfolio" tab is "About";
 *   - public/html/profile.html: its own `VIBE_CAREERS_OFF` copy of this
 *     switch (a static page can't import TS; career-off.test.ts pins them).
 *
 * The owner's own bootstrap still returns the fields, so a save from either
 * profile never writes them away. Turning careers back on is this one
 * constant, its twin in profile.html, and the Privacy Policy lines (5a, 5c,
 * the section 5 table, 3b, 9 and "Before you verify" in section 2) on the
 * same day.
 *
 * Pure: no imports, so node:test loads it through a dynamic ".ts" import.
 */

/** The one switch. */
export const CAREERS_OFF: boolean = true;

/** The profile-layout widget ids that are career parts. */
export const CAREER_WIDGET_IDS = ["experience", "skills", "working_on", "resume"] as const;

export type CareerWidgetId = (typeof CAREER_WIDGET_IDS)[number];

/** True for a layout widget id that the switch hides. */
export function isCareerWidget(id: string): id is CareerWidgetId {
  return (CAREER_WIDGET_IDS as readonly string[]).includes(id);
}

/**
 * Whether a widget may be drawn at all, for anyone. Career widgets only when
 * the switch is off; every other widget always (its own hide rule still
 * applies on top of this).
 */
export function widgetAllowed(id: string, careersOff: boolean = CAREERS_OFF): boolean {
  return !(careersOff && isCareerWidget(id));
}

/** `ids` without the widgets the switch hides. A new array, same order. */
export function withoutCareerWidgets<T extends string>(
  ids: readonly T[],
  careersOff: boolean = CAREERS_OFF,
): T[] {
  return ids.filter((id) => widgetAllowed(id, careersOff));
}

/** The phone profile's second tab: "Portfolio" with careers on, "About" off. */
export function secondTabLabel(careersOff: boolean = CAREERS_OFF): string {
  return careersOff ? "About" : "Portfolio";
}

/**
 * "Follower" for exactly one, "Followers" otherwise. Takes the count the way
 * the profile holds it (a number, or a string such as "1", "12" or "1.2k").
 */
export function followersLabel(count: string | number | null | undefined): string {
  const n = typeof count === "number" ? count : Number(String(count ?? "").trim());
  return n === 1 ? "Follower" : "Followers";
}

/**
 * The phone's Arrange sheet moves a row up or down among the rows it SHOWS.
 * With careers off, career widgets stay in the saved `order` (nothing about
 * the owner's layout is lost) but have no row, so a plain neighbour swap
 * could trade places with an invisible one and look like nothing happened.
 * This swaps `id` with the nearest shown neighbour in `dir` instead. No-op at
 * either end of the shown rows, and when `id` is not shown. A new array.
 */
export function moveAmongShown<T extends string>(
  order: readonly T[],
  id: T,
  dir: -1 | 1,
  careersOff: boolean = CAREERS_OFF,
): T[] {
  const shown = withoutCareerWidgets(order, careersOff);
  const at = shown.indexOf(id);
  const neighbour = at < 0 ? undefined : shown[at + dir];
  if (neighbour === undefined) return order.slice();
  const next = order.slice();
  const i = next.indexOf(id);
  const j = next.indexOf(neighbour);
  next[i] = neighbour;
  next[j] = id;
  return next;
}

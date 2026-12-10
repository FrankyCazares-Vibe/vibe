/**
 * The pure half of the phone onboarding's "What are you into?" step and of
 * the steps around it (Franky, Dec 9 2026): the step numbers, the two chip
 * groups' rules, the body the step saves, the Follow clubs order by the
 * student's picks, and major's "Undecided".
 *
 * PRIVATE ANSWERS. The kinds a student picks (`users.interest_kinds`) and
 * what they're here for (`users.looking_for`) are owner-only: the server
 * reads and writes them, and nothing here ever puts them where someone else
 * could see them. The club order below uses the CLUB's public kinds
 * (`orgs.tags`) against the student's own picks, on the student's own phone.
 *
 * No imports, so node tests load it under plain type stripping. The kind ids
 * and labels come from `src/lib/profile/club-kinds.ts`; callers pass the
 * checker in (`isKind`).
 */

/** The phone's screens, 1-based, in order. The school email step shows only for an account that hasn't confirmed one. */
export const PHONE_STEPS = Object.freeze({
  hello: 1,
  campus: 2,
  profile: 3,
  into: 4,
  photo: 5,
  clubs: 6,
  people: 7,
  schoolEmail: 8,
} as const);

/**
 * The numbered steps the header counts ("{n} of 7"). The school email step
 * comes after them, for some accounts only, so it keeps the last number
 * instead of reading "8 of 7".
 */
export const PHONE_COUNTED_STEPS = 7;

export function headerStep(step: number): number {
  return Math.min(step, PHONE_COUNTED_STEPS);
}

/**
 * The "here for" chips onboarding shows: the options whose token is OFFERED
 * (`LOOKING_FOR_ONBOARDING_CHOICES`: "Showing my work" is left out while
 * careers are off). A stored answer that isn't offered stays valid and is
 * saved back untouched; it just has no chip.
 */
export function hereForChoices<T extends { value: string }>(options: readonly T[], offered: readonly string[]): T[] {
  return options.filter((o) => offered.includes(o.value));
}

/** `list` with `id` added at the end, or taken out when it is there. A new array. */
export function togglePick(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((v) => v !== id) : [...list, id];
}

/** The known kind ids in `raw`, deduplicated, in first-seen order. Anything that isn't an array gives []. */
export function cleanKinds(raw: unknown, isKind: (id: string) => boolean): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v === "string" && isKind(v) && !out.includes(v)) out.push(v);
  }
  return out;
}

/**
 * Continue may go: at least one SHOWN "here for" chip is picked (a stored
 * "showing-work" alone doesn't count, since its chip isn't on screen), and at
 * least one known club kind.
 */
export function intoReady(
  lookingFor: readonly string[],
  kinds: readonly string[],
  shownHereFor: readonly string[],
  isKind: (id: string) => boolean,
): boolean {
  return lookingFor.some((v) => shownHereFor.includes(v)) && kinds.some((k) => isKind(k));
}

/**
 * The line under the club kinds: pick one, then a gentle push toward three.
 * Never a limit: there's no maximum.
 */
export function kindsNudge(count: number): "pick" | "more" | "good" {
  if (count <= 0) return "pick";
  return count < 3 ? "more" : "good";
}

/**
 * The body of `POST /api/me/onboarding-step {step:"interests"}` (the step
 * route's name for this screen). Both lists always go, so taking a chip off
 * really takes it off.
 */
export function intoStepBody(lookingFor: readonly string[], kinds: readonly string[]) {
  return { step: "interests" as const, looking_for: [...lookingFor], interest_kinds: [...kinds] };
}

/**
 * A refusal from the step route or onboarding-complete that is about this
 * step's picks (by `code`), so the flow goes back to it instead of a toast.
 */
export function isIntoRefusal(code: string | null | undefined): boolean {
  if (!code) return false;
  return /^(into|interests?|interest_kinds|looking_for|here_for|kinds?)_(required|invalid|missing)$/.test(code);
}

/**
 * Is the header's Skip offered on this step (walk R5, Dec 10)? Never offer a
 * skip the server will refuse:
 *   - replay saves nothing, so its Skip only leaves: always offered;
 *   - steps 1 and 2: no, nobody finishes without a campus;
 *   - a new account (`intoRequired`, finishDecision) can't skip until the
 *     step-4 answers are on the server, or can be sent with the skip
 *     (`intoSendable`: step 4 was reached and both groups have a pick, which
 *     the Skip saves first). Until then the step's Continue is the way on.
 *   - step-4 picks changed on screen but not complete (`intoHeld`: an
 *     unpick, or one group still empty): no, whatever is saved. The Skip
 *     would drop them, and its sheet says everything added is saved (walk
 *     N3). Completing the picks (or putting them back) brings it back.
 * A missing name or handle doesn't hide it: the skip sheet asks for those.
 * `step` is the flow's own number (PHONE_STEPS), not the header's count.
 */
export function headerSkipOffered(p: {
  step: number;
  replay: boolean;
  intoRequired: boolean;
  intoSaved: boolean;
  intoSendable: boolean;
  intoHeld?: boolean;
}): boolean {
  if (p.replay) return true;
  if (p.step <= PHONE_STEPS.campus) return false;
  if (p.intoHeld) return false;
  if (p.intoRequired && !p.intoSaved && !p.intoSendable) return false;
  return true;
}

/**
 * `intoHeld` for {@link headerSkipOffered}: step 4 was reached and its picks
 * changed on screen without being complete, so a Skip (which only sends
 * complete picks) would quietly drop the change (walk N3).
 */
export function intoHeldBack(p: { maxStep: number; intoDirty: boolean; intoReady: boolean }): boolean {
  return p.maxStep >= PHONE_STEPS.into && p.intoDirty && !p.intoReady;
}

/**
 * The `intoDirty` for {@link intoHeldBack} and step 4's saves: the picks on
 * screen differ from the ones the server holds (order aside). Worked out on
 * every tap, not set once, so a pick undone and put back is clean again and
 * the header Skip returns (an older account that taps a kind and untaps it).
 */
export function intoPicksDiffer(p: {
  lookingFor: readonly string[];
  kinds: readonly string[];
  savedLookingFor: readonly string[];
  savedKinds: readonly string[];
}): boolean {
  const differ = (a: readonly string[], b: readonly string[]) => {
    const sa = new Set(a);
    const sb = new Set(b);
    return sa.size !== sb.size || [...sa].some((v) => !sb.has(v));
  };
  return differ(p.lookingFor, p.savedLookingFor) || differ(p.kinds, p.savedKinds);
}

// ── Follow clubs, sorted by the picks ───────────────────────────────────────

/** Club id → its kinds, from the raw discover rows (`tags`). Rows with no usable id or kinds are left out. */
export function clubKindsById(raw: unknown, isKind: (id: string) => boolean): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as { id?: unknown; tags?: unknown };
    if (typeof r.id !== "string" || !r.id.trim()) continue;
    const kinds = cleanKinds(r.tags, isKind);
    if (kinds.length) out[r.id] = kinds;
  }
  return out;
}

/** True when a club has at least one of the student's picked kinds. */
export function clubFitsPicks(clubKinds: readonly string[] | undefined, picks: readonly string[]): boolean {
  return !!clubKinds && clubKinds.some((k) => picks.includes(k));
}

/**
 * Follow clubs with the clubs that fit the student's picks first. An invite
 * stays on top (band 0) and clubs already followed stay last (band 4), as in
 * `orderClubRows`; between them, fitting clubs come before the rest, and
 * each group keeps the order it came in (already by band). Stable, and run
 * only on load or while the step isn't showing, so no row moves under a tap.
 */
export function orderClubsByKinds<T extends { id: string }>(
  rows: readonly T[],
  kindsById: Readonly<Record<string, readonly string[]>>,
  picks: readonly string[],
  bandOf: (row: T) => number,
): T[] {
  if (!picks.length) return [...rows];
  const group = (row: T): number => {
    const band = bandOf(row);
    if (band === 0) return 0;
    if (band === 4) return 3;
    return clubFitsPicks(kindsById[row.id], picks) ? 1 : 2;
  };
  return rows
    .map((row, index) => ({ row, index, g: group(row) }))
    .sort((a, b) => a.g - b.g || a.index - b.index)
    .map((e) => e.row);
}

// ── Major ───────────────────────────────────────────────────────────────────

/** Major's one-tap answer for a student who hasn't picked one. Optional, like the field. */
export const UNDECIDED_MAJOR = "Undecided";

export function isUndecided(major: string): boolean {
  return major.trim().toLowerCase() === UNDECIDED_MAJOR.toLowerCase();
}

/** "Undecided" on, or off again (which empties the field). */
export function toggleUndecided(major: string): string {
  return isUndecided(major) ? "" : UNDECIDED_MAJOR;
}

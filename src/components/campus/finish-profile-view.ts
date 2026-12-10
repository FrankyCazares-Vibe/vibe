/**
 * "What are you into?" after onboarding (Dec 10, 2026): the pure half of the
 * one-time Finish your profile card on /campus (FinishProfileCard.tsx) and
 * the "What you're into" row in Settings, which open the same sheet.
 *
 * Two chip groups, as onboarding asks them (Franky, Dec 9):
 * - Here for: pick at least one. "Showing my work" is not offered while
 *   careers are off, but an old stored "showing-work" is kept on save;
 * - club kinds (src/lib/profile/club-kinds.ts): pick at least one, with a
 *   gentle nudge toward three. No maximum on either.
 *
 * Both answers are the owner's alone: the server reads and writes
 * users.looking_for and users.interest_kinds with the service role, and
 * nothing here is ever shown to anyone else (Privacy Policy 3b and 5g).
 *
 * Pure: zero imports beyond types, so node:test can load it.
 */

export type PickOption = { id: string; label: string };

/** The "Here for" choices offered today (careers are off: no "showing-work"). */
export const HERE_FOR_PICKS: readonly PickOption[] = [
  { id: "meeting-people", label: "Meeting people" },
  { id: "finding-clubs", label: "Finding clubs" },
  { id: "exploring", label: "Just exploring" },
];

/** Stored "here for" values that are still valid but not offered today. */
export const HERE_FOR_KEPT_HIDDEN: readonly string[] = ["showing-work"];

/** Kinds picked before the nudge goes quiet. */
export const KINDS_NUDGE_AT = 3;

/**
 * This browser's note that the card was closed or answered. One device-level
 * note, like the closed cookie notice (Privacy Policy 7: "a few similar
 * notes"). It holds "1" and names nobody. Also set once the account is seen
 * to have kinds, so the card stops reading the bootstrap. It belongs in
 * ACCOUNT_KEYS (src/lib/pwa/leave-device-clean.ts) so sign-out clears it
 * and the next account on this browser is asked afresh.
 */
export const FINISH_CARD_HIDDEN_KEY = "vibe.finish-profile-closed.v1";

export const FINISH_PROFILE_COPY = Object.freeze({
  cardTitle: "Finish your profile",
  cardBody: "Tell us what you're into, and For you puts the clubs and events that fit first.",
  cardAction: "Pick what you're into",
  cardClose: "Close",
  sheetTitle: "What are you into?",
  sheetNote: "Only you can see your picks. They change what For you shows first.",
  hereForLabel: "Here for",
  // The same labels onboarding's "What are you into?" uses (onb-copy.ts
  // into.hereFor and into.kinds); the view test pins them equal.
  kindsLabel: "Clubs you'd try",
  pickOne: "Pick at least one.",
  nudge: "Pick 3 or more for better matches.",
  save: "Save",
  saving: "Saving…",
  saved: "Saved.",
  saveFailure: "Couldn't save your picks. Try again.",
  settingsLabel: "What you're into",
  settingsEdit: "Edit",
  settingsNone: "Not picked yet",
  settingsHint: "Only you can see this. It changes what For you shows first.",
});

/** A list of distinct strings from `v` (trimmed), or null when `v` isn't an array. */
function stringList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") continue;
    const t = item.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export type OwnAnswers = {
  /** null when the server did not say (an older server): the card stays hidden. */
  kinds: string[] | null;
  hereFor: string[];
};

/**
 * The owner's own answers from GET /api/me/profile-bootstrap. Interest kinds
 * may come at the top level (`interestKinds`) or on `vibeUser`; "here for"
 * comes on `vibeUser.lookingFor`. Anything else reads as unknown or empty.
 */
export function readOwnAnswers(body: unknown): OwnAnswers {
  const obj = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (obj.ok === false) return { kinds: null, hereFor: [] };
  const vu = obj.vibeUser && typeof obj.vibeUser === "object" ? (obj.vibeUser as Record<string, unknown>) : {};
  const kinds =
    stringList(obj.interestKinds) ??
    stringList(obj.interest_kinds) ??
    stringList(vu.interestKinds) ??
    stringList(vu.interest_kinds);
  const hereFor = stringList(vu.lookingFor) ?? stringList(vu.looking_for) ?? [];
  return { kinds, hereFor };
}

/** The card shows only when the server said the account has no kinds yet and it wasn't closed here. */
export function shouldShowFinishCard(input: { kinds: string[] | null; closedHere: boolean }): boolean {
  return !input.closedHere && Array.isArray(input.kinds) && input.kinds.length === 0;
}

/** Adds `id` when absent, removes it when present. Never mutates. */
export function togglePick(list: readonly string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

export type PickerView = {
  canSave: boolean;
  /** Under "Here for": shown only while nothing is picked there. */
  hereForHint: string | null;
  /** Under the kinds: "Pick at least one." at 0, the nudge at 1 or 2, nothing from 3. */
  kindsHint: string | null;
};

/** Counts only the picks that are offered, so a hidden old value never unlocks Save. */
export function pickerView(hereFor: readonly string[], kinds: readonly string[], kindIds: readonly string[]): PickerView {
  const hereCount = HERE_FOR_PICKS.filter((o) => hereFor.includes(o.id)).length;
  const kindCount = kindIds.filter((id) => kinds.includes(id)).length;
  return {
    canSave: hereCount > 0 && kindCount > 0,
    hereForHint: hereCount === 0 ? FINISH_PROFILE_COPY.pickOne : null,
    kindsHint:
      kindCount === 0 ? FINISH_PROFILE_COPY.pickOne : kindCount < KINDS_NUDGE_AT ? FINISH_PROFILE_COPY.nudge : null,
  };
}

/**
 * The PATCH /api/me/profile body: the offered "here for" picks plus any old
 * value that is valid but not offered today (so editing never drops it), and
 * the known kinds only. Both in the list's own order.
 */
export function answersToSave(
  picked: { hereFor: readonly string[]; kinds: readonly string[] },
  stored: { hereFor: readonly string[] },
  kindIds: readonly string[],
): { looking_for: string[]; interest_kinds: string[] } {
  const offered = HERE_FOR_PICKS.map((o) => o.id).filter((id) => picked.hereFor.includes(id));
  const kept = HERE_FOR_KEPT_HIDDEN.filter((id) => stored.hereFor.includes(id));
  return {
    looking_for: [...offered, ...kept],
    interest_kinds: kindIds.filter((id) => picked.kinds.includes(id)),
  };
}

/** The Settings row's value: "Sports & fitness, Arts & music and 2 more", or "Not picked yet". */
export function kindsSummary(kinds: readonly string[] | null, options: readonly PickOption[], show = 2): string {
  const labels = options.filter((o) => kinds?.includes(o.id)).map((o) => o.label);
  if (labels.length === 0) return FINISH_PROFILE_COPY.settingsNone;
  if (labels.length <= show) return labels.join(", ");
  return `${labels.slice(0, show).join(", ")} and ${labels.length - show} more`;
}

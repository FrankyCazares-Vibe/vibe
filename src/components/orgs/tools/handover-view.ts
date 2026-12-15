/**
 * Handing the club over, the screen's half (Dec 14, 2026; the contract is
 * handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part B): the owner
 * picks an officer, who says yes or no. Every word the Club settings screen
 * says about it, reading the route's answer, and what a refusal means for
 * the screen (the refusals' own words are `src/lib/orgs/handover.ts`'s, the
 * routes' too). The routes and the database decide; this only draws.
 *
 * PURE ON PURPOSE: no React, so `handover-view.test.ts` loads it under plain
 * `node --test`.
 */
import { HANDOVER_REFUSALS, type HandoverCode, type HandoverView } from "@/lib/orgs/handover";

/** `{club}` is the club's name, `{name}` the officer's, `{owner}` the owner's, `{day}` the offer's last day. */
export const HANDOVER_COPY = Object.freeze({
  title: "Hand the club to someone else",
  body: "Pick one of your officers. If they say yes, they become the owner and you become an officer. You can leave after that.",
  pick: "Pick an officer",
  noOfficers: HANDOVER_REFUSALS.not_officer.words,
  officersLink: "Officers and titles",

  sheetTitle: "Who should run {club}?",
  sheetNote: "Nothing changes until they say yes.",
  needsEmail: "Needs to confirm their school email",

  askTitle: "Ask {name} to take over {club}?",
  askNote:
    "If they say yes, only they can add officers, hand the club on or delete it. You can call it off any time before that.",
  ask: "Ask {name}",

  waitingTitle: "Waiting for {name}",
  waitingBody: "You're still the owner. This ends {day} if they don't answer.",
  waitingBodyNoDay: "You're still the owner.",
  callOff: "Call it off",
  calledOff: "Called off. You're still the owner.",

  offerTitle: "Take over {club}?",
  offerBody:
    "{owner} asked you to be the owner. You'd be the one who adds officers, hands the club on or deletes it. {owner} becomes an officer.",
  accept: "Become the owner",
  acceptTitle: "Become the owner of {club}?",
  decline: "No thanks",
  accepted: "You're the owner of {club} now.",

  working: "Working…",
  cancel: "Cancel",

  hidden: HANDOVER_REFUSALS.club_hidden.words,
  busy: "Too many club changes at once. Try again in a few minutes.",

  loadFailed: "Couldn't load who's taking over the club.",
  officersFailed: "Couldn't load officers.",
  askFailed: "Couldn't ask them.",
  callOffFailed: "Couldn't call it off.",
  acceptFailed: "Couldn't make you the owner.",
  declineFailed: "Couldn't send your answer.",
});

/** One pass, so a club called "{name}" stays its own name. */
export function handoverText(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (Object.hasOwn(vars, key) ? vars[key] : whole));
}

/** Their name, else @handle, else the plain word the sentence needs ("The owner", "your officer"). */
export function handoverName(p: { name?: string | null; handle?: string | null } | null | undefined, fallback: string): string {
  const name = p?.name?.trim();
  if (name) return name;
  const handle = p?.handle?.trim().replace(/^@+/, "");
  return handle ? `@${handle}` : fallback;
}

/** The campus's clock, as the rest of the app's days (join-copy.ts); restated, that file is the size of a page. */
const CAMPUS_TIME_ZONE = "America/Indiana/Indianapolis";

/** "Monday, December 21"; null for a date that isn't one. With the date, since a week away is the same weekday. */
export function handoverDay(expiresAt: string): string | null {
  const at = new Date(expiresAt);
  if (!Number.isFinite(at.getTime())) return null;
  return at.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: CAMPUS_TIME_ZONE });
}

/** "You're still the owner. This ends Monday, December 21 if they don't answer." */
export function waitingLine(expiresAt: string): string {
  const day = handoverDay(expiresAt);
  return day ? handoverText(HANDOVER_COPY.waitingBody, { day }) : HANDOVER_COPY.waitingBodyNoDay;
}

/** What the route last said: is the hand-over there yet (its table may not be), and the offer this person may see. */
export type HandoverState = { available: boolean; handover: HandoverView | null };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/** One offer, checked; anything missing its id, its person or its side is none. */
function offerOf(raw: unknown): HandoverView | null {
  if (!isObject(raw) || !isObject(raw.person)) return null;
  const id = text(raw.id);
  const personId = text(raw.person.id);
  const side = raw.side === "owner" || raw.side === "officer" ? raw.side : null;
  if (!id || !personId || !side) return null;
  return {
    id,
    side,
    person: { id: personId, name: text(raw.person.name), handle: text(raw.person.handle) },
    expires_at: text(raw.expires_at) ?? "",
  };
}

/** The body of GET and POST `/api/orgs/[slug]/handover`; null when it isn't that shape (a failed read, never "no offer"). */
export function readHandover(body: unknown): HandoverState | null {
  if (!isObject(body) || !("handover" in body)) return null;
  const handover = offerOf(body.handover);
  if (body.handover !== null && !handover) return null;
  return { available: body.available !== false, handover };
}

/**
 * The offer this screen may draw: the owner's waiting one for an owner, the
 * question for an officer. Between an accept and the page's next read the
 * two can disagree, and then there is none.
 */
export function offerFor(role: "owner" | "admin", state: HandoverState | null): HandoverView | null {
  const offer = state?.available ? state.handover : null;
  return offer?.side === (role === "owner" ? "owner" : "officer") ? offer : null;
}

/** What the owner's row says, in order: the first that fits. */
export type OwnerStep = "loading" | "failed" | "help" | "waiting" | "hidden" | "no_officers" | "pick";

/** `officers`: how many could be asked; null while the list is out, "failed" when it didn't come (the sheet then says so). */
export function ownerStep(a: {
  state: HandoverState | null;
  failed: boolean;
  hidden: boolean;
  officers: number | null | "failed";
}): OwnerStep {
  if (!a.state) return a.failed ? "failed" : "loading";
  // Before the migration: nothing to hand over with, so today's "message Vibe" line stays.
  if (!a.state.available) return "help";
  if (offerFor("owner", a.state)) return "waiting";
  if (a.hidden) return "hidden";
  if (a.officers === null) return "loading";
  return a.officers === 0 ? "no_officers" : "pick";
}

/** Codes whose own words say what to do; the rest get the tap's line ("Couldn't ask them. Try again."). */
const SAID: readonly HandoverCode[] = [
  "handover_pending",
  "handover_gone",
  "handover_expired",
  "club_hidden",
  "restricted",
  "not_officer",
  "owner_only",
  "unavailable",
];

/**
 * A refusal: the line, and whether the screen is out of date ("reload": the
 * offer, the club or a role moved under it, so it is read again). The school
 * email refusal isn't here: its words are officer-email-ui.ts's, and the
 * screen shows them in place rather than in a toast.
 */
export function handoverRefusal(
  status: number,
  code: string | null,
  message: string,
): { line: string; then: "reload" | "keep" } {
  const said = SAID.find((c) => c === code);
  if (said) {
    // All but a restriction mean something moved since the screen was read.
    return { line: HANDOVER_REFUSALS[said].words, then: said === "restricted" ? "keep" : "reload" };
  }
  if (status === 429) return { line: HANDOVER_COPY.busy, then: "keep" };
  // The club or their place in it is gone, or moved.
  if (status === 403 || status === 404 || status === 409) return { line: message, then: "reload" };
  return { line: message, then: "keep" };
}

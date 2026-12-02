/**
 * Before someone RSVPs to, or checks in at, an event of a club Vibe hasn't
 * verified, they see one short line first (Dec 2026, the same for everyone):
 *
 *   "Vibe hasn't checked this club. Its officers can see your name."
 *
 * HOW. PUT /api/events/[id]/rsvp and POST /api/events/[id]/checkin answer
 * 409 `club_unchecked` (with that line as `error`) until the request says
 * `unchecked_club_ok: true`. Every screen that RSVPs or checks in goes
 * through `sendAfterUncheckedClubAsk`, which shows the line, asks once, and
 * sends again only on a yes. A no leaves no RSVP, no check-in and no error.
 *
 * WHO IS ASKED: only when the event belongs to a club whose `verified` is
 * false, and only someone who isn't in that club, hasn't already RSVP'd and
 * hasn't already checked in. Changing Going to Interested never asks again;
 * taking an RSVP or a check-in back never asks. Nothing is locked: a yes
 * always goes through.
 *
 * Pure apart from `askInBrowser`, so the server and the screens share it.
 */

/** The refusal's code, from both routes. */
export const UNCHECKED_CLUB_CODE = "club_unchecked";

/** The one line people see. */
export const UNCHECKED_CLUB_LINE = "Vibe hasn't checked this club. Its officers can see your name.";

/** The body key that says the person has seen the line and said yes. */
export const UNCHECKED_CLUB_ACK = "unchecked_club_ok";

export type UncheckedClubAction = "rsvp" | "checkin";

/** The browser's question: the line, then what a yes does. */
export function uncheckedClubQuestion(action: UncheckedClubAction): string {
  return `${UNCHECKED_CLUB_LINE}\n\n${action === "rsvp" ? "RSVP anyway?" : "Check in anyway?"}`;
}

/** Did the request body say yes to the line? Only an exact `true` counts. */
export function uncheckedClubAcknowledged(body: unknown): boolean {
  return !!body && typeof body === "object" && (body as Record<string, unknown>)[UNCHECKED_CLUB_ACK] === true;
}

export type UncheckedClubFacts = {
  /** The event's club, or null for an event with no club. */
  orgId: string | null;
  /** The club's `verified`; anything but false means no line. */
  orgVerified: boolean | null | undefined;
  /** The person is a member, officer or owner of the club. */
  inClub: boolean;
  /** The person already RSVP'd or checked in to this event. */
  alreadyThere: boolean;
  /** The request said `unchecked_club_ok: true`. */
  acknowledged: boolean;
};

/** Does this request get the line first? */
export function needsUncheckedClubAsk(f: UncheckedClubFacts): boolean {
  return f.orgId !== null && f.orgVerified === false && !f.inClub && !f.alreadyThere && !f.acknowledged;
}

/** Does the club need the facts about the person read at all? (Saves reads for checked clubs.) */
export function clubMayNeedAsk(orgId: string | null, orgVerified: boolean | null | undefined, acknowledged: boolean): boolean {
  return orgId !== null && orgVerified === false && !acknowledged;
}

/** Is this failed request the line, asking for a yes? */
export function isUncheckedClubRefusal(r: { ok: boolean; status?: number; code?: string | null }): boolean {
  return !r.ok && r.status === 409 && r.code === UNCHECKED_CLUB_CODE;
}

/** Shows the line and asks. Returns the person's answer. */
export type UncheckedClubAsk = (question: string) => boolean | Promise<boolean>;

/**
 * The browser's own confirm box: on phones and computers alike, it can't be
 * hidden behind a sheet, and a screen reader reads it out. No window (a test,
 * the server) means no.
 */
export const askInBrowser: UncheckedClubAsk = (question) =>
  typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(question) : false;

export type UncheckedClubOutcome<R> = { asked: boolean; cancelled: true } | { asked: boolean; cancelled: false; result: R };

/**
 * Send the request; if the club isn't checked, show the line, ask once, and
 * send it again with `unchecked_club_ok: true` only on a yes. `send(ok)`
 * must add the key to its body when `ok` is true. `acknowledged` starts the
 * first send with the key already on (the screen showed the line itself).
 */
export async function sendAfterUncheckedClubAsk<R extends { ok: boolean; status?: number; code?: string | null }>(
  action: UncheckedClubAction,
  send: (acknowledged: boolean) => Promise<R>,
  opts: { ask?: UncheckedClubAsk; acknowledged?: boolean } = {},
): Promise<UncheckedClubOutcome<R>> {
  const first = await send(opts.acknowledged === true);
  if (!isUncheckedClubRefusal(first)) return { asked: false, cancelled: false, result: first };
  const yes = await (opts.ask ?? askInBrowser)(uncheckedClubQuestion(action));
  if (!yes) return { asked: true, cancelled: true };
  return { asked: true, cancelled: false, result: await send(true) };
}

/** The body with the yes added, when there is one. */
export function withUncheckedClubAck<T extends object>(body: T, acknowledged: boolean): T | (T & { unchecked_club_ok: true }) {
  return acknowledged ? { ...body, [UNCHECKED_CLUB_ACK]: true as const } : body;
}

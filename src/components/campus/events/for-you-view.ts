/**
 * For you (Events tab, direction E, Dec 8 2026): the pure rules behind the
 * "Your clubs." and "More from clubs." lists, the reason line on each pick,
 * which view the tab opens on, and how the viewer's own club relations are
 * read from `GET /api/orgs?filter=following`.
 *
 * Plan: handoffs/2026-12-08-events-for-you/PLAN.md §3c.
 *
 * Rules kept here:
 * - One keep rule. An event is in For you only when `clubKept` (from
 *   all-events-view) keeps it, so For you never shows a row All events has
 *   no day for ("nothing lives only in For you").
 * - Every kept event lands in exactly one list (yours or more).
 * - Order is soonest first, then title, then id. Never by a count.
 * - The signals are the viewer's own member/follow rows and (Dec 10, 2026)
 *   the club kinds the viewer picked at "What are you into?", shown only to
 *   the viewer. In "More from clubs", events from clubs whose kinds match a
 *   pick come first (soonest within each group); the reason line names the
 *   viewer's own pick ("Fits Sports & fitness"). A club's kinds are public;
 *   the viewer's are never sent to anyone else. Nothing about anyone else.
 *
 * Type imports only from campus-home (no runtime cycle); runtime imports
 * only from ./all-events-view, ./events-copy and the shared kinds list. No React.
 */

import type { CampusEvent } from "@/app/campus/campus-home";
import { clubKept } from "./all-events-view";
import { EVENTS_COPY } from "./events-copy";
import { clubKindsOf, fitsKindLine, isClubKind, sharedKinds } from "@/lib/profile/club-kinds";

export type ClubRelations = {
  status: "loading" | "ready" | "failed";
  memberIds: ReadonlySet<string>;
  followIds: ReadonlySet<string>;
};

/**
 * One row of For you. `fit` (More from clubs only) is the kind id of the
 * viewer's own pick that this event's club matches, or null/absent.
 */
export type Pick = { ev: CampusEvent; reason: "member" | "follow" | null; fit?: string | null };

/**
 * The viewer's club kinds and where a club's kinds come from. Both are
 * optional: without them the lists are as before (soonest first).
 * `kindsOf` (a lookup, e.g. from the campus directory's rows) wins; else the
 * event's own `org.tags`, when a payload carries it.
 */
export type KindsInput = {
  viewerKinds?: readonly string[] | null;
  kindsOf?: (orgId: string) => readonly string[] | undefined;
};

export type ForYouModel = { yours: Pick[]; more: Pick[] };

const EMPTY: ReadonlySet<string> = new Set<string>();

/** The relations before the read answers, and after it fails. */
export const LOADING_RELATIONS: ClubRelations = { status: "loading", memberIds: EMPTY, followIds: EMPTY };
export const FAILED_RELATIONS: ClubRelations = { status: "failed", memberIds: EMPTY, followIds: EMPTY };

/** The viewer's relation to one club. Member wins over follow. */
export function relationOf(
  orgId: string | null | undefined,
  rel: ClubRelations,
): "member" | "follow" | null {
  if (!orgId) return null;
  if (rel.memberIds.has(orgId)) return "member";
  if (rel.followIds.has(orgId)) return "follow";
  return null;
}

/** Code-unit order: the same answer on every device (as tonight-view's compareText). */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The kinds a club picked, read from a row (a directory row, an event's
 * `org`). GET /api/events sends `org.kinds` (known ids); directory rows carry
 * raw `tags`. Read `kinds` when it is a list, else `tags`. Old rows may hold
 * other tags: only the fixed kinds count, in list order (`clubKindsOf`).
 */
export function rowKindsOf(row: unknown): string[] {
  if (!row || typeof row !== "object") return [];
  const r = row as { kinds?: unknown; tags?: unknown };
  return clubKindsOf(Array.isArray(r.kinds) ? r.kinds : r.tags);
}

/**
 * The first kind (list order) the club shares with the viewer's own picks,
 * or null. Only ever the viewer's own pick, by construction.
 */
export function fitOf(viewerKinds: readonly string[] | null | undefined, clubKinds: readonly string[]): string | null {
  if (!viewerKinds || viewerKinds.length === 0) return null;
  return sharedKinds(clubKinds, viewerKinds)[0] ?? null;
}

/** "Fits Sports & fitness": built only from the viewer's own pick. Null for an unknown id. */
export function fitsLine(kind: string | null | undefined): string | null {
  return isClubKind(kind) ? fitsKindLine(kind) : null;
}

/** The club kinds for one event's club, by the lookup first, else its own `org.kinds` / `org.tags`. */
export function eventClubKinds(ev: CampusEvent, kinds: KindsInput | undefined): readonly string[] {
  if (!ev.org) return [];
  const looked = kinds?.kindsOf?.(ev.org.id);
  return looked !== undefined ? clubKindsOf(looked) : rowKindsOf(ev.org);
}

/** Soonest first, then title, then id. `clubKept` already proved the start parses. */
function bySoonest(a: Pick, b: Pick): number {
  return (
    Date.parse(a.ev.starts_at) - Date.parse(b.ev.starts_at) ||
    compareText(a.ev.title, b.ev.title) ||
    compareText(a.ev.id, b.ev.id)
  );
}

/**
 * Splits the club events into the viewer's picks and everything else.
 * `yours` = member picks (soonest first), then follow picks (soonest first).
 * `more` = every other kept event: those whose club fits one of the
 * viewer's kinds first, then the rest, soonest first within each. Until the
 * relations read has answered ("loading" or "failed"), `yours` is empty and
 * every kept event is in `more`.
 */
export function splitForYou(
  clubs: readonly CampusEvent[],
  rel: ClubRelations,
  now: number,
  kinds?: KindsInput,
): ForYouModel {
  const members: Pick[] = [];
  const follows: Pick[] = [];
  const more: Pick[] = [];
  const known = rel.status === "ready";
  for (const ev of clubs) {
    if (!clubKept(ev, now)) continue;
    // An org-less (legacy) event has no club to name, so it is never a pick.
    const reason = known && ev.org ? relationOf(ev.org.id, rel) : null;
    if (reason === "member") members.push({ ev, reason });
    else if (reason === "follow") follows.push({ ev, reason });
    else more.push({ ev, reason: null, fit: ev.org ? fitOf(kinds?.viewerKinds, eventClubKinds(ev, kinds)) : null });
  }
  members.sort(bySoonest);
  follows.sort(bySoonest);
  more.sort((a, b) => Number(!a.fit) - Number(!b.fit) || bySoonest(a, b));
  return { yours: [...members, ...follows], more };
}

/** "Your club", "You follow <club name>", "Fits <kind>", or null. */
export function reasonText(pick: Pick): string | null {
  if (pick.reason === "member") return EVENTS_COPY.reasonMember;
  if (pick.reason === "follow" && pick.ev.org) return EVENTS_COPY.reasonFollow(pick.ev.org.name);
  if (pick.reason === null) return fitsLine(pick.fit);
  return null;
}

/** The counts `defaultView` reads: Your-clubs picks, and events that fit the viewer's kinds. */
export function forYouCounts(picks: ForYouModel): { yoursCount: number; fitsCount: number } {
  return { yoursCount: picks.yours.length, fitsCount: picks.more.filter((p) => !!p.fit).length };
}

/**
 * Which view the tab opens on: null until everything has loaded, For you
 * with a Your-clubs pick or (Dec 10, 2026) an event that fits the viewer's
 * kinds (a brand-new student follows nothing yet), otherwise All events.
 * No visiting input (plan C7).
 */
export function defaultView(input: { ready: boolean; yoursCount: number; fitsCount?: number }): "for-you" | "all" | null {
  if (!input.ready) return null;
  return input.yoursCount > 0 || (input.fitsCount ?? 0) > 0 ? "for-you" : "all";
}

/**
 * Reads the `/api/orgs?filter=following` body defensively. Only `id` and
 * `role` are read from each row: a non-null role is a member, null is a
 * follow-only club. Anything that isn't that shape is "failed".
 */
export function parseRelations(json: unknown): ClubRelations {
  if (!json || typeof json !== "object") return FAILED_RELATIONS;
  const body = json as { ok?: unknown; orgs?: unknown };
  if (body.ok === false || !Array.isArray(body.orgs)) return FAILED_RELATIONS;
  const memberIds = new Set<string>();
  const followIds = new Set<string>();
  for (const row of body.orgs) {
    if (!row || typeof row !== "object") return FAILED_RELATIONS;
    const { id, role } = row as { id?: unknown; role?: unknown };
    if (typeof id !== "string" || id === "") return FAILED_RELATIONS;
    if (role === null || role === undefined) followIds.add(id);
    else if (typeof role === "string") memberIds.add(id);
    else return FAILED_RELATIONS;
  }
  // Member wins: a member's club is never also counted as follow-only.
  for (const id of memberIds) followIds.delete(id);
  return { status: "ready", memberIds, followIds };
}

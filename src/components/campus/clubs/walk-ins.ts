/**
 * "Walk in this week." (Clubs tab, For you, direction D, Dec 8 2026): the
 * pure rules for which clubs' events and weekly meetings a student can walk
 * into, from clubs they neither follow nor are in. Build spec: the
 * clubs-tab SPEC.md, "For you" item 3; integration notes S1-events.md §8.
 *
 * Rules kept here:
 * - The window is today plus the next 6 campus days, by wall date (DST-safe,
 *   campus-time.ts): on Tue Dec 8 it runs to the end of Mon Dec 14, "by Mon 14".
 * - ONE row per club. A club's soonest qualifying event beats its meeting.
 * - A qualifying event: has a club, is not members-only, the club is not
 *   the viewer's (member or follow, the tab's own fresher taps winning), it
 *   is kept by All events' keep rule (`clubKept`: not ended) and it starts
 *   before the window ends. Hidden and unchecked clubs never reach the list
 *   (the events route drops them).
 * - A meeting row: no qualifying event, the club is open to join (and to
 *   this student: not `audience_blocked`), it set a
 *   day and a start time, it is not the viewer's, and its next start (after
 *   now; a meeting earlier today is next week's) falls in the window.
 * - Clubs whose kinds match one the viewer picked ("What are you into?",
 *   Dec 10, 2026) come first, then the rest; soonest first within each
 *   group; ties by club name (A to Z, all-clubs' order), then id. A row's
 *   `fit` is the viewer's own matching pick, for "Fits Sports & fitness".
 * - Until the viewer's relations, the events, the directory and the clock
 *   are all known, the answer is "loading": never a list that might show a
 *   club they follow under "From clubs you don't follow".
 *
 * Signals used: public events, the club's own published meeting fields and
 * kinds, and the viewer's own member/follow rows and kinds. Nothing about
 * anyone else.
 *
 * Type imports only from campus-home (no runtime cycle). No React.
 */

import type { CampusEvent } from "@/app/campus/campus-home";
import { clubKept, spanOf } from "@/components/campus/events/all-events-view";
import {
  fitOf,
  rowKindsOf,
  relationOf,
  type ClubRelations,
  type KindsInput,
} from "@/components/campus/events/for-you-view";
import {
  addCampusDays,
  campusDay,
  campusShortDay,
  wallToMs,
  type CampusDay,
} from "@/components/campus/tonight/campus-time";
import { isClosedEvent } from "@/components/events/members-only";
import { relativeDay } from "@/lib/events/new-event-form";
import { compareClubNames, compareText, meetingClock } from "./all-clubs";
import { CLUBS_COPY } from "./clubs-copy";
import type { ClubListRow, LocalRelation } from "./types";

/** Today plus 6 more campus days. */
export const WALK_IN_DAYS = 7;
/** Rows shown before "{N} more this week". */
export const WALK_IN_CAP = 5;

export type WalkInWindow = {
  today: CampusDay;
  /** The window's last day ("Mon 14" on Tue 8). */
  last: CampusDay;
  /** Exclusive end in ms: the campus midnight after `last`. */
  end: number;
  /** "Mon 14": the heading's "N by Mon 14" and the empty line. */
  lastShort: string;
};

export type WalkInEventRow = {
  kind: "event";
  clubId: string;
  clubName: string;
  at: number;
  ev: CampusEvent;
  /** The viewer's own kind this club matches (`fitsLine` words it), else null. */
  fit: string | null;
};
export type WalkInMeetingRow = {
  kind: "meeting";
  clubId: string;
  clubName: string;
  /** The meeting's next start, ms. */
  at: number;
  club: ClubListRow;
  /** "Today", "Tonight", "Tomorrow", else "Thu 10" (the event rows' words): drawn in the gold reason colour. */
  day: string;
  /** "7 PM" */
  time: string;
  /** "the Lantern Room", '' when the club set none (then left out). */
  place: string;
  /** "Thu 10 · 7 PM · the Lantern Room": the whole line, for the spoken label. */
  meta: string;
  /** The viewer's own kind this club matches (`fitsLine` words it), else null. */
  fit: string | null;
};
export type WalkInRow = WalkInEventRow | WalkInMeetingRow;

export type WalkInModel =
  | { status: "loading"; window: WalkInWindow | null }
  /** The relations read failed: nothing can be shown honestly. */
  | { status: "failed"; window: WalkInWindow | null }
  | { status: "ready"; window: WalkInWindow; rows: WalkInRow[] };

export type WalkInInput = {
  /** The campus list (`/api/events?limit=200`), null while loading. */
  events: readonly CampusEvent[] | null;
  /** The campus directory (`/api/orgs?filter=discover`), null while loading. */
  clubs: readonly ClubListRow[] | null;
  relations: ClubRelations;
  /** Campus clock ms; 0 = not hydrated yet. */
  now: number;
  /** The tab's own fresher answer per club, from a tap here. */
  local?: (orgId: string) => LocalRelation | undefined;
  /**
   * Clubs followed FROM a walk-in row on this tab: their rows stay (showing
   * "Following ✓") until the host reloads and clears this set.
   */
  pinned?: ReadonlySet<string>;
  /**
   * The viewer's own club kinds (owner-only) and, optionally, a lookup of a
   * club's kinds. Without a lookup a club's kinds are read from its
   * directory row's `tags`, then the event's `org.tags`.
   */
  viewerKinds?: KindsInput["viewerKinds"];
  kindsOf?: KindsInput["kindsOf"];
};

/** The window holding `now`. */
export function walkInWindow(now: number): WalkInWindow {
  const today = campusDay(now);
  const last = addCampusDays(today, WALK_IN_DAYS - 1);
  return { today, last, end: last.end, lastShort: campusShortDay(last.start) };
}

/** 0 Sunday .. 6 Saturday for a campus day (its wall date, so no zone question). */
function weekdayOf(day: CampusDay): number {
  const [y, m, d] = day.key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * The next start of a weekly meeting after `now`, in ms: this week's day
 * if it is still ahead, else next week's (today's meeting that already
 * started counts as next week). Null for a day or time that isn't one.
 */
export function nextMeetingAt(day: number | null, startMin: number | null, now: number): number | null {
  if (day === null || startMin === null) return null;
  if (!Number.isInteger(day) || day < 0 || day > 6) return null;
  if (!Number.isInteger(startMin) || startMin < 0 || startMin > 1439) return null;
  const today = campusDay(now);
  for (let k = 0; k <= 7; k++) {
    const d = addCampusDays(today, k);
    if (weekdayOf(d) !== day) continue;
    const [y, m, dd] = d.key.split("-").map(Number);
    const at = wallToMs(y, m, dd, Math.floor(startMin / 60), startMin % 60);
    if (at > now) return at;
  }
  return null;
}

/** Is the club the viewer's (member or follow)? A tap on this tab wins over the lists. */
function isTheirs(
  orgId: string,
  rel: ClubRelations,
  row: ClubListRow | undefined,
  local: WalkInInput["local"],
): boolean {
  const l = local?.(orgId);
  if (l !== undefined) return l !== "none";
  if (relationOf(orgId, rel) !== null) return true;
  return !!row && (row.role != null || row.join_state === "member" || row.org_follow_state === "following");
}

/**
 * An event anyone can walk into this week, whoever's club it is. Members
 * only, invited and By request events (Dec 11, 2026) are not walk-ins.
 */
function eventInWindow(ev: CampusEvent, now: number, end: number): boolean {
  if (!ev.org || isClosedEvent(ev) || ev.admission === "request" || !clubKept(ev, now)) return false;
  const span = spanOf(ev.starts_at, ev.ends_at);
  return span !== null && span.start < end;
}

/**
 * A weekly meeting anyone can walk into this week: open club, day and time
 * set, next start in window. A club whose audience leaves this student out
 * ("Purdue only" to an IU student) is not one they can walk into, so the
 * "Anyone can come." line stays true.
 */
function meetingInWindow(club: ClubListRow, now: number, end: number): number | null {
  if (club.join_policy !== "open" || club.join_state === "audience_blocked") return null;
  const at = nextMeetingAt(club.meeting_day, club.meeting_start_min, now);
  return at !== null && at < end ? at : null;
}

/**
 * A meeting's day in the words the event rows beside it use: "Today",
 * "Tonight" (from 5 PM), "Tomorrow", else the short day ("Thu 10").
 */
export function meetingDayWord(at: number, now: number): string {
  const rel = relativeDay(at, now);
  return rel === "Today" || rel === "Tonight" || rel === "Tomorrow" ? rel : campusShortDay(at);
}

/** "Thu 10 · 7 PM · the Lantern Room" (the place left out when empty). */
export function meetingMeta(day: string, time: string, place: string): string {
  return [day, time, place.trim()].filter((p) => p !== "").join(CLUBS_COPY.sep);
}

function byStart(a: CampusEvent, b: CampusEvent): number {
  return Date.parse(a.starts_at) - Date.parse(b.starts_at) || compareText(a.title, b.title) || compareText(a.id, b.id);
}

function bySoonest(a: WalkInRow, b: WalkInRow): number {
  return Number(!a.fit) - Number(!b.fit) || a.at - b.at || compareClubNames(a.clubName, b.clubName) || compareText(a.clubId, b.clubId);
}

/** The section's model: loading, failed, or the rows (one per club, soonest first). */
export function buildWalkIns(input: WalkInInput): WalkInModel {
  const { events, clubs, relations, now, local, pinned, viewerKinds, kindsOf } = input;
  const window = now > 0 ? walkInWindow(now) : null;
  if (relations.status === "failed") return { status: "failed", window };
  if (!window || relations.status !== "ready" || !events || !clubs) return { status: "loading", window };

  const rowById = new Map(clubs.map((c) => [c.id, c]));
  const fitFor = (orgId: string, org?: unknown): string | null => {
    if (!viewerKinds || viewerKinds.length === 0) return null;
    const looked = kindsOf?.(orgId);
    if (looked !== undefined) return fitOf(viewerKinds, looked);
    const fromRow = rowKindsOf(rowById.get(orgId));
    return fitOf(viewerKinds, fromRow.length > 0 ? fromRow : rowKindsOf(org));
  };
  const open = (orgId: string) => pinned?.has(orgId) || !isTheirs(orgId, relations, rowById.get(orgId), local);

  const soonest = new Map<string, CampusEvent>();
  for (const ev of events) {
    if (!eventInWindow(ev, now, window.end) || !open(ev.org!.id)) continue;
    const seen = soonest.get(ev.org!.id);
    if (!seen || byStart(ev, seen) < 0) soonest.set(ev.org!.id, ev);
  }

  const rows: WalkInRow[] = [];
  for (const [clubId, ev] of soonest) {
    rows.push({ kind: "event", clubId, clubName: ev.org!.name, at: Date.parse(ev.starts_at), ev, fit: fitFor(clubId, ev.org) });
  }
  for (const club of clubs) {
    if (soonest.has(club.id) || !open(club.id)) continue;
    const at = meetingInWindow(club, now, window.end);
    if (at === null) continue;
    const day = meetingDayWord(at, now);
    const time = meetingClock(club.meeting_start_min) ?? "";
    const place = club.meeting_place.trim();
    rows.push({
      kind: "meeting",
      clubId: club.id,
      clubName: club.name,
      at,
      club,
      day,
      time,
      place,
      meta: meetingMeta(day, time, place),
      fit: fitFor(club.id),
    });
  }
  // A club listed twice in the directory would make two meeting rows: keep one.
  const unique = rows.filter((r, i) => rows.findIndex((o) => o.clubId === r.clubId) === i);
  return { status: "ready", window, rows: unique.sort(bySoonest) };
}

/** The first `cap` rows, and how many wait behind "{N} more this week". Opened = no cap. */
export function capWalkIns<T>(rows: readonly T[], opened: boolean, cap: number = WALK_IN_CAP): { shown: T[]; more: number } {
  if (opened || rows.length <= cap) return { shown: [...rows], more: 0 };
  return { shown: rows.slice(0, cap), more: rows.length - cap };
}

/**
 * The "On this week" chip: clubs with an event or a weekly meeting anyone
 * can walk into in the window, whatever the viewer's tie to them (the same
 * rules as the rows, without the follow check). Null while the clock or the
 * events are still loading, so the chip shows the skeleton, never "none".
 */
export function clubsOnThisWeek(
  events: readonly CampusEvent[] | null,
  clubs: readonly ClubListRow[] | null,
  now: number,
): Set<string> | null {
  if (now <= 0 || events === null) return null;
  const ids = new Set<string>();
  const { end } = walkInWindow(now);
  for (const ev of events) if (eventInWindow(ev, now, end)) ids.add(ev.org!.id);
  for (const club of clubs ?? []) if (meetingInWindow(club, now, end) !== null) ids.add(club.id);
  return ids;
}

/**
 * The day under a "Your clubs." tile: each club's next event that hasn't
 * ended ("Thu 10"; an event already under way reads today). Beyond the
 * walk-in window the short day would be ambiguous, so it reads "Dec 24".
 * Members-only events count here: the list only carries them to members.
 */
export function nextEventDays(events: readonly CampusEvent[] | null, now: number): Map<string, string> {
  const out = new Map<string, string>();
  if (!events || now <= 0) return out;
  const { today, end } = walkInWindow(now);
  const soonest = new Map<string, CampusEvent>();
  for (const ev of events) {
    if (!ev.org || !clubKept(ev, now)) continue;
    const seen = soonest.get(ev.org.id);
    if (!seen || byStart(ev, seen) < 0) soonest.set(ev.org.id, ev);
  }
  for (const [orgId, ev] of soonest) {
    const at = Math.max(Date.parse(ev.starts_at), today.start);
    out.set(orgId, at < end ? campusShortDay(at) : (campusDay(at).label.split(", ")[1] ?? campusShortDay(at)));
  }
  return out;
}

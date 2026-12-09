/**
 * All clubs (Clubs tab, direction D, Dec 8 2026): the pure rules behind the
 * A to Z list, its letter headings and index, the three chips, each row's
 * one meta line, and the order of the "Your clubs." tiles. Build spec: the
 * clubs-tab SPEC.md, "All clubs" and "For you" item 2.
 *
 * Rules kept here:
 * - A to Z by name, case-insensitive, in the reader's language order
 *   ("Club 2" before "Club 10"), then id, so two clubs with one name still
 *   sit in the same order on every device.
 * - Names that don't start with a letter (a digit, a mark, an emoji) sit
 *   under "#", after Z, as a phone's contacts do. Accents fold: "École"
 *   sits under E.
 * - The meta line says only what the club published (when and where it
 *   meets, who can join, who it is for) plus a member count the route has
 *   already floored (null under 5). No handle, no follower count.
 *
 * Type imports only (the types file has no runtime code); runtime imports
 * only ./clubs-copy and the import-free meeting-schedule.ts. No React, no
 * fetch, so node:test loads it.
 */

import {
  meetingShort,
  meetingTimeLabel,
  storedMeetingDay,
  storedMeetingPlace,
  storedMeetingStart,
} from "@/lib/orgs/meeting-schedule";
import { CLUBS_COPY } from "./clubs-copy";
import type { OrgDisplayState, OrgRelation } from "@/lib/orgs/join-copy";
import type { JoinState } from "@/lib/orgs/join-state";
import type { ClubInviteRow, ClubListRow, ClubLocal, LocalRelation } from "./types";

/** The chips over the list. */
export type ClubChip = "all" | "week" | "open";

/** The letter index shows only when the list on screen is longer than this. */
export const LETTER_INDEX_AFTER = 30;

// Built once: a Collator is slow to make and the list sorts every render.
const NAME_ORDER = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Code-unit order: the last tie-break, the same answer everywhere. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The heading a club name sits under: "A".."Z", or "#" for anything else. */
export function letterOf(name: string): string {
  const first = Array.from(name.trim())[0] ?? "";
  const plain = first.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
  return /^[A-Z]$/.test(plain) ? plain : CLUBS_COPY.otherLetter;
}

/** Name order: letters before "#", then the collator, then the raw text. */
export function compareClubNames(a: string, b: string): number {
  const la = letterOf(a) === CLUBS_COPY.otherLetter ? 1 : 0;
  const lb = letterOf(b) === CLUBS_COPY.otherLetter ? 1 : 0;
  return la - lb || NAME_ORDER.compare(a.trim(), b.trim()) || compareText(a, b);
}

/** A to Z, ties by id. Returns a new array; the input is never sorted in place. */
export function sortClubs<T extends { id: string; name: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => compareClubNames(a.name, b.name) || compareText(a.id, b.id));
}

export type LetterGroup<T> = { letter: string; rows: T[] };

/** The sorted list cut into its letter headings, in order ("#" last). */
export function groupByLetter<T extends { id: string; name: string }>(rows: readonly T[]): LetterGroup<T>[] {
  const groups: LetterGroup<T>[] = [];
  for (const row of sortClubs(rows)) {
    const letter = letterOf(row.name);
    const last = groups[groups.length - 1];
    if (last && last.letter === letter) last.rows.push(row);
    else groups.push({ letter, rows: [row] });
  }
  return groups;
}

/** True when the list on screen is long enough for the letter index. */
export function showLetterIndex(shownCount: number): boolean {
  return shownCount > LETTER_INDEX_AFTER;
}

/**
 * The chips: "All", "On this week" (the ids walk-ins.ts `clubsOnThisWeek`
 * found), "Open to join" (anyone can join, join_policy "open").
 */
export function filterClubs<T extends ClubListRow>(
  rows: readonly T[],
  chip: ClubChip,
  onThisWeek: ReadonlySet<string>,
): T[] {
  if (chip === "week") return rows.filter((r) => onThisWeek.has(r.id));
  if (chip === "open") return rows.filter((r) => r.join_policy === "open");
  return [...rows];
}

// ── Times ──────────────────────────────────────────────────────────────────
// The clock and day words are meeting-schedule.ts's (one rule for the club
// page, the Edit page and this tab).

/** Minutes after midnight as a 12-hour clock: "7 PM", "7:30 PM", "12 PM" (noon), "12 AM"; null when it isn't one. */
export function meetingClock(startMin: number | null | undefined): string | null {
  const s = storedMeetingStart(startMin);
  return s === null ? null : meetingTimeLabel(s);
}

// ── A row's meta line ──────────────────────────────────────────────────────

/** "Thu 7 PM", "Thu" (a day with no time), or null with no day. */
export function meetsShort(row: Pick<ClubListRow, "meeting_day" | "meeting_start_min">): string | null {
  return meetingShort(row.meeting_day, row.meeting_start_min);
}

/**
 * The one line under a club's name, parts joined " · ":
 * 1. "Meets Thu 7 PM" when the club set a day, else "Meets " + its own
 *    words when it wrote some, else who can join ("Open to join").
 * 2. Who can join, when not open and not already said ("By request").
 * 3. Who it is for, when narrowed ("IU only").
 * 4. Members, only when the row carries a number (the route sends null
 *    under 5 to anyone outside the club): "34 members".
 */
export function clubMetaLine(row: ClubListRow): string {
  const policy = CLUBS_COPY.policy[row.join_policy] ?? null;
  const parts: string[] = [];
  const structured = meetsShort(row);
  const freeText = typeof row.meeting_time === "string" ? row.meeting_time.trim() : "";
  if (structured) parts.push(CLUBS_COPY.meets(structured));
  else if (freeText) parts.push(CLUBS_COPY.meets(freeText));
  else if (policy) parts.push(policy);
  const policySaid = !structured && !freeText;
  if (!policySaid && policy && row.join_policy !== "open") parts.push(policy);
  if (row.audience === "iu" || row.audience === "purdue") parts.push(CLUBS_COPY.audience[row.audience]);
  if (typeof row.member_count === "number" && Number.isFinite(row.member_count)) {
    parts.push(CLUBS_COPY.members(row.member_count));
  }
  return parts.join(CLUBS_COPY.sep);
}

// ── Your clubs (the tiles) ─────────────────────────────────────────────────

/** Is this row a club the viewer is in? A tap here (`local`) wins over the row. */
function memberOf(row: ClubListRow, local: LocalRelation | undefined): boolean {
  if (local !== undefined) return local === "member";
  return row.role != null || row.join_state === "member";
}

/**
 * The "Your clubs." tiles: clubs the viewer is in first, then clubs they
 * follow, A to Z inside each. Starts from the following list; a club this
 * tab just joined or followed (`local`) that the list doesn't carry yet comes
 * from `directory`; one this tab just left or unfollowed ("none") goes.
 * Null while the following list is loading.
 */
export function yourClubs(
  following: readonly ClubListRow[] | null,
  directory: readonly ClubListRow[] | null,
  local?: (orgId: string) => LocalRelation | undefined,
): ClubListRow[] | null {
  if (!following) return null;
  const seen = new Set<string>();
  const kept: ClubListRow[] = [];
  for (const row of [...following, ...(directory ?? [])]) {
    if (seen.has(row.id)) continue;
    const l = local?.(row.id);
    const fromFollowing = following.includes(row);
    const tied = l !== undefined ? l !== "none" : fromFollowing;
    if (!tied) continue;
    seen.add(row.id);
    kept.push(row);
  }
  const members = kept.filter((r) => memberOf(r, local?.(r.id)));
  const follows = kept.filter((r) => !memberOf(r, local?.(r.id)));
  return [...sortClubs(members), ...sortClubs(follows)];
}

// ── Reading the lists ──────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The rows of an `/api/orgs` list answer, or null when it isn't a list. A
 * row without a string id, handle and name is dropped. The meeting fields
 * are filled in when an older answer lacks them (null / ''), and a start
 * time without a day is dropped, so every row reads the same way.
 */
export function clubRowsFrom(raw: unknown): ClubListRow[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: ClubListRow[] = [];
  for (const r of raw) {
    if (!isRecord(r) || typeof r.id !== "string" || typeof r.handle !== "string" || typeof r.name !== "string") continue;
    const day = storedMeetingDay(r.meeting_day);
    rows.push({
      ...(r as unknown as ClubListRow),
      member_count: typeof r.member_count === "number" ? r.member_count : null,
      meeting_time: typeof r.meeting_time === "string" ? r.meeting_time : "",
      meeting_day: day,
      meeting_start_min: day === null ? null : storedMeetingStart(r.meeting_start_min),
      meeting_place: storedMeetingPlace(r.meeting_place),
    });
  }
  return rows;
}

// ── A row's standing (what its controls show) ──────────────────────────────
// Carried over from the old phone Orgs pane (CampusMobile `orgRelationFor`,
// `inviteRelationFor`, `acceptableInviteRows`), so no join rule is new.

/** The tab's fresher answer as the three-way relation walk-ins and the tiles read. */
export function localRelationOf(local: ClubLocal | undefined): LocalRelation | undefined {
  if (!local) return undefined;
  if (local.state === "member") return "member";
  return local.following ? "follow" : "none";
}

/**
 * One list row's standing, a tap here laid over it. A member always
 * follows (the join trigger); a local answer without a role keeps the row's.
 */
export function clubRelationFor(row: ClubListRow, local?: ClubLocal): OrgRelation {
  const state: OrgDisplayState = local ? local.state : row.join_state;
  const following =
    state === "member" || (local ? local.following : row.role != null || row.org_follow_state === "following");
  return {
    handle: row.handle,
    orgName: row.name,
    state,
    following,
    role: local?.role ?? row.role ?? null,
    reason: row.join_reason ?? null,
    audience: row.audience,
    joinPolicy: row.join_policy,
  };
}

/** An invite inbox row's standing: "invited" until a tap here answers. It carries no join policy. */
export function inviteRelationFor(row: ClubInviteRow, local?: ClubLocal): OrgRelation {
  const state: OrgDisplayState = local ? local.state : "invited";
  return {
    handle: row.org.handle,
    orgName: row.org.name ?? row.org.handle,
    state,
    following: state === "member" || (local?.following ?? false),
    role: local?.role ?? null,
    reason: null,
    audience: row.org.audience,
    joinPolicy: null,
  };
}

/** What `orgJoinState` ranks above a live invite (join-state.ts steps 1-4). */
const OUTRANKS_INVITE: ReadonlySet<JoinState> = new Set<JoinState>(["member", "hidden", "unverified", "audience_blocked"]);

/**
 * The invites that still get their own Accept row: a list row that says the
 * viewer is a member, unverified, or outside the club's audience means the
 * join route would refuse the invite, so that row stands instead.
 */
export function acceptableInvites(
  invites: readonly ClubInviteRow[],
  directory: readonly ClubListRow[] | null,
  following: readonly ClubListRow[] | null,
): ClubInviteRow[] {
  const outranked = new Set(
    [...(directory ?? []), ...(following ?? [])].filter((o) => OUTRANKS_INVITE.has(o.join_state)).map((o) => o.id),
  );
  return invites.filter((r) => !outranked.has(r.org.id));
}

/**
 * While visiting another campus, only that campus's clubs: following rows by
 * their campus (or, without a campus id, by the directory on screen), and
 * invites whose club is in the directory or in that following list.
 * At home (`campusId` null and `visiting` false) both lists pass untouched.
 */
export function narrowToCampus(
  visiting: boolean,
  campusId: string | null,
  directory: readonly ClubListRow[] | null,
  following: readonly ClubListRow[] | null,
  invites: readonly ClubInviteRow[] | null,
): { following: ClubListRow[] | null; invites: ClubInviteRow[] | null } {
  if (!visiting) return { following: following ? [...following] : null, invites: invites ? [...invites] : null };
  const dirIds = new Set((directory ?? []).map((o) => o.id));
  const here = following
    ? following.filter((o) => (campusId ? o.campus_id === campusId : dirIds.has(o.id)))
    : null;
  const hereIds = new Set([...dirIds, ...(here ?? []).map((o) => o.id)]);
  return { following: here, invites: invites ? invites.filter((r) => hereIds.has(r.org.id)) : null };
}

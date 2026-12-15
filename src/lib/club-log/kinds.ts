/**
 * The Club log's kinds and the shape of each kind's `detail` (Dec 7, 2026;
 * migration 20261207120000_club_log.sql, design ROUND4.md).
 *
 * PURE: no runtime imports, so node:test, the server and a client screen can
 * all load it. The kind list here and the CHECK in the migration must say the
 * same thing (kinds.test.ts reads the migration and compares).
 *
 * WHAT `detail` MAY HOLD: club content only. An event's title (a snapshot, so
 * a cancelled event's line still reads), an event's was/now time or place,
 * which parts of the club's page changed, and the title an officer gave a
 * member. NEVER the words of an update sent to the people going. NEVER the
 * words of a post or a Board message: those are read live by
 * `subject_id` when the log is shown (read.ts). The database refuses any other
 * key (club_log_detail_check2).
 */

export const CLUB_LOG_KINDS = [
  // Posts
  "post_posted",
  "post_edited",
  "post_deleted",
  // Events
  "event_posted",
  "event_changed",
  "event_cancelled",
  "checkin_started",
  "checkin_marked",
  // Updates to the people going (Dec 14, 2026)
  "event_update_sent",
  "event_update_removed",
  // The Board
  "board_posted",
  "board_removed",
  // People
  "people_let_in",
  "officer_made",
  "title_changed",
  "member_removed",
  "follower_removed",
  // Written by the database when an officer takes the club over (org_handover_accept)
  "owner_changed",
  // The page
  "page_changed",
] as const;

export type ClubLogKind = (typeof CLUB_LOG_KINDS)[number];

const KIND_SET: ReadonlySet<string> = new Set(CLUB_LOG_KINDS);

export function isClubLogKind(value: unknown): value is ClubLogKind {
  return typeof value === "string" && KIND_SET.has(value);
}

/** The keys the database allows in `detail` (club_log_detail_check2). */
export const DETAIL_KEYS = ["title", "time", "place", "fields", "ended"] as const;

/** An event's start and end as ISO strings (ends_at may be null). */
export type EventWhen = { starts_at: string | null; ends_at: string | null };

/** The four parts of a club's page a line can name. */
export const PAGE_FIELDS = ["name", "picture", "words", "join"] as const;
export type PageField = (typeof PAGE_FIELDS)[number];

/**
 * Which part of the page each `orgs` column belongs to, for the settings
 * route: pass the columns that actually changed to `pageFieldsFor`.
 */
const PAGE_FIELD_OF_COLUMN: Readonly<Record<string, PageField>> = {
  name: "name",
  logo_url: "picture",
  banner_url: "picture",
  backdrop_preset: "picture",
  description: "words",
  philanthropy: "words",
  links: "words",
  meeting_time: "words",
  join_policy: "join",
  audience: "join",
};

/** The page fields touched by these changed `orgs` columns, in PAGE_FIELDS order. */
export function pageFieldsFor(changedColumns: readonly string[]): PageField[] {
  const hit = new Set<PageField>();
  for (const c of changedColumns) {
    const f = PAGE_FIELD_OF_COLUMN[c];
    if (f) hit.add(f);
  }
  return PAGE_FIELDS.filter((f) => hit.has(f));
}

/** What `detail` holds, per kind. `{}` = nothing. */
export type ClubLogDetail = {
  post_posted: Record<string, never>;
  post_edited: Record<string, never>;
  post_deleted: Record<string, never>;
  event_posted: { title?: string };
  /** Either or both of time and place; a line needs at least one. */
  event_changed: {
    title?: string;
    time?: { was: EventWhen; now: EventWhen };
    place?: { was: string | null; now: string | null };
  };
  /** `ended: true` when the event had already ended (removed, not cancelled). */
  event_cancelled: { title?: string; ended?: boolean };
  checkin_started: { title?: string };
  checkin_marked: { title?: string };
  /** The event's title, never the update's words. */
  event_update_sent: { title?: string };
  event_update_removed: { title?: string };
  board_posted: Record<string, never>;
  board_removed: Record<string, never>;
  people_let_in: Record<string, never>;
  /** The title they were given at the same time, if any. */
  officer_made: { title?: string | null };
  /** The new title; null = the title was taken off. */
  title_changed: { title: string | null };
  member_removed: Record<string, never>;
  follower_removed: Record<string, never>;
  owner_changed: Record<string, never>;
  page_changed: { fields: PageField[] };
};

/** Kinds whose lines carry a count ("let 3 people join", "marked 4 people as here"). */
export const COUNTED_KINDS: ReadonlySet<ClubLogKind> = new Set<ClubLogKind>(["people_let_in", "checkin_marked"]);

/** Kinds whose subject_id is a post (words read live from posts). */
export const POST_KINDS: ReadonlySet<ClubLogKind> = new Set<ClubLogKind>(["post_posted", "post_edited", "post_deleted"]);

/** Kinds whose target_user_id names a person. */
export const TARGET_KINDS: ReadonlySet<ClubLogKind> = new Set<ClubLogKind>([
  "officer_made",
  "title_changed",
  "member_removed",
  "follower_removed",
  "owner_changed",
]);

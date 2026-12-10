import type { JoinPolicy, OrgAudience } from "@/lib/orgs/join-state";

/** The club as the club page draws it (page.tsx shapes it on the server). */
export type ClubPageOrg = {
  id: string;
  handle: string;
  name: string;
  description: string;
  logo_url: string | null;
  banner_url: string | null;
  join_policy: JoinPolicy;
  audience: OrgAudience;
  hidden: boolean;
  campus_id: string | null;
  verified: boolean;
  backdrop_preset: string;
  links: Array<{ label: string; url: string }> | null;
  philanthropy: string;
  /** The club's kinds (1 or 2 known ids, Dec 10, 2026); public. Empty when none. */
  tags: string[];
  /** "Thursdays · 7 PM, the Lantern Room"; "" when unset or the column is missing. */
  meeting_time: string;
  /** The weekly meeting's day, 0 = Sunday .. 6 = Saturday; null when unset or the column is missing. */
  meeting_day: number | null;
  /** Its start, minutes after midnight in campus wall time; null when unset (never without a day). */
  meeting_start_min: number | null;
  /** Where, in the club's words ("the Lantern Room"); "" when unset or the column is missing. */
  meeting_place: string;
  last_activity_at: string | null;
  /**
   * Null when the count read failed: omitted, never rendered as 0 (C27).
   * Also null below 5 for anyone outside the club (`publicMemberCount`,
   * counts public from 5 up); members see the exact number.
   */
  member_count: number | null;
  /**
   * The count this viewer may see (`headerCount`): exact for the owner and
   * officers, null below 5 for everyone else, null when the read failed.
   */
  follower_count: number | null;
  dormant: boolean;
};

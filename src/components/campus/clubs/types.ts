/**
 * The Clubs tab's data shapes (direction D, Dec 8 2026): one row of the
 * club lists, one row of the invite inbox, and what a row's control reports
 * up. Build spec: the clubs-tab SPEC.md, "Shared component API".
 *
 * `ClubListRow` is ONE row of `GET /api/orgs?filter=discover|following`
 * (app/api/orgs/route.ts `toListRow`), the same shape for both lists, now
 * with the club's own meeting fields. It replaces the two private copies the
 * old tab kept (`Org` in CampusMobile, `DiscoverOrg` in campus-home).
 *
 * Deliberately NOT typed: `follower_count`. The route still sends it (for
 * officers' own surfaces), but this tab shows no follower counts, so a
 * component here can't print one by accident.
 *
 * Types only: no runtime code, so the pure modules and their node:test
 * files can import it freely.
 */

import type { BackdropKey } from "@/lib/orgs/backdrops";
import type { OrgControlChange, OrgDisplayState } from "@/lib/orgs/join-copy";
import type { JoinPolicy, JoinState, OrgAudience, OrgRole } from "@/lib/orgs/join-state";

export type { ClubRelations } from "@/components/campus/events/for-you-view";

/** One row of `GET /api/orgs?filter=discover|following`. */
export type ClubListRow = {
  id: string;
  handle: string;
  name: string;
  description?: string | null;
  /** Already proxied by the route (never proxy it again). */
  logo_url: string | null;
  banner_url?: string | null;
  backdrop_preset?: BackdropKey;
  verified?: boolean;
  dormant?: boolean;
  /** The club's campus: following is never campus-scoped, so a visit narrows by it. */
  campus_id?: string | null;
  /**
   * Members, from `publicMemberCount`: null under 5 for anyone outside the
   * club, and null when the count couldn't be read. Never shown as "0".
   */
  member_count: number | null;
  join_policy: JoinPolicy;
  audience: OrgAudience;
  /** The viewer's role in the club, null when not a member. */
  role: OrgRole | null;
  join_state: JoinState;
  join_reason: "policy" | "visiting" | null;
  pending_invite: { id: string; expires_at: string; invited_by_name: string | null } | null;
  pending_request?: boolean;
  org_follow_state?: "following" | "not_following";
  links?: Array<{ label: string; url: string }>;
  philanthropy?: string;

  // When the club says it meets: the same public text its club page shows.
  /** The club's own free line ("Thursdays after class"), '' for none. */
  meeting_time: string;
  /** 0 Sunday .. 6 Saturday, null when the club hasn't set a day. */
  meeting_day: number | null;
  /** Minutes after campus midnight (0..1439), null without a day. */
  meeting_start_min: number | null;
  /** Where it meets ("the Lantern Room"), '' for none. */
  meeting_place: string;
};

/** One row of `GET /api/me/org-invites`. `logo_url` is the RAW stored key: proxy it once. */
export type ClubInviteRow = {
  id: string;
  created_at: string;
  expires_at: string;
  org: {
    id: string;
    handle: string;
    name: string | null;
    logo_url: string | null;
    verified: boolean;
    audience: OrgAudience;
  };
  invited_by: { name: string } | null;
};

/**
 * A row's control answered (the same facts OrgJoinControl reports today):
 * which club, its state when tapped, and the server's answer.
 */
export type OrgChange = {
  orgId: string;
  prevState: OrgDisplayState;
  next: OrgControlChange;
};

/**
 * The tab's own fresher answer for one club, from a tap here. It wins over
 * the lists until they reload: "member" (joined), "follow" (follows, not a
 * member), "none" (neither). Undefined = no tap, trust the lists.
 */
export type LocalRelation = "member" | "follow" | "none";

/**
 * The tab's own last answer for one club, from a control's tap (the
 * OrgControlChange it reported). It wins over the lists until they reload.
 */
export type ClubLocal = {
  state: OrgDisplayState;
  following: boolean;
  role: OrgRole | null;
};

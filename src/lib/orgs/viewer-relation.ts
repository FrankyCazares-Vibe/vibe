import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadViewerFollow } from "@/lib/orgs/following";
import type { OrgRelation } from "@/lib/orgs/join-copy";
import { orgJoinState, type JoinPolicy, type OrgAudience } from "@/lib/orgs/join-state";
import { loadViewerOrgContext } from "@/lib/orgs/membership";

/**
 * The viewer's standing with the club that hosts an event, for the door's
 * checked-in screen (D4, Dec 12, 2026): the Follow it offers there.
 *
 * The same decision the club page makes (src/app/orgs/[handle]/page.tsx):
 * `loadViewerOrgContext` + `loadViewerFollow` + `orgJoinState`, all through
 * the service role, so a Follow can never be offered where the club page
 * wouldn't show one.
 *
 * `relation` is null when:
 *   - the membership read failed (a member must never be shown the door);
 *   - the decision is `not_found` or `hidden` (nothing to follow);
 *   - the viewer is a member (members follow already and can't unfollow).
 * It is returned even when they already follow: the landing decides once,
 * on first render, whether to offer it, so after the tap it stays and reads
 * "Following".
 *
 * `inClub` is the membership answer the officers line needs (D9): true for
 * a member, false for someone outside, null when the read failed.
 */

export type CheckinFollowOrg = {
  id: string;
  name: string | null;
  handle: string;
  join_policy: JoinPolicy;
  audience: OrgAudience;
  hidden_at: string | null;
  campus_id: string | null;
};

export type CheckinFollow = { relation: OrgRelation | null; inClub: boolean | null };

export async function loadCheckinFollow(
  service: SupabaseClient,
  org: CheckinFollowOrg,
  userId: string,
): Promise<CheckinFollow> {
  const [ctx, followRes] = await Promise.all([
    loadViewerOrgContext(service, org.id, userId),
    loadViewerFollow(service, org.id, userId),
  ]);
  if (!ctx || !ctx.ok) return { relation: null, inClub: null };
  if (ctx.role) return { relation: null, inClub: true };

  const decision = orgJoinState({
    org: {
      join_policy: org.join_policy,
      audience: org.audience,
      hidden_at: org.hidden_at,
      campus_id: org.campus_id,
    },
    viewer: ctx.viewer,
    role: ctx.role,
    pendingInvite: ctx.pendingInvite,
    pendingRequest: ctx.pendingRequest,
    removed: ctx.removed,
    declinedAt: ctx.declinedAt,
  });
  if (decision.state === "not_found" || decision.state === "hidden") {
    return { relation: null, inClub: false };
  }

  return {
    relation: {
      handle: org.handle,
      orgName: org.name || org.handle,
      state: decision.state,
      // A failed follow read offers Follow, as the club page does: POST
      // /follow is idempotent (`already: true`).
      following: followRes.ok && followRes.row !== null,
      role: null,
      reason: decision.reason ?? null,
      audience: org.audience,
      joinPolicy: org.join_policy,
      askAgainAt: decision.askAgainAt ?? null,
    },
    inClub: false,
  };
}

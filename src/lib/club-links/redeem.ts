import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { allowedCampusId, isSchoolSystem, legacyLabel } from "@/lib/iu/campuses";
import { audienceAllows, type OrgAudience } from "@/lib/orgs/join-state";
import { admitMember, loadViewerOrgContext } from "@/lib/orgs/membership";
import { loadOrgBlocks } from "@/lib/orgs/org-blocks";

import {
  clubLinkState,
  dismissMembersLink,
  findClubLinkById,
  pendingClubLink,
  recordMembersLinkJoin,
  redeemSetupLink,
  releaseSetupLinkPlace,
  type ClubLinkRow,
} from "./store";

/**
 * What a club link does for a signed-in account (the club's view, wave 1):
 * a setup link makes its club with them as owner; a members' link makes them
 * a member. Only ever after the person taps: POST /api/club-links/redeem,
 * from the link page's button or the welcome page's (/c/welcome).
 *
 * The CALLER has already checked the account can publish (Terms, Vibe
 * access, no restriction): that is `requireCanPublish`. This file checks the
 * link and the club.
 */

export type RedeemOutcome =
  | { ok: true; kind: "setup"; handle: string; already: boolean }
  | { ok: true; kind: "members"; handle: string; already: boolean }
  | { ok: false; status: number; code: RedeemRefusal; message: string };

export type RedeemRefusal =
  | "link_used"
  | "link_expired"
  | "link_off"
  | "link_in_use"
  | "handle_taken"
  | "campus_required"
  | "audience"
  | "join_unavailable"
  | "failed";

const COPY: Record<RedeemRefusal, string> = {
  link_used: "That setup link has already been used. Ask Vibe for a new one.",
  link_expired: "That link has ended. Ask whoever shared it for a new one.",
  link_off: "That link has been turned off. Ask the club for a new one.",
  link_in_use: "Someone else is signing up with that setup link right now. Ask Vibe for a new one if it wasn't you.",
  handle_taken: "That club's name is taken on Vibe. Ask Vibe for a new setup link.",
  campus_required: "Pick your campus in your profile first, then open the link again.",
  audience: "This club is open to students of the other university only.",
  join_unavailable: "You can't join this club through this link. Ask an officer.",
  failed: "Something went wrong. Try again in a minute.",
};

function refuse(status: number, code: RedeemRefusal): RedeemOutcome {
  return { ok: false, status, code, message: COPY[code] };
}

/** The link page's words for a link that no longer works. */
export function redeemRefusalCopy(code: RedeemRefusal): string {
  return COPY[code];
}

/**
 * Whether a members' link can still bring people into its club: the club is
 * there, not hidden, and checked by Vibe. Join refuses any other club, the
 * link page reads its link as turned off (loadClubLinkView), and the
 * question after sign-up isn't shown for it (loadClubLinkQuestion).
 */
function clubTakesLinkMembers(org: { hidden_at?: unknown; verified?: unknown }): boolean {
  return !org.hidden_at && org.verified === true;
}

export async function redeemClubLink(
  service: SupabaseClient,
  link: ClubLinkRow,
  userId: string,
  /** Only for the link waiting for this account (the welcome page): its sign-up took a place on the link before it ended. */
  opts: { claimed?: boolean } = {},
): Promise<RedeemOutcome> {
  return link.kind === "setup" ? redeemSetup(service, link, userId) : joinThroughLink(service, link, userId, opts);
}

async function redeemSetup(service: SupabaseClient, link: ClubLinkRow, userId: string): Promise<RedeemOutcome> {
  // The founder's own link may already have made this person's club (a
  // second tap, a second device): the database answers `already`.
  const { data: viewer, error } = await service
    .from("users")
    .select("school_system, campus_id")
    .eq("id", userId)
    .maybeSingle();
  if (error || !viewer) {
    if (error) console.error("[club-links] redeem setup viewer", error.message);
    return refuse(500, "failed");
  }
  const system = isSchoolSystem(viewer.school_system) ? viewer.school_system : null;
  const campusId = allowedCampusId(viewer.campus_id, system);
  if (!campusId) return refuse(400, "campus_required");

  const result = await redeemSetupLink(service, {
    linkId: link.id,
    userId,
    campusId,
    school: legacyLabel(campusId, system),
  });
  if (result.ok) {
    // The club starts unchecked (20261202120000): nothing is verified here,
    // so nothing goes in the moderators' log. A founder checks the club and
    // taps Verify club in Admin, which logs who did it and when.
    return { ok: true, kind: "setup", handle: result.handle, already: result.already };
  }
  switch (result.reason) {
    case "used":
      return refuse(409, "link_used");
    case "expired":
      return refuse(410, "link_expired");
    case "off":
    case "invalid":
      return refuse(410, "link_off");
    case "in_use":
      return refuse(409, "link_in_use");
    case "handle_taken":
      return refuse(409, "handle_taken");
    default:
      return refuse(500, "failed");
  }
}

async function joinThroughLink(
  service: SupabaseClient,
  link: ClubLinkRow,
  userId: string,
  opts: { claimed?: boolean },
): Promise<RedeemOutcome> {
  if (!link.org_id) return refuse(410, "link_off");
  const { data: org, error } = await service
    .from("orgs")
    .select("id, handle, verified, hidden_at, audience")
    .eq("id", link.org_id)
    .maybeSingle();
  if (error) {
    console.error("[club-links] join org", error.message);
    return refuse(500, "failed");
  }
  if (!org || !clubTakesLinkMembers(org)) return refuse(410, "link_off");

  const ctx = await loadViewerOrgContext(service, org.id, userId);
  if (!ctx.ok) return refuse(500, "failed");
  if (ctx.role) return { ok: true, kind: "members", handle: org.handle, already: true };

  // The link must still work: off, or past its end, unless this person's
  // sign-up came through it in time (they were promised the question).
  const state = clubLinkState(link);
  if (state === "off") return refuse(410, "link_off");
  if (state === "expired" && !opts.claimed) return refuse(410, "link_expired");

  if (ctx.viewer.school_system === null) return refuse(403, "failed");
  if (!audienceAllows(org.audience as OrgAudience, ctx.viewer.school_system)) return refuse(403, "audience");
  // An officer removed them, or an officer blocked them: a shared link
  // doesn't undo that. The words never name a block.
  if (ctx.removed) return refuse(403, "join_unavailable");
  const blocks = await loadOrgBlocks(service, org.id, userId);
  if (!blocks.ok) return refuse(500, "failed");
  if (blocks.blockedByOfficer) return refuse(403, "join_unavailable");

  // The officers shared the link: it admits like an invite, whatever the
  // club's join policy and wherever the person's campus is.
  const admitted = await admitMember(service, { orgId: org.id, userId, actorId: userId, via: "invite" });
  if (!admitted.ok) return refuse(500, "failed");
  await recordMembersLinkJoin(service, link.id, userId);
  return { ok: true, kind: "members", handle: org.handle, already: admitted.already };
}

/**
 * The no to the question after sign-up. A members' link: "Not now", and it
 * isn't asked again (best effort). A setup link: "Not me", and this
 * account's place on the link goes, so the person it was made for can still
 * use it (whoever signed up with an address first may not be the person
 * holding it now); a second give-back on the same link turns it off
 * (SETUP_LINK_MAX_GIVE_BACKS). False only when that place couldn't be given
 * back: the page says so and the person can tap again.
 */
export async function declineClubLink(service: SupabaseClient, link: ClubLinkRow, userId: string): Promise<boolean> {
  if (link.kind === "members") {
    await dismissMembersLink(service, link.id, userId);
    return true;
  }
  return (await releaseSetupLinkPlace(service, link.id, userId)) !== "failed";
}

/** The page that asks about a link waiting for a new account, "Set up <club>?" or "Join <club>?", and shows a refusal. */
export const CLUB_LINK_WELCOME_PATH = "/c/welcome";

/** Where an owner's club setup list lives. */
export function clubSetupPath(handle: string): string {
  return `/orgs/${encodeURIComponent(handle)}/setup`;
}

/**
 * Where a sign-up goes when onboarding finishes, if a club link let it in:
 * the welcome page, which asks "Set up <club>?" (a setup link) or "Join
 * <club>?" (a members' link). It keeps asking, after each sign-in and when
 * they open the link, until they answer, for up to 30 days from the sign-up
 * (clubLinkQuestionPath). Null when no question would show (the usual next
 * page then). Never throws: a failure here must not cost the person their
 * finished onboarding.
 *
 * Nothing is made or joined here, for any account (Privacy Policy, section
 * 11): the club is made or joined only when the person taps Make me the
 * owner or Join. Until they answer, the place their sign-up took on the link
 * stays held for the account, so the tap still works if the link has filled
 * or ended since. Not me gives a setup link's place back; Not now only stops
 * the question (declineClubLink).
 */
export async function clubLinkNextAfterOnboarding(
  service: SupabaseClient,
  userId: string,
): Promise<string | null> {
  return clubLinkQuestionPath(service, userId);
}

/** The question the welcome page shows: the link, and its club's row once the club exists. */
export type ClubLinkQuestion = {
  link: ClubLinkRow;
  org: { name: string; handle: string; logo_url: string | null; verified: unknown; hidden_at: string | null } | null;
};

/**
 * The question /c/welcome shows this account, or null when it shows none
 * (the page then sends the person to Campus). The one place that decides,
 * so the page and every way back to it (clubLinkQuestionPath) agree.
 *
 * Shown for the link club_link_pending names (the sign-up came through it in
 * the last 30 days, and the account has tapped neither answer), when:
 * - the link is still there;
 * - a setup link: its club isn't made yet, or that club isn't hidden;
 * - a members' link: its club is there, not hidden and checked by Vibe
 *   (clubTakesLinkMembers), the same rule Join uses. While it isn't, the
 *   question waits (the place stays held) and comes back if the club does.
 *
 * With `linkId`, only when that link is the one waiting. Reads only.
 */
export async function loadClubLinkQuestion(
  service: SupabaseClient,
  userId: string,
  opts: { linkId?: string } = {},
): Promise<ClubLinkQuestion | null> {
  const pending = await pendingClubLink(service, userId);
  if (!pending) return null;
  if (opts.linkId !== undefined && pending.linkId !== opts.linkId) return null;
  const link = await findClubLinkById(service, pending.linkId);
  if (!link) return null;
  if (!link.org_id) return link.kind === "setup" ? { link, org: null } : null;

  const { data: org, error } = await service
    .from("orgs")
    .select("name, handle, logo_url, verified, hidden_at")
    .eq("id", link.org_id)
    .maybeSingle();
  if (error) console.error("[club-links] question club", error.message);
  if (!org || org.hidden_at) return null;
  if (link.kind === "members" && !clubTakesLinkMembers(org)) return null;
  return { link, org: org as NonNullable<ClubLinkQuestion["org"]> };
}

/**
 * The welcome page while it would show this account a club link's question
 * (loadClubLinkQuestion), else null and the person lands where they
 * normally would. With `linkId`, only when that link is the one waiting.
 *
 * Three places send the person back to the question this way, so walking
 * away from it never loses the place their sign-up took: the end of
 * onboarding, the link's own page opened signed in (even after the link has
 * ended or filled), and the page after each sign-in. It is asked until it's
 * answered, for up to 30 days from the sign-up. Each only shows the
 * question: nothing is made or joined until they tap. Never throws.
 */
export async function clubLinkQuestionPath(
  service: SupabaseClient,
  userId: string,
  opts: { linkId?: string } = {},
): Promise<string | null> {
  try {
    return (await loadClubLinkQuestion(service, userId, opts)) ? CLUB_LINK_WELCOME_PATH : null;
  } catch (e) {
    console.error("[club-links] question waiting", e);
    return null;
  }
}

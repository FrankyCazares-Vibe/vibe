import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logModerationAction } from "@/lib/auth/require-platform-admin";
import { atSigninIdDomain } from "@/lib/auth/signin-id";
import { allowedCampusId, isSchoolSystem, legacyLabel } from "@/lib/iu/campuses";
import { audienceAllows, type OrgAudience } from "@/lib/orgs/join-state";
import { admitMember, loadViewerOrgContext } from "@/lib/orgs/membership";
import { requireCanPublish } from "@/lib/moderation/access";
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
 * a member. Shared by POST /api/club-links/redeem (the link page's button)
 * and POST /api/me/onboarding-complete (a sign-up the link let in).
 *
 * The CALLER has already checked the account can publish (Terms, a verified
 * school email, no restriction): that is `requireCanPublish`. This file checks
 * the link and the club.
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

export async function redeemClubLink(
  service: SupabaseClient,
  link: ClubLinkRow,
  userId: string,
  /** Only from the onboarding path: the gate let this account in through the link before it ended. */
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
    // The club is checked because a founder said so when making the link:
    // verification is a public claim, so it goes in the moderators' log
    // under that founder, as the Verify button's does.
    if (!result.already && link.checked && link.created_by) {
      await logModerationAction(service, {
        actorId: link.created_by,
        action: "org_verify",
        targetType: "org",
        targetId: result.orgId,
        meta: { handle: result.handle, via: "setup_link" },
      });
    }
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
  if (!org || org.hidden_at || !org.verified) return refuse(410, "link_off");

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
 * Where a sign-up goes when onboarding finishes, if a club link let it in.
 * Null when no link is waiting (the usual next page then). Never throws: a
 * failure here must not cost the person their finished onboarding.
 *
 * An account made by the quick start (POST /api/auth/start) took its place
 * on the link itself, in the step that made it, never by an email: the
 * person who opened the link is the person here. Its link is done for it
 * now, the same way the link page's button does it, and it goes straight
 * to the club (a members' link) or its setup list (a setup link). If that
 * can't be done, the welcome page asks, and shows why when they tap.
 *
 * Any other account is asked once on the welcome page, "Set up <club>?" or
 * "Join <club>?", and nothing is done on its own (sign-up pre-registration
 * fix, Oct 21): its place belongs to the ADDRESS that signed up through the
 * link, and whoever signed an address up first may not be the person who
 * now holds it.
 */
export async function clubLinkNextAfterOnboarding(
  service: SupabaseClient,
  userId: string,
): Promise<string | null> {
  try {
    const pending = await pendingClubLink(service, userId);
    if (!pending) return null;
    return (await finishOwnClubLink(service, pending.linkId, userId)) ?? CLUB_LINK_WELCOME_PATH;
  } catch (e) {
    console.error("[club-links] after onboarding", e);
    return null;
  }
}

/**
 * The link an account made by the quick start is waiting on, done: the club
 * made (setup) or joined (members). The page to go to, or null when the
 * account wasn't made that way or the link can't be done (the welcome page
 * then asks). Checks what the link page's button checks first: Terms, Vibe
 * access and no restriction (`requireCanPublish`).
 */
async function finishOwnClubLink(service: SupabaseClient, linkId: string, userId: string): Promise<string | null> {
  const { data: row, error } = await service.from("users").select("email").eq("id", userId).maybeSingle();
  if (error || !atSigninIdDomain(row?.email)) return null;
  if (await requireCanPublish(userId)) return null;
  const link = await findClubLinkById(service, linkId);
  if (!link) return null;
  const outcome = await redeemClubLink(service, link, userId, { claimed: true });
  if (!outcome.ok) return null;
  return outcome.kind === "setup" ? clubSetupPath(outcome.handle) : `/orgs/${encodeURIComponent(outcome.handle)}`;
}

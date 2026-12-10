import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { KineticWordmark } from "@/components/brand/KineticWordmark";
import { enforceCampusAccess } from "@/lib/auth/campus-access";
import { loadClubLinkQuestion } from "@/lib/club-links/redeem";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

import { ClubLinkAction } from "../club-link-action";
import { ClubTile, CheckedBadge } from "../club-link-parts";
import { clubHasSeal, clubInitials } from "../club-link-view";
import { setupConfirmFirst } from "../confirm-first";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your club · Vibe", robots: { index: false, follow: false } };

/**
 * Where a sign-up a club link let in lands when onboarding finishes (POST
 * /api/me/onboarding-complete), and again until it's answered, for up to 30
 * days from the sign-up: after each sign-in, and when the account opens the
 * link itself (clubLinkQuestionPath). "Set up <club>?" with Make me the
 * owner and Not me (a setup link), or "Join <club>?" with Join and Not now
 * (a members' link). Asked, never done for them (Privacy Policy, section
 * 11): nothing is made or joined until they tap. Until then the place their
 * sign-up took on the link stays held for the account (the quick start holds
 * it for the account itself), so the tap works even if the link has filled
 * or ended since. Not me gives that place back, so the person the link was
 * made for can still use it (a second give-back turns the link off); Not now
 * only stops the question. Both no's go to Campus, with the first-run tour.
 * A refusal comes back in the route's own words. No question to show
 * (loadClubLinkQuestion decides, for this page and every way back to it):
 * Campus.
 */
export default async function ClubLinkWelcomePage() {
  const { userId } = await enforceCampusAccess("/c/welcome");
  const question = await loadClubLinkQuestion(createSupabaseServiceClient(), userId);
  if (!question) redirect("/campus?welcome=1");
  const { link, org } = question;

  let name = link.club_name ?? "your club";
  let logoUrl: string | null = null;
  // The seal comes from the club's own row once it exists; a setup link with
  // no club yet has nothing verified to show.
  let checked = clubHasSeal(null);
  if (org) {
    name = org.name;
    logoUrl = orgAssetProxyUrl(org.handle, org.logo_url, "logo");
    checked = clubHasSeal(org);
  }

  const setup = link.kind === "setup";
  // Running a club needs a confirmed school email (D8): asked up front, with
  // Not me still there. The redeem route still refuses either way.
  const confirmFirst = setup ? await setupConfirmFirst(userId, "/c/welcome") : undefined;
  return (
    <div className="vibe-auth-page">
      <div className="vibe-auth-card">
        <div className="vibe-auth-brand vibe-auth-brand--kinetic">
          <KineticWordmark dotClassName="vibe-auth-dot" />
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 20 }}>
          <ClubTile initials={clubInitials(name)} logoUrl={logoUrl} />
          <h1 className="vibe-auth-headline" style={{ overflowWrap: "anywhere" }}>
            {setup ? `Set up ${name}?` : `Join ${name}?`}
          </h1>
          {checked ? <CheckedBadge /> : null}
          <p className="vibe-auth-sub">
            {setup
              ? `You came in through ${name}'s setup link. If you run the club, one tap makes its page yours. If not, Not me keeps the link free for whoever it was made for.`
              : `You came in through ${name}'s link. Join to see its Board and events.`}
          </p>
        </div>
        <ClubLinkAction
          code={null}
          label={setup ? "Make me the owner" : `Join ${name}`}
          declineLabel={setup ? "Not me" : "Not now"}
          confirmFirst={confirmFirst}
        />
      </div>
    </div>
  );
}

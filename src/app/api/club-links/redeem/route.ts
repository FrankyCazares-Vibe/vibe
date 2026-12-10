import { NextResponse } from "next/server";

import { clubSetupPath, declineClubLink, redeemClubLink, redeemRefusalCopy } from "@/lib/club-links/redeem";
import { clubLinkAskedAbout, clubLinkState, findClubLinkByCode } from "@/lib/club-links/store";
import { limitFor } from "@/lib/limits/budgets";
import { requireCanPublish } from "@/lib/moderation/access";
import { isSchoolEmailConfirmed, OFFICER_EMAIL_STATUS, selfRefusalBody } from "@/lib/orgs/officer-school-email";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

import { answeredAfterLinkChanged } from "./answered-place";

type Body = { code?: unknown; decline?: unknown };

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, { status });
}

/**
 * Use a club link (the club's view, wave 1), signed in.
 *
 *   { code }          the link page's button: a setup link makes its club with
 *                     this account as owner; a members' link makes it a member.
 *   {}                the link waiting for this account (its sign-up came
 *                     through one): the welcome page's Make me the owner or
 *                     Join button. If the link was turned off while the
 *                     question was open, the answer is link_off, in its own
 *                     words, and nothing is joined or made. The same when
 *                     the officers tapped New link while it was open (that
 *                     answers the question for them: answeredAfterLinkChanged).
 *   { decline: true } the welcome page's no: "Not now" on a members' link (not
 *                     asked again), "Not me" on a setup link (this account's
 *                     place on it goes, so the person it was made for can
 *                     still use it; a second give-back turns the link off).
 *                     Needs no publish gate: it only gives back. After New
 *                     link answered the question, it succeeds and changes
 *                     nothing.
 *
 * 200 {ok, kind: "setup"|"members", handle, next} | {ok, declined: true}.
 * Refusals: 401; 429; the publish gate's own (Terms, school email,
 * restricted); 403 school_email_required (a setup link, D8: owners confirm
 * a school email, with a link to do it); 404 link_invalid; 404 nothing_waiting; 500 failed (a setup
 * place that couldn't be given back); and redeemClubLink's (link_used,
 * link_expired, link_off, link_in_use, campus_required, audience,
 * join_unavailable, failed), each with a sentence to show.
 */
export async function POST(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(401, "unauthorized", "Sign in first.");

  const rl = await limitFor("clubLinkRedeem", user.id);
  if (!rl.allowed) return tooManyRequests(rl);

  let body: Body = {};
  try {
    body = ((await req.json()) ?? {}) as Body;
  } catch {
    return fail(400, "invalid_json", "Invalid JSON");
  }

  const service = createSupabaseServiceClient();
  const fromCode = body.code !== undefined;
  // Without a code: the link the welcome page asked about, even if the club
  // turned it off since (then the answer below is the turned-off sentence).
  const link = fromCode ? await findClubLinkByCode(service, body.code) : await clubLinkAskedAbout(service, user.id);
  if (!link && fromCode) return fail(404, "link_invalid", "That link doesn't work. Ask whoever shared it for a new one.");
  // Nothing waiting, but New link answered the question while the welcome
  // page was open: treated like a turned-off link, so neither button is a
  // dead end.
  const answeredByNewLink = !link && (await answeredAfterLinkChanged(service, user.id));
  if (!link && !answeredByNewLink) return fail(404, "nothing_waiting", "There's no club link waiting for you.");

  if (body.decline === true) {
    // Already answered: nothing to write, and the page goes on to Campus.
    if (!link) return NextResponse.json({ ok: true, declined: true });
    if (!(await declineClubLink(service, link, user.id))) {
      return fail(500, "failed", redeemRefusalCopy("failed"));
    }
    return NextResponse.json({ ok: true, declined: true });
  }

  // Making or joining a club is publishing: Terms, a verified school email,
  // no restriction (the club itself needs a checked owner).
  const gate = await requireCanPublish(user.id);
  if (gate) return gate;
  if (!link) return fail(410, "link_off", redeemRefusalCopy("link_off"));

  // D8 (Franky, Dec 6, 2026): a setup link makes its owner, and owners have
  // confirmed a school email. Join first is enough for a members' link. Only
  // a LIVE setup link asks: a used, expired or turned-off one gets its own
  // answer below, and the person the link already made owner (a used link,
  // answered `already`) is never locked out of their page.
  if (link.kind === "setup" && clubLinkState(link) === "live") {
    const { data: me, error: meErr } = await service
      .from("users")
      .select("school_verified")
      .eq("id", user.id)
      .maybeSingle();
    if (meErr) {
      console.error("[club-links/redeem confirm read]", meErr.code || "no code");
      return fail(500, "failed", redeemRefusalCopy("failed"));
    }
    if (!isSchoolEmailConfirmed(me as { school_verified?: unknown } | null)) {
      return NextResponse.json(selfRefusalBody(), { status: OFFICER_EMAIL_STATUS });
    }
  }

  const outcome = await redeemClubLink(service, link, user.id, { claimed: !fromCode });
  if (!outcome.ok) {
    // Belt and braces: the database refuses an unconfirmed owner too
    // (20261210150000), but club_link_redeem_setup's error reaches here only
    // as "failed". A failed LIVE setup link from an account that isn't
    // confirmed (now) gets the D8 answer, not "something went wrong".
    if (outcome.code === "failed" && link.kind === "setup" && !(await confirmedNow(service, user.id))) {
      return NextResponse.json(selfRefusalBody(), { status: OFFICER_EMAIL_STATUS });
    }
    return fail(outcome.status, outcome.code, outcome.message);
  }
  return NextResponse.json({
    ok: true,
    kind: outcome.kind,
    handle: outcome.handle,
    already: outcome.already,
    next: outcome.kind === "setup" ? clubSetupPath(outcome.handle) : `/orgs/${encodeURIComponent(outcome.handle)}`,
  });
}

/** A second look after a failed setup: true unless the row says not confirmed (a failed read keeps "failed"). */
async function confirmedNow(service: ReturnType<typeof createSupabaseServiceClient>, userId: string): Promise<boolean> {
  const { data, error } = await service.from("users").select("school_verified").eq("id", userId).maybeSingle();
  if (error) return true;
  return isSchoolEmailConfirmed(data as { school_verified?: unknown } | null);
}

import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { acceptRefusal } from "@/lib/orgs/handover";
import { sendHandoverNotice } from "@/lib/orgs/handover-notices";
import { handoverClub, handoverDbRefusal, handoverRefusal } from "@/lib/orgs/handover-server";
import { isOfficerEmailDbError, OFFICER_EMAIL_CODE, OFFICER_EMAIL_STATUS, selfRefusalBody } from "@/lib/orgs/officer-school-email";
import { isUuid } from "@/lib/pgrest";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };

const OFFICER_BUSY = "Too many club changes at once. Try again in a few minutes.";

/**
 * POST /api/orgs/[slug]/handover/accept {offer_id}: the officer asked becomes
 * the owner, and the owner who asked becomes an officer.
 *
 * THE DATABASE DECIDES. `org_handover_accept` locks the club, both members
 * and the offer, checks every rule again and moves `owner_id` and both roles
 * in one transaction, with the Club log line (don't log it here too); the
 * offer's notice goes with the offer (org_handovers_drop_offer_notice). This
 * route only turns its word into an answer and tells the old owner. The offer
 * is named by its id, so an old screen can't accept a newer one.
 *
 * 200 {ok} (a second tap too: `already`). 400 invalid_body; 401; 429; the
 * restriction gate's; 403 club_hidden | restricted | school_email_required
 * (with the confirm button's words and link); 404; 409 handover_gone |
 * handover_expired; 500; 503 try_again (a deadlock) | unavailable.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ ok: false, code: "unauthorized", error: "Sign in first." }, { status: 401 });
  const body = (await req.json().catch(() => null)) as { offer_id?: unknown } | null;
  const offerId = body?.offer_id;
  if (!isUuid(offerId)) {
    return NextResponse.json({ ok: false, code: "invalid_body", error: "That didn't work. Try again." }, { status: 400 });
  }

  const rl = await limitFor("orgOfficer", user.id);
  if (!rl.allowed) return tooManyRequests(rl, OFFICER_BUSY);
  const restricted = await requireNotRestricted(user.id);
  if (restricted) return restricted;

  const service = createSupabaseServiceClient();
  const found = await handoverClub(service, slug, user.id);
  if (!found.ok) return found.response;
  // Read before the swap: the owner who is about to become an officer.
  const { id: orgId, ownerId: oldOwner } = found.club;

  const confirmFirst = () =>
    NextResponse.json(selfRefusalBody(`/orgs/${encodeURIComponent(slug)}/tools/settings`), { status: OFFICER_EMAIL_STATUS });
  const { data: word, error } = await service.rpc("org_handover_accept", { p_user: user.id, p_org: orgId, p_offer: offerId });
  if (error) return isOfficerEmailDbError(error) ? confirmFirst() : handoverDbRefusal("accept", error);
  const refusal = acceptRefusal(word);
  if (refusal === OFFICER_EMAIL_CODE) return confirmFirst();
  if (refusal) {
    if (refusal === "failed") console.error("[orgs/[slug]/handover accept] unknown word");
    return handoverRefusal(refusal);
  }

  // Only the tap that moved the club tells anyone.
  if (word === "accepted" && oldOwner && oldOwner !== user.id) {
    await sendHandoverNotice(service, { kind: "done", orgId, toUserId: oldOwner, actorId: user.id });
  }
  return NextResponse.json({ ok: true });
}

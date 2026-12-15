import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import type { HandoverResponse } from "@/lib/orgs/handover";
import { sendHandoverNotice } from "@/lib/orgs/handover-notices";
import {
  HANDOVER_COLUMNS,
  handoverClub,
  handoverDbRefusal,
  handoverRefusal,
  isHandoverMissing,
  liveOffer,
  offerInsertRefusal,
  offerViewFor,
  type HandoverRow,
} from "@/lib/orgs/handover-server";
import { isSchoolEmailConfirmed } from "@/lib/orgs/officer-school-email";
import { isUuid } from "@/lib/pgrest";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };

const OFFICER_BUSY = "Too many club changes at once. Try again in a few minutes.";

async function viewerId(): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

const signIn = () => NextResponse.json({ ok: false, code: "unauthorized", error: "Sign in first." }, { status: 401 });
const badBody = () => NextResponse.json({ ok: false, code: "invalid_body", error: "That didn't work. Try again." }, { status: 400 });

/** One id out of a JSON body, or null when it isn't one. */
async function bodyId(req: Request, key: "user_id" | "offer_id"): Promise<string | null> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = body && typeof body === "object" ? body[key] : null;
  return isUuid(id) ? id : null;
}

/**
 * GET /api/orgs/[slug]/handover: the club's offer, for its two people only.
 * 200 {ok, available, handover}: null for everyone else, an offer that ran
 * out, and a club with none; `available: false` before the migration is in
 * place. 401; 404 (no club, or hidden from a non-member); 500; 503.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const me = await viewerId();
  if (!me) return signIn();
  const service = createSupabaseServiceClient();
  const found = await handoverClub(service, slug, me);
  if (!found.ok) return found.response;
  const current = await liveOffer(service, found.club.id);
  if (!current.ok) {
    if (isHandoverMissing(current.error)) {
      return NextResponse.json({ ok: true, available: false, handover: null } satisfies HandoverResponse);
    }
    return handoverDbRefusal("offer read", current.error);
  }
  const handover = await offerViewFor(service, current.offer, me);
  return NextResponse.json({ ok: true, available: true, handover } satisfies HandoverResponse);
}

/**
 * POST /api/orgs/[slug]/handover {user_id}: the owner asks one of the
 * officers to take over. Nothing about the club changes until they accept.
 *
 * One offer per club (the table's primary key). One that ran out is cleared
 * first (its notice goes with it: org_handovers_drop_offer_notice). Asking
 * the same officer again answers the offer already there and sends nothing,
 * so a retry after a lost answer is safe.
 *
 * 200 {ok, available, handover}. Refusals: 400 invalid_body; 401; 429; the
 * restriction gate's; 403 owner_only | club_hidden | school_email_required
 * (theirs, so no link); 404; 409 not_officer | handover_pending; 500; 503
 * try_again | unavailable.
 */
export async function POST(req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const me = await viewerId();
  if (!me) return signIn();
  const toUser = await bodyId(req, "user_id");
  if (!toUser) return badBody();

  const rl = await limitFor("orgOfficer", me);
  if (!rl.allowed) return tooManyRequests(rl, OFFICER_BUSY);
  // The service role skips the policies' restriction check: ask here.
  const restricted = await requireNotRestricted(me);
  if (restricted) return restricted;

  const service = createSupabaseServiceClient();
  const found = await handoverClub(service, slug, me);
  if (!found.ok) return found.response;
  const { club } = found;
  // Both facts that make an owner, since the swap moves both.
  if (club.role !== "owner" || club.ownerId !== me) return handoverRefusal("owner_only");
  if (club.hidden) return handoverRefusal("club_hidden");

  const [roleRes, personRes] = await Promise.all([
    service.from("org_members").select("role").eq("org_id", club.id).eq("user_id", toUser).maybeSingle(),
    service.from("users").select("school_verified").eq("id", toUser).maybeSingle(),
  ]);
  const readErr = roleRes.error ?? personRes.error;
  if (readErr) return handoverDbRefusal("officer read", readErr);
  if ((roleRes.data as { role?: unknown } | null)?.role !== "admin") return handoverRefusal("not_officer");
  if (!isSchoolEmailConfirmed(personRes.data)) return handoverRefusal("school_email_required");

  // One that ran out still holds the club's only place. Its notice goes with
  // it, in the database.
  const { error: clearErr } = await service
    .from("org_handovers")
    .delete()
    .eq("org_id", club.id)
    .lte("expires_at", new Date().toISOString());
  if (clearErr) return handoverDbRefusal("clear", clearErr);

  const { data: created, error: insertErr } = await service
    .from("org_handovers")
    .insert({ org_id: club.id, from_user: me, to_user: toUser })
    .select(HANDOVER_COLUMNS)
    .single();
  if (insertErr) {
    if (insertErr.code === "23505") {
      const current = await liveOffer(service, club.id);
      if (!current.ok) return handoverDbRefusal("offer read", current.error);
      if (current.offer?.from_user !== me || current.offer.to_user !== toUser) return handoverRefusal("handover_pending");
      const same = await offerViewFor(service, current.offer, me);
      return NextResponse.json({ ok: true, available: true, handover: same } satisfies HandoverResponse);
    }
    return offerInsertRefusal(insertErr);
  }

  await sendHandoverNotice(service, { kind: "offer", orgId: club.id, toUserId: toUser, actorId: me });
  const handover = await offerViewFor(service, created as HandoverRow, me);
  return NextResponse.json({ ok: true, available: true, handover } satisfies HandoverResponse);
}

/**
 * DELETE /api/orgs/[slug]/handover {offer_id}: the owner calls it off, or the
 * officer asked says no thanks (the owner is told then). One delete that
 * names the offer AND the caller decides it, so against an accept on another
 * phone exactly one of the two wins. The officer's notice goes with the offer
 * (a database trigger). Works on a hidden club too.
 *
 * 200 {ok}. 400 invalid_body; 401; 429; the restriction gate's; 404; 409
 * handover_gone (answered, called off, or never theirs); 500; 503.
 */
export async function DELETE(req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const me = await viewerId();
  if (!me) return signIn();
  const offerId = await bodyId(req, "offer_id");
  if (!offerId) return badBody();

  const rl = await limitFor("orgOfficer", me);
  if (!rl.allowed) return tooManyRequests(rl, OFFICER_BUSY);
  const restricted = await requireNotRestricted(me);
  if (restricted) return restricted;

  const service = createSupabaseServiceClient();
  const found = await handoverClub(service, slug, me);
  if (!found.ok) return found.response;
  const { data, error } = await service
    .from("org_handovers")
    .delete()
    .eq("org_id", found.club.id)
    .eq("id", offerId)
    .or(`from_user.eq.${me},to_user.eq.${me}`)
    .select("from_user, to_user");
  if (error) return handoverDbRefusal("delete", error);
  const gone = ((data ?? []) as Pick<HandoverRow, "from_user" | "to_user">[])[0];
  if (!gone) return handoverRefusal("handover_gone");

  if (gone.to_user === me) {
    await sendHandoverNotice(service, { kind: "declined", orgId: found.club.id, toUserId: gone.from_user, actorId: me });
  }
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";

import {
  checkedInFallback,
  checkinBusyRefused,
  checkinFail,
  checkinFailed,
  checkinTriesRefused,
  noStore,
  parseCheckinBody,
  readViewerState,
  selfWordOutcome,
  signedInViewer,
  viewerStateFailure,
} from "@/lib/events/checkin-route";
import type {
  CheckinDeleteResponse,
  CheckinPostResponse,
  CheckinStateResponse,
} from "@/lib/events/event-checkin";
import { clubMayNeedAsk, needsUncheckedClubAsk } from "@/lib/events/unchecked-club";
import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { isUuid } from "@/lib/pgrest";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * GET /api/events/[id]/checkin: the viewer's check-in state for one event
 * (open?, am I in?, how many: from 5 up unless they run the event).
 * Contract 3.2. Read on the viewer's own client, so an event they may not
 * see is a 404 and the count's floor is the database's.
 */
export async function GET(_req: Request, ctx: RouteContext) {
  return noStore(await readState(ctx));
}

async function readState(ctx: RouteContext): Promise<Response> {
  const { id: rawId } = await ctx.params;
  if (!isUuid(rawId)) return checkinFail(400, "invalid_event_id");
  // isUuid takes either case; the state read looks rows up in lower case.
  const id = rawId.toLowerCase();
  const viewer = await signedInViewer();
  if ("response" in viewer) return viewer.response;
  const rl = await limitFor("eventCheckinRead", viewer.userId);
  if (!rl.allowed) return checkinBusyRefused(rl);

  const read = await readViewerState(viewer.client, id);
  if (!read.ok) return viewerStateFailure(read);
  const body: CheckinStateResponse = { ok: true, state: read.state };
  return NextResponse.json(body);
}

/**
 * POST /api/events/[id]/checkin: check in with the door's 4-digit code or
 * the QR link's token. Contract 3.2 and D2.
 *
 * ORDER. Ids, sign-in, then the body's SHAPE before the limiter (a typo
 * costs none of the day's 20 tries), then whether the service role is set
 * up at all, then the eventCheckin limiter (20 per account per UTC day,
 * fails closed: it is the only bound on guessing), then Terms and
 * restrictions, then the unchecked-club line, then the check itself.
 *
 * THE UNCHECKED-CLUB LINE (Dec 2026, src/lib/events/unchecked-club.ts): at
 * an event of a club Vibe hasn't verified, someone not in the club, with no
 * RSVP and not checked in yet, gets 409 `club_unchecked` until the body says
 * `unchecked_club_ok: true`. The screen shows the line and asks. The event
 * is read on the viewer's own client, so an event they can't see answers as
 * it always did.
 *
 * THE CHECK runs on the SERVICE client, in event_checkin_self_as, which
 * refuses every browser role: called from the browser over the database's
 * web interface it would skip this limiter. `p_user` is the signed-in
 * account, never anything from the body. No campus rule (D9): the code
 * proves the person is at the door.
 *
 * WHO MAY (Dec 11, 2026; design 2.5): the function asks event_part_state,
 * the one rule behind RSVPs too. Someone taken out of the club or blocked
 * by one of its owner or officers (call 13) gets 403 `event_unavailable`;
 * at a By request event, someone who isn't in the club and wasn't approved
 * gets 409 `ask_first` (an officer can approve them at the door). A hidden
 * (deleted) event is 404 `not_found`.
 */
export async function POST(req: Request, ctx: RouteContext) {
  return noStore(await checkIn(req, ctx));
}

async function checkIn(req: Request, ctx: RouteContext): Promise<Response> {
  const { id: rawId } = await ctx.params;
  if (!isUuid(rawId)) return checkinFail(400, "invalid_event_id");
  // isUuid takes either case; the state read looks rows up in lower case.
  const id = rawId.toLowerCase();
  const viewer = await signedInViewer();
  if ("response" in viewer) return viewer.response;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return checkinFail(400, "invalid_json");
  }
  const body = parseCheckinBody(raw);
  if (!body.ok) return checkinFail(body.status, body.code);

  // Before the limiter, not after it: the limiter counts (and the
  // restriction gate reads) through the service role, so without the key
  // the limiter fails closed first and this line would never be logged; the
  // missing key would look like load ("busy right now"). It reads only the
  // environment, not the database, so the limiter-first rule still holds.
  if (!isSupabaseServiceConfigured()) {
    console.error("[events/:id/checkin self] the service role isn't configured");
    return checkinFailed();
  }

  const rl = await limitFor("eventCheckin", viewer.userId);
  if (!rl.allowed) return checkinTriesRefused(rl);

  // Not requireCanPublish: checking in isn't publishing.
  const gate = await requireNotRestricted(viewer.userId);
  if (gate) return gate;

  const asked = await uncheckedClubAsk(viewer.client, viewer.userId, id, body.acknowledged);
  if (asked) return asked;

  const { data, error } = await createSupabaseServiceClient().rpc("event_checkin_self_as", {
    p_user: viewer.userId,
    p_event_id: id,
    p_code: body.code,
    p_token: body.token,
  });
  if (error) {
    console.error("[events/:id/checkin self]", error.code);
    return checkinFailed();
  }
  const outcome = selfWordOutcome(data);
  if ("response" in outcome) return outcome.response;

  // The check-in happened; if the state can't be read back, say so anyway.
  const read = await readViewerState(viewer.client, id);
  const res: CheckinPostResponse = {
    ok: true,
    already: outcome.already,
    state: read.ok ? read.state : checkedInFallback(id),
  };
  return NextResponse.json(res);
}

type ViewerClient = Extract<Awaited<ReturnType<typeof signedInViewer>>, { userId: string }>["client"];

/**
 * 409 `club_unchecked` when this check-in gets the unchecked-club line
 * first; null to go on. The event on the viewer's own client (one read for
 * every check-in); the club, and the person's place in it, through the
 * service role (your own check-in on your own client), only for a club that
 * isn't verified. A failed read is a 500.
 */
async function uncheckedClubAsk(
  client: ViewerClient,
  userId: string,
  eventId: string,
  acknowledged: boolean,
): Promise<Response | null> {
  if (acknowledged) return null;
  const { data: event, error: eventErr } = await client.from("events").select("org_id").eq("id", eventId).maybeSingle();
  if (eventErr) {
    console.error("[events/:id/checkin club read]", eventErr.code);
    return checkinFailed();
  }
  const orgId = (event as { org_id?: unknown } | null)?.org_id;
  if (typeof orgId !== "string") return null;
  const service = createSupabaseServiceClient();
  const { data: org, error: orgErr } = await service.from("orgs").select("verified").eq("id", orgId).maybeSingle();
  if (orgErr) {
    console.error("[events/:id/checkin club read]", orgErr.code);
    return checkinFailed();
  }
  const verified = (org as { verified?: unknown } | null)?.verified;
  const orgVerified = typeof verified === "boolean" ? verified : null;
  if (!clubMayNeedAsk(orgId, orgVerified, false)) return null;
  const [member, rsvp, here] = await Promise.all([
    service.from("org_members").select("user_id").eq("org_id", orgId).eq("user_id", userId).maybeSingle(),
    service.from("rsvps").select("status").eq("event_id", eventId).eq("user_id", userId).maybeSingle(),
    // The viewer's own client: service_role has no grant on event_checkins
    // (20261019120000_event_checkins.sql revokes it); RLS lets a person read
    // their own row.
    client.from("event_checkins").select("user_id").eq("event_id", eventId).eq("user_id", userId).maybeSingle(),
  ]);
  if (member.error || rsvp.error || here.error) {
    console.error("[events/:id/checkin club read]", (member.error ?? rsvp.error ?? here.error)?.code);
    return checkinFailed();
  }
  const ask = needsUncheckedClubAsk({
    orgId,
    orgVerified,
    inClub: !!member.data,
    alreadyThere: !!rsvp.data || !!here.data,
    acknowledged,
  });
  return ask ? checkinFail(409, "club_unchecked") : null;
}

/**
 * DELETE /api/events/[id]/checkin: remove your own check-in. Idempotent.
 *
 * NOT GATED on Terms, a restriction, the window or a hidden club, on
 * purpose (the rsvp/route.ts DELETE rule): taking your own record back is
 * never what those gates protect. The table's own policy lets a person
 * delete only their own rows, and the `user_id` filter says the same.
 * (src/proxy.ts still refuses a restricted account's non-GET /api/ calls
 * before this runs, as it does RSVP DELETE: contract D12 keeps the proxy
 * unchanged.)
 */
export async function DELETE(_req: Request, ctx: RouteContext) {
  return noStore(await removeMine(ctx));
}

async function removeMine(ctx: RouteContext): Promise<Response> {
  const { id: rawId } = await ctx.params;
  if (!isUuid(rawId)) return checkinFail(400, "invalid_event_id");
  // isUuid takes either case; the state read looks rows up in lower case.
  const id = rawId.toLowerCase();
  const viewer = await signedInViewer();
  if ("response" in viewer) return viewer.response;
  const rl = await limitFor("eventCheckinRemove", viewer.userId);
  if (!rl.allowed) return checkinBusyRefused(rl);

  const { error } = await viewer.client
    .from("event_checkins")
    .delete()
    .eq("event_id", id)
    .eq("user_id", viewer.userId);
  if (error) {
    console.error("[events/:id/checkin delete]", error.code);
    return checkinFailed();
  }
  // Null when the event can't be seen any more (a club hidden since, say).
  const read = await readViewerState(viewer.client, id);
  const res: CheckinDeleteResponse = { ok: true, state: read.ok ? read.state : null };
  return NextResponse.json(res);
}

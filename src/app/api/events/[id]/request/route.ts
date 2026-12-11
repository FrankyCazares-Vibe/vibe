import { NextResponse } from "next/server";

import { askAnswer, notifyOfficersOfEventRequest } from "@/lib/events/event-requests";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { loadPartState, partStateRefusal } from "@/lib/events/part-state";
import {
  UNCHECKED_CLUB_CODE,
  UNCHECKED_CLUB_LINE,
  needsUncheckedClubAsk,
  uncheckedClubAcknowledged,
} from "@/lib/events/unchecked-club";
import { RSVP_CAMPUS_VISITING_COPY, rsvpCampusDecision } from "@/lib/iu/campus-request";
import { requireTermsAccepted } from "@/lib/legal/require-terms";
import { requireNotRestricted } from "@/lib/moderation/access";
import { isUuid } from "@/lib/pgrest";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string }> };

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code }, { status });
}
const FAILED = () => fail(500, "request_failed", "Request failed");

async function signedIn() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return error || !user ? null : user;
}

/**
 * PUT /api/events/[id]/request — Ask to go to a By request event (Dec 11,
 * 2026; design 2.2, contract 7.6). Body `{ unchecked_club_ok?: true }`.
 * 200 `{ ok: true, request: "pending" | "approved" }`.
 *
 * The same gates as Going, in the same order (rsvp/route.ts): the RSVP
 * limiter (asking and taking back share it), Terms and restriction, the
 * hidden club and `event_part_state` (outside 404, kept out 403
 * `event_unavailable`), then, only for someone who must ask, the home-campus
 * rule (403 `campus_visiting`) and the unchecked-club line (409
 * `club_unchecked`). `event_request_ask` (service role) then holds every
 * other rule and writes the one pending row; its word becomes the answer
 * (`askAnswer`). Only a new request tells the officers.
 *
 * Logs carry the event id and codes, never a person.
 */
export async function PUT(req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id || !isUuid(id)) return fail(400, "invalid_event_id", "Missing event id");
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`rsvp:${user.id}`, { limit: 60, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);
  // Terms first, as Going does: this checks the current Terms version, which
  // the database's own terms_required check (event_request_ask) does not.
  const terms = await requireTermsAccepted(user.id);
  if (terms) return terms;
  const gate = await requireNotRestricted(user.id);
  if (gate) return gate;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null; // An empty body is a plain ask.
  }

  const service = createSupabaseServiceClient();
  const [eventRes, viewerRes] = await Promise.all([
    service.from("events").select("id, org_id, creator_id, title, starts_at, deleted_at").eq("id", id).maybeSingle(),
    service.from("users").select("campus_id").eq("id", user.id).maybeSingle(),
  ]);
  if (eventRes.error || viewerRes.error) {
    console.error("[events/:id/request load]", { eventId: id, code: eventRes.error?.code ?? viewerRes.error?.code });
    return FAILED();
  }
  const event = eventRes.data as {
    org_id: string | null;
    creator_id: string | null;
    title: string | null;
    starts_at: string | null;
    deleted_at: string | null;
  } | null;
  if (!event || event.deleted_at) return fail(404, "not_found", "Event not found");
  const orgId = event.org_id;

  // An event with no club is never By request: the database answers
  // not_needed for it below.
  type Club = { hidden_at: string | null; campus_id: string | null; verified: boolean | null };
  let org: Club | null = null;
  if (orgId) {
    const res = await service.from("orgs").select("hidden_at, campus_id, verified").eq("id", orgId).maybeSingle();
    if (res.error) {
      console.error("[events/:id/request org]", { eventId: id, code: res.error.code });
      return FAILED();
    }
    if (!res.data || res.data.hidden_at) return fail(404, "not_found", "Event not found");
    org = res.data as Club;
  }

  const state = await loadPartState(service, id, user.id);
  if (!state) return FAILED();
  if (state === "outside" || state === "kept_out") {
    const refusal = partStateRefusal(state)!;
    return fail(refusal.status, refusal.code, refusal.message);
  }

  if (state === "ask" && orgId && org) {
    // The home-campus rule, as for Going. Someone asking is never in the
    // club (members just go), so there is no member exception to read.
    const viewerCampusId = (viewerRes.data?.campus_id as string | null | undefined) ?? null;
    const orgCampusId = (org.campus_id as string | null | undefined) ?? null;
    if (viewerCampusId) {
      let creatorCampusId: string | null = null;
      if (!orgCampusId && event.creator_id) {
        const creator = await service.from("users").select("campus_id").eq("id", event.creator_id).maybeSingle();
        if (creator.error) return FAILED();
        creatorCampusId = (creator.data?.campus_id as string | null | undefined) ?? null;
      }
      if (rsvpCampusDecision({ orgCampusId, creatorCampusId, viewerCampusId }) !== "ok") {
        return fail(403, "campus_visiting", RSVP_CAMPUS_VISITING_COPY);
      }
    }

    // The unchecked-club line: once, before a first ask or RSVP of their own.
    const verified = typeof org.verified === "boolean" ? org.verified : null;
    const acknowledged = uncheckedClubAcknowledged(body);
    if (verified !== true && !acknowledged) {
      const [mine, asked] = await Promise.all([
        service.from("rsvps").select("status").eq("event_id", id).eq("user_id", user.id).maybeSingle(),
        service.from("event_requests").select("status").eq("event_id", id).eq("user_id", user.id).maybeSingle(),
      ]);
      if (mine.error || asked.error) return FAILED();
      const ask = needsUncheckedClubAsk({
        orgId,
        orgVerified: verified,
        inClub: false,
        alreadyThere: !!mine.data || !!asked.data,
        acknowledged,
      });
      if (ask) return fail(409, UNCHECKED_CLUB_CODE, UNCHECKED_CLUB_LINE);
    }
  }

  const { data: word, error } = await service.rpc("event_request_ask", { p_user: user.id, p_event_id: id });
  if (error) {
    console.error("[events/:id/request ask]", { eventId: id, code: error.code });
    return FAILED();
  }
  const answer = askAnswer(word);
  if (!answer.ok) {
    if (answer.status === 500) console.error("[events/:id/request ask] unexpected answer", { eventId: id });
    return fail(answer.status, answer.code, answer.message);
  }
  if (word === "asked" && orgId) {
    await notifyOfficersOfEventRequest(service, {
      eventId: id,
      orgId,
      askerId: user.id,
      eventTitle: event.title,
      eventStartsAt: event.starts_at,
    });
  }
  return NextResponse.json({ ok: true, request: answer.request });
}

/**
 * DELETE /api/events/[id]/request — take back a request still waiting.
 * 200 `{ ok: true }` (no row is fine; so is an event that has ended), 409
 * `request_answered` once an officer approved or declined it. No Terms, club
 * or campus gate: taking something back is never what those protect (as
 * DELETE rsvp). The RSVP limiter applies.
 */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id || !isUuid(id)) return fail(400, "invalid_event_id", "Missing event id");
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`rsvp:${user.id}`, { limit: 60, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  const service = createSupabaseServiceClient();
  const del = await service
    .from("event_requests")
    .delete()
    .eq("event_id", id)
    .eq("user_id", user.id)
    .eq("status", "pending")
    .select("status");
  if (del.error) {
    console.error("[events/:id/request DELETE]", { eventId: id, code: del.error.code });
    return FAILED();
  }
  if ((del.data ?? []).length > 0) return NextResponse.json({ ok: true });
  const left = await service.from("event_requests").select("status").eq("event_id", id).eq("user_id", user.id).maybeSingle();
  if (left.error) return FAILED();
  if (left.data) return fail(409, "request_answered", REQUEST_COPY.notPending);
  return NextResponse.json({ ok: true });
}

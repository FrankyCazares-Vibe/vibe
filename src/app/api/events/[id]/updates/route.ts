import { NextResponse } from "next/server";

import { noStore } from "@/lib/events/checkin-route";
import {
  cleanEventUpdateBody,
  EVENT_UPDATE_MAX,
  eventUpdateLength,
  type EventUpdateSendResponse,
  type EventUpdatesResponse,
} from "@/lib/events/event-updates";
import {
  loadSentBody,
  loadUpdatesEvent,
  readEventUpdates,
  sendAnswer,
  UPDATE_COPY,
  type UpdatesEvent,
} from "@/lib/events/event-updates-server";
import { limitFor } from "@/lib/limits/budgets";
import {
  accountRestrictedResponse,
  contentBlockedResponse,
  requireCanPublish,
  schoolEmailRequiredResponse,
} from "@/lib/moderation/access";
import { checkText } from "@/lib/moderation/text-filter";
import { loadOrgRole } from "@/lib/orgs/following";
import { isUuid } from "@/lib/pgrest";
import { kickPushDrain } from "@/lib/push/dispatch";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string }> };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status: number, code: string, error: string) {
  return json({ ok: false, error, code }, status);
}

/**
 * GET /api/events/[id]/updates (Dec 14, 2026) -> `{ ok, updates, reach?,
 * left?, limit? }`, newest first, removed ones out.
 *
 * The club's owner and officers get every field; somebody Going gets the
 * words and the time; anyone else, an event that isn't there included, gets
 * an empty list (event-updates-server.ts). Never who sent one.
 */
export async function GET(_req: Request, ctx: RouteContext) {
  const { id: rawId } = await ctx.params;
  if (!rawId || !isUuid(rawId)) return fail(400, "invalid_event_id", "Missing event id");
  const id = rawId.toLowerCase();

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await limitFor("eventUpdatesRead", user.id);
  if (!rl.allowed) return noStore(tooManyRequests(rl));

  const read = await readEventUpdates(createSupabaseServiceClient(), id, user.id);
  if (!read.ok) return fail(500, "request_failed", "Request failed");
  const body: EventUpdatesResponse = { ok: true, updates: read.updates, ...(read.officer ?? {}) };
  return json(body);
}

/**
 * POST /api/events/[id]/updates `{ id, body }` -> `{ ok, reached, left }`:
 * one short text from the club to everyone Going (SPEC.md, part A).
 *
 * `event_update_send` (service role) decides everything in one transaction:
 * the officer, the club, the event, the 3 per event, who it reaches, the
 * notices, and the Club log line (event_update_sent: don't write it here too).
 * This route only checks the words and the account first, then maps its
 * answer. The client makes `id`, so a retry answers the first send again
 * ("already") and tells nobody twice; if its words differ from the ones that
 * went out it says so (already_sent) instead of passing them off as sent.
 *
 * Errors: 401 · 429 · 403 terms_required / account_restricted /
 * school_email_required / org_role_required / org_unverified / org_hidden · 400
 * invalid_json / invalid_id / empty / too_long · 422 content_blocked · 404
 * not_found · 409 event_ended / limit / nobody /
 * already_sent · 500 request_failed.
 */
export async function POST(req: Request, ctx: RouteContext) {
  const { id: rawId } = await ctx.params;
  if (!rawId || !isUuid(rawId)) return fail(404, "not_found", UPDATE_COPY.gone);
  const eventId = rawId.toLowerCase();

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await limitFor("eventUpdateSend", user.id);
  if (!rl.allowed) return noStore(tooManyRequests(rl, "Too many tries. Try again in a little while."));
  const gate = await requireCanPublish(user.id);
  if (gate) return noStore(gate);

  let parsed: unknown = null;
  try {
    parsed = await req.json();
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return fail(400, "invalid_json", "Invalid JSON");
  }
  const input = parsed as Record<string, unknown>;
  if (!isUuid(input.id)) return fail(400, "invalid_id", "Missing update id");
  const body = typeof input.body === "string" ? cleanEventUpdateBody(input.body) : "";
  if (!body) return fail(400, "empty", UPDATE_COPY.empty);
  if (eventUpdateLength(body) > EVENT_UPDATE_MAX) return fail(400, "too_long", UPDATE_COPY.tooLong);
  if (!checkText(body).ok) return noStore(contentBlockedResponse("body"));

  const service = createSupabaseServiceClient();
  // A missing event is 404 before the function; the club answers "forbidden"
  // and "unverified" below. The function re-reads the event itself.
  const found = await loadUpdatesEvent(service, eventId);
  if (!found.ok) return fail(500, "request_failed", UPDATE_COPY.sendFailed);
  if (!found.event) return fail(404, "not_found", UPDATE_COPY.gone);
  const event = found.event;

  const { data, error } = await service.rpc("event_update_send", {
    p_officer: user.id,
    p_event: eventId,
    p_id: input.id.toLowerCase(),
    p_body: body,
  });
  if (error) {
    console.error("[events/:id/updates send]", { eventId, code: error.code });
    return fail(500, "request_failed", UPDATE_COPY.sendFailed);
  }

  const answer = sendAnswer(data);
  switch (answer.kind) {
    case "sent":
      break;
    case "restricted":
      return noStore(accountRestrictedResponse());
    case "forbidden":
      return forbiddenResponse(supabase, service, event, user.id);
    case "unverified":
      return unverifiedResponse(service, event.org_id);
    case "refused":
      return fail(answer.refusal.status, answer.refusal.code, answer.refusal.error);
    default:
      console.error("[events/:id/updates send] unexpected answer", { eventId });
      return fail(500, "request_failed", UPDATE_COPY.sendFailed);
  }

  // The notices, their queued pushes and the Club log line are already in.
  // A retry kicks too: the first try may have stopped before it did.
  kickPushDrain();
  if (!answer.fresh) {
    const first = await loadSentBody(service, eventId, user.id, input.id.toLowerCase());
    if (first === null) return fail(500, "request_failed", UPDATE_COPY.sendFailed);
    if (first !== body) return fail(409, "already_sent", UPDATE_COPY.alreadySent);
  }
  const sent: EventUpdateSendResponse = { ok: true, reached: answer.reached, left: answer.left };
  return json(sent);
}

/**
 * "forbidden" is an officer whose school email isn't confirmed (join first,
 * confirm later), or somebody who doesn't run the club. The second hears so
 * only about an event their own client can see; a closed one reads as gone.
 */
async function forbiddenResponse(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  service: ReturnType<typeof createSupabaseServiceClient>,
  event: UpdatesEvent,
  userId: string,
): Promise<NextResponse> {
  const member = await loadOrgRole(service, event.org_id, userId);
  if (member.ok && (member.role === "owner" || member.role === "admin")) {
    return noStore(schoolEmailRequiredResponse());
  }
  const { data: seen } = await supabase.from("events").select("id, deleted_at").eq("id", event.id).maybeSingle();
  return seen
    ? fail(403, "org_role_required", UPDATE_COPY.notOfficer)
    : fail(404, "not_found", UPDATE_COPY.gone);
}

/** "unverified" is a club that isn't checked, or one moderators hid: say which. */
async function unverifiedResponse(
  service: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
): Promise<NextResponse> {
  const { data } = await service.from("orgs").select("hidden_at").eq("id", orgId).maybeSingle();
  return (data as { hidden_at?: unknown } | null)?.hidden_at
    ? fail(403, "org_hidden", UPDATE_COPY.hidden)
    : fail(403, "org_unverified", UPDATE_COPY.unchecked);
}

import { NextResponse } from "next/server";

import { notifyApproved, requestAction, resolveAnswer } from "@/lib/events/event-requests";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { isUuid } from "@/lib/pgrest";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string; userId: string }> };

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code }, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/events/[id]/requests/[userId] — an officer answers one request
 * (Dec 11, 2026; design 2.4, contract 7.6). Body `{ action: "approve" |
 * "decline" }`. 200 `{ ok: true, status: "approved" | "declined" }`.
 *
 * `event_request_resolve` (service role) re-checks everything in ONE
 * conditional write: the officer still runs the club and isn't restricted
 * (403 `officers_only` / `account_restricted`), no block either way and the
 * request still there (404 `request_not_found`), the event not over (409
 * `event_ended`), the request still open (409 `request_not_pending`: two
 * officers at once make one answer), and on approve that the person may
 * still go (409 `approve_unavailable`). Approve writes Going and sends
 * "You're in"; decline sends nothing. The restriction gate runs here first
 * too, so Terms is asked for in the same words as everywhere else.
 */
export async function POST(req: Request, ctx: RouteContext) {
  const { id, userId } = await ctx.params;
  if (!id || !isUuid(id)) return fail(400, "invalid_event_id", "Missing event id");
  if (!userId || !isUuid(userId)) return fail(404, "request_not_found", REQUEST_COPY.requestGone);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await limitFor("orgOfficer", user.id);
  if (!rl.allowed) return tooManyRequests(rl);
  const gate = await requireNotRestricted(user.id);
  if (gate) return gate;

  let body: unknown = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const action = requestAction(body);
  if (!action) return fail(400, "invalid_action", "action must be 'approve' or 'decline'");

  const service = createSupabaseServiceClient();
  const { data: word, error } = await service.rpc("event_request_resolve", {
    p_officer: user.id,
    p_event_id: id,
    p_user: userId,
    p_action: action,
  });
  if (error) {
    console.error("[events/:id/requests/:user resolve]", { eventId: id, code: error.code });
    return fail(500, "request_failed", "Request failed");
  }
  const answer = resolveAnswer(word);
  if (!answer.ok) {
    if (answer.status === 500) console.error("[events/:id/requests/:user] unexpected answer", { eventId: id });
    return fail(answer.status, answer.code, answer.message);
  }

  if (answer.status === "approved") {
    const { data: event } = await service.from("events").select("org_id, title, starts_at").eq("id", id).maybeSingle();
    const ev = event as { org_id: string | null; title: string | null; starts_at: string | null } | null;
    if (ev?.org_id) {
      await notifyApproved(service, {
        eventId: id,
        orgId: ev.org_id,
        officerId: user.id,
        userIds: [userId],
        eventTitle: ev.title,
        eventStartsAt: ev.starts_at,
      });
    }
  }
  return NextResponse.json({ ok: true, status: answer.status }, { headers: { "Cache-Control": "no-store" } });
}

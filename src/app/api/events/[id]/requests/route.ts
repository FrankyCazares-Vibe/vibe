import { NextResponse } from "next/server";

import { loadEventRequests, runsClub } from "@/lib/events/event-requests";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import { limitFor } from "@/lib/limits/budgets";
import { isUuid } from "@/lib/pgrest";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string }> };

/** Every answer: names are in it, so nothing keeps a copy. */
function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
function fail(status: number, code: string, error: string) {
  return json({ ok: false, error, code }, status);
}

/**
 * GET /api/events/[id]/requests — the event's Requests list, for the club's
 * owner and officers only (Dec 11, 2026; design 2.4, contract 7.6).
 * 200 `{ ok: true, waiting, declined }`, oldest ask first.
 * 403 `officers_only` for anyone else; 404 `not_found` for no such event, a
 * deleted one, an event with no club, or a hidden club.
 *
 * The rows come with the service role after the officer check; the profiles
 * with the officer's own client, so an account Vibe hides (suspended,
 * banned) drops out; anyone in a block pair with this officer is left out
 * (event-requests.ts). Limited like the attendees list.
 */
export async function GET(_req: Request, ctx: RouteContext) {
  const { id } = await ctx.params;
  if (!id || !isUuid(id)) return fail(400, "invalid_event_id", "Missing event id");

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await limitFor("eventAttendeesRead", user.id);
  if (!rl.allowed) return tooManyRequests(rl);

  const service = createSupabaseServiceClient();
  const { data: event, error } = await service
    .from("events")
    .select("id, org_id, deleted_at")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[events/:id/requests event]", { eventId: id, code: error.code });
    return fail(500, "request_failed", "Request failed");
  }
  const orgId = (event as { org_id?: string | null } | null)?.org_id ?? null;
  if (!event || (event as { deleted_at?: unknown }).deleted_at || !orgId) {
    return fail(404, "not_found", "Event not found");
  }
  const org = await service.from("orgs").select("hidden_at").eq("id", orgId).maybeSingle();
  if (org.error) return fail(500, "request_failed", "Request failed");
  if (!org.data || org.data.hidden_at) return fail(404, "not_found", "Event not found");

  const runs = await runsClub(service, orgId, user.id);
  if (runs === null) return fail(500, "request_failed", "Request failed");
  if (!runs) return fail(403, "officers_only", REQUEST_COPY.officersOnly);

  const list = await loadEventRequests(service, supabase, id, user.id);
  if (!list.ok) return fail(500, "request_failed", REQUEST_COPY.loadFailed);
  return json({ ok: true, waiting: list.waiting, declined: list.declined });
}

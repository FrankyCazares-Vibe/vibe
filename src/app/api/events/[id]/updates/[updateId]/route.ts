import { NextResponse } from "next/server";

import { logModerationAction } from "@/lib/auth/require-platform-admin";
import { noStore } from "@/lib/events/checkin-route";
import type { EventUpdateRemoveResponse } from "@/lib/events/event-updates";
import { UPDATE_COPY } from "@/lib/events/event-updates-server";
import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { loadOrgRole } from "@/lib/orgs/following";
import { isUuid } from "@/lib/pgrest";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RouteContext = { params: Promise<{ id: string; updateId: string }> };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status: number, code: string, error: string) {
  return json({ ok: false, error, code }, status);
}

/**
 * DELETE /api/events/[id]/updates/[updateId] (Dec 14, 2026) -> `{ ok: true }`.
 * Takes one update down: off the event, out of Otto, and out of the push
 * queue. `event_update_remove` (service role) decides who may: a current owner
 * or officer of the club, or a platform admin (the reports queue's "Take it
 * down"). The row stays, hidden, and still counts toward the 3. Removing one
 * that's already removed is ok too.
 *
 * WHO IS TOLD: an officer's removal goes in the Club log, written by
 * `event_update_remove` in the same transaction (don't write it here too). A
 * moderator's goes in the moderation log instead, written here like every
 * other takedown, so the club's officers aren't shown which moderator did it.
 * Never the words, in either.
 *
 * Errors: 401 · 429 · 403 terms_required / account_restricted /
 * org_role_required · 404 not_found · 500 request_failed.
 */
export async function DELETE(_req: Request, ctx: RouteContext) {
  const params = await ctx.params;
  if (!isUuid(params.id) || !isUuid(params.updateId)) return fail(404, "not_found", UPDATE_COPY.updateGone);
  const eventId = params.id.toLowerCase();
  const updateId = params.updateId.toLowerCase();

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await limitFor("orgOfficer", user.id);
  if (!rl.allowed) return noStore(tooManyRequests(rl));
  const gate = await requireNotRestricted(user.id);
  if (gate) return noStore(gate);

  const service = createSupabaseServiceClient();
  // The update must be this event's: the address says which event it is about.
  const { data: row, error: readErr } = await service
    .from("event_updates")
    .select("id, org_id")
    .eq("id", updateId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (readErr) {
    console.error("[events/:id/updates/:update read]", { eventId, code: readErr.code });
    return fail(500, "request_failed", UPDATE_COPY.removeFailed);
  }
  const orgId = (row as { org_id?: string } | null)?.org_id;
  if (!orgId) return fail(404, "not_found", UPDATE_COPY.updateGone);

  const { data: word, error } = await service.rpc("event_update_remove", { p_user: user.id, p_update: updateId });
  if (error) {
    console.error("[events/:id/updates/:update remove]", { eventId, code: error.code });
    return fail(500, "request_failed", UPDATE_COPY.removeFailed);
  }
  switch (word) {
    case "removed":
      await recordModeratorRemoval(service, { orgId, eventId, updateId, userId: user.id });
      break;
    case "already":
      break;
    case "not_found":
      return fail(404, "not_found", UPDATE_COPY.updateGone);
    case "forbidden":
      return fail(403, "org_role_required", UPDATE_COPY.notRemover);
    default:
      console.error("[events/:id/updates/:update remove] unexpected answer", { eventId });
      return fail(500, "request_failed", UPDATE_COPY.removeFailed);
  }
  const body: EventUpdateRemoveResponse = { ok: true };
  return json(body);
}

/**
 * A moderator's takedown, in the moderation log. An owner's or officer's is
 * already in the Club log (the database wrote it). Best-effort: the update is
 * already down.
 */
async function recordModeratorRemoval(
  service: ReturnType<typeof createSupabaseServiceClient>,
  at: { orgId: string; eventId: string; updateId: string; userId: string },
): Promise<void> {
  const member = await loadOrgRole(service, at.orgId, at.userId);
  if (member.ok && (member.role === "owner" || member.role === "admin")) return;
  // A role that couldn't be read counts as a moderator's: that log is private.
  // `report_action` on the event: the log's list of actions is a database
  // CHECK with none for an update. The words stay in event_updates.
  await logModerationAction(service, {
    actorId: at.userId,
    action: "report_action",
    targetType: "event",
    targetId: at.eventId,
    reason: "Took down an update on this event.",
    meta: { event_update_id: at.updateId },
  });
}

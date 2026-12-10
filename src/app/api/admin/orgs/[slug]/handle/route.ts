import { NextResponse } from "next/server";

import {
  ADMIN_WRITE_LIMIT,
  adminFail,
  adminWriteKey,
  logModerationAction,
  requirePlatformAdmin,
  type ModerationAction,
} from "@/lib/auth/require-platform-admin";
import { CLUB_HANDLE_RE } from "@/lib/club-links/code";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };
type Body = { handle?: unknown };

/**
 * The log's action for a rename. The Club log has no kind for it (its writer
 * takes only CLUB_LOG_KINDS), so it goes in the admin trail like verify and
 * hide (moderation_actions_action_check gains it in 20261209120000). Before
 * that migration runs the rename still happens and the route answers
 * `logged: false`, the way verify does on a failed log.
 */
const HANDLE_ACTION: ModerationAction = "org_handle_change";

/**
 * POST /api/admin/orgs/[slug]/handle
 * Body: { handle: string }
 *
 * Gives a club a new handle (Dec 9, 2026: a handle could never be changed, so
 * a typo at Start a club was there for good). Platform-admin only, the shared
 * gate and the shared admin write limit.
 *
 * THE SAME RULES AS STARTING A CLUB (POST /api/orgs): 3 to 31 characters,
 * lowercase letters, numbers, `_` and `-`, starting with a letter or number;
 * not another club's; not held by a live setup link. The unique index on
 * orgs.handle is the backstop when two renames race (23505 answers 409).
 *
 * Nothing else moves: members, events, chats and pictures hang off the club's
 * id, not its handle. Old links to /orgs/<old handle> stop working.
 *
 * 200 {ok, org: {id, handle}, logged}. Refusals: the admin gate's; 429; 400
 * invalid_body | invalid_handle | same_handle; 404 not_found; 409
 * handle_taken; 500 update_failed.
 */
export async function POST(req: Request, { params }: Params) {
  const { slug } = await params;
  const gate = await requirePlatformAdmin();
  if (!gate.ok) return gate.response;

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return adminFail(400, "invalid_body", "Invalid JSON");
  }
  if (!body || typeof body.handle !== "string") {
    return adminFail(400, "invalid_body", "handle must be a string");
  }
  const handle = body.handle.trim().toLowerCase().replace(/^@/, "");
  if (!CLUB_HANDLE_RE.test(handle)) {
    return adminFail(
      400,
      "invalid_handle",
      "Handle must be 3–31 chars, lowercase letters/numbers/_- starting with a letter or digit",
    );
  }
  if (handle === slug) return adminFail(400, "same_handle", "That's already its handle.");

  const limit = await rateLimit(adminWriteKey(gate.userId), ADMIN_WRITE_LIMIT);
  if (!limit.allowed) return tooManyRequests(limit, "Too many changes at once. Try again shortly.");

  const service = createSupabaseServiceClient();
  const { data: org, error: readErr } = await service
    .from("orgs")
    .select("id, handle")
    .eq("handle", slug)
    .maybeSingle();
  if (readErr) {
    console.error("[admin/orgs/[slug]/handle read]", readErr.code || "no code");
    return adminFail(500, "update_failed", "Failed to change the handle");
  }
  if (!org) return adminFail(404, "not_found", "Not found");

  const taken = await handleTaken(service, handle);
  if (taken === "error") return adminFail(500, "update_failed", "Failed to change the handle");
  if (taken) return adminFail(409, "handle_taken", "That handle is taken");

  const { data, error } = await service
    .from("orgs")
    .update({ handle })
    .eq("id", org.id)
    .eq("handle", slug)
    .select("id, handle")
    .maybeSingle();
  if (error) {
    if (error.code === "23505") return adminFail(409, "handle_taken", "That handle is taken");
    console.error("[admin/orgs/[slug]/handle update]", error.code || "no code");
    return adminFail(500, "update_failed", "Failed to change the handle");
  }
  // Renamed by someone else in the same instant: the old handle is gone.
  if (!data) return adminFail(404, "not_found", "Not found");

  const logged = await logModerationAction(service, {
    actorId: gate.userId,
    action: HANDLE_ACTION,
    targetType: "org",
    targetId: org.id as string,
    meta: { from: slug, to: handle },
  });
  return NextResponse.json({ ok: true, org: data, logged });
}

/** Another club has it, or a live setup link holds it (the POST /api/orgs rule). */
async function handleTaken(
  service: ReturnType<typeof createSupabaseServiceClient>,
  handle: string,
): Promise<boolean | "error"> {
  const { data: other, error } = await service.from("orgs").select("id").eq("handle", handle).maybeSingle();
  if (error) {
    console.error("[admin/orgs/[slug]/handle taken read]", error.code || "no code");
    return "error";
  }
  if (other) return true;
  // Before the club-links migration the read fails and nothing is held, the
  // same as POST /api/orgs.
  const { data: held } = await service
    .from("club_links")
    .select("id")
    .eq("kind", "setup")
    .eq("club_handle", handle)
    .is("used_at", null)
    .is("off_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(1);
  return !!held && held.length > 0;
}

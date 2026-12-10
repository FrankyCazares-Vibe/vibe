import { NextResponse } from "next/server";

import {
  adminFail,
  logModerationAction,
  requirePlatformAdmin,
} from "@/lib/auth/require-platform-admin";
import { insertNotice } from "@/lib/notify/insert-notice";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };
type Body = { verified?: unknown };

/**
 * POST /api/admin/orgs/[slug]/verify
 * Body: { verified: boolean }
 *
 * Flips orgs.verified — the only knob that matters for Discover ranking
 * (verified orgs sit on top + are exempt from dormancy decay). Platform-
 * admin only; bootstrap by setting `users.is_platform_admin = true` on the
 * founder's row in Supabase SQL editor.
 *
 * `[slug]` IS THE HANDLE, not a slug column — there isn't one. The lookup is
 * `.eq('handle', …)`, same as the sibling hide route, and the log records the
 * org's UUID with the handle alongside it in `meta`.
 *
 * THE GATE IS THE SHARED ONE (`requirePlatformAdmin`), and the limiter matches
 * its sibling's 30 per 10 minutes. It had none before, which made it the one
 * admin write with no ceiling at all.
 *
 * EVERY CHANGE IS LOGGED to `moderation_actions`. Verification is a claim Vibe
 * makes about a club in public, so who made it belongs in the trail.
 *
 * A FLIP TO VERIFIED sends `org_verified` to the owner and officers (Dec 9,
 * 2026), once: verifying a club that already was sends nothing.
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
  if (typeof body.verified !== "boolean") {
    return adminFail(400, "invalid_body", "verified must be a boolean");
  }
  const verified = body.verified;

  const limit = await rateLimit(`admin-org-verify:${gate.userId}`, {
    limit: 30,
    windowSec: 600,
  });
  if (!limit.allowed) {
    return tooManyRequests(limit, "Too many changes at once. Try again shortly.");
  }

  const service = createSupabaseServiceClient();
  // What it was before, so only a real flip to verified sends the notice
  // (a second tap on Verify sends nothing). A failed read sends nothing.
  const { data: before } = await service
    .from("orgs")
    .select("verified")
    .eq("handle", slug)
    .maybeSingle();
  const { data, error } = await service
    .from("orgs")
    .update({ verified })
    .eq("handle", slug)
    .select("id, handle, verified")
    .single();
  if (error || !data) {
    // `.single()` on nothing is PGRST116 — a club that isn't there, not a
    // failure to write. It answered 500 before, which sent the dashboard
    // looking for a bug instead of a typo in the handle.
    if (error?.code === "PGRST116") return adminFail(404, "not_found", "Not found");
    console.error("[admin/orgs/[slug]/verify POST]", error);
    return adminFail(500, "update_failed", "Failed to update verified status");
  }

  const org = data as { id: string; handle: string; verified: boolean };
  const logged = await logModerationAction(service, {
    actorId: gate.userId,
    action: verified ? "org_verify" : "org_unverify",
    targetType: "org",
    targetId: org.id,
    meta: { handle: org.handle },
  });

  // The owner and officers hear it on Otto's desk, and as a push under the
  // club role switch (Dec 9, 2026). Unverifying sends nothing.
  if (verified && before && (before as { verified?: unknown }).verified !== true) {
    await notifyStaff(service, org.id, gate.userId);
  }

  return NextResponse.json({ ok: true, org: data, logged });
}

/** org_verified to the club's owner and officers. Best-effort: never fails the verify. */
async function notifyStaff(
  service: ReturnType<typeof createSupabaseServiceClient>,
  orgId: string,
  adminId: string,
): Promise<void> {
  const { data: staff, error } = await service
    .from("org_members")
    .select("user_id")
    .eq("org_id", orgId)
    .in("role", ["owner", "admin"]);
  if (error) {
    console.error("[admin/orgs/[slug]/verify staff read]", error.code || "no code");
    return;
  }
  const rows = (staff ?? []) as Array<{ user_id: string }>;
  await insertNotice(
    rows.map((row) => ({ userId: row.user_id, type: "org_verified" as const, actorId: adminId, orgId })),
    { service },
  );
}

import { NextResponse } from "next/server";

import { limitFor } from "@/lib/limits/budgets";
import { requireNotRestricted } from "@/lib/moderation/access";
import { insertNotice } from "@/lib/notify/insert-notice";
import { officerGate } from "@/lib/orgs/hidden-gate";
import { ORG_COPY } from "@/lib/orgs/join-copy";
import { isOrgRole, type OrgRole } from "@/lib/orgs/join-state";
import { tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };
type Service = ReturnType<typeof createSupabaseServiceClient>;

/** One ask a day per club, whoever asks. */
const ASK_WINDOW_MS = 24 * 60 * 60 * 1000;
const STAFF_ROLES: readonly OrgRole[] = ["owner", "admin"];
const OFFICER_BUSY = "Too many club changes at once. Try again in a few minutes.";

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, { status });
}

/**
 * The club, and whether this viewer is its owner or an officer. A hidden club
 * answers a non-member 404, like every officer route (officerGate).
 */
async function staffOf(service: Service, slug: string, viewerId: string) {
  const { data: org, error } = await service
    .from("orgs")
    .select("id, verified, hidden_at")
    .eq("handle", slug)
    .maybeSingle();
  if (error) {
    console.error("[orgs/[slug]/verify-request org read]", error.code || "no code");
    return { res: fail(500, "failed", ORG_COPY.verifyAsk.failed) } as const;
  }
  if (!org) return { res: fail(404, "not_found", "Not found") } as const;
  const { data: me } = await service
    .from("org_members")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", viewerId)
    .maybeSingle();
  const raw: unknown = me?.role;
  const gate = officerGate({ hidden: !!org.hidden_at, role: isOrgRole(raw) ? raw : null, allowed: STAFF_ROLES });
  if (gate === "not_found") return { res: fail(404, "not_found", "Not found") } as const;
  if (gate === "forbidden") return { res: fail(403, "officers_only", ORG_COPY.verifyAsk.officersOnly) } as const;
  return { org: org as { id: string; verified: boolean | null } } as const;
}

/** When this club last asked, inside the window; null for not today; "error" when the read failed. */
async function askedSince(service: Service, orgId: string): Promise<string | null | "error"> {
  const since = new Date(Date.now() - ASK_WINDOW_MS).toISOString();
  const { data, error } = await service
    .from("notifications")
    .select("created_at")
    .eq("type", "org_verify_asked")
    .eq("org_id", orgId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) {
    console.error("[orgs/[slug]/verify-request ask read]", error.code || "no code");
    return "error";
  }
  const row = (data ?? [])[0] as { created_at?: string } | undefined;
  return row?.created_at ?? null;
}

async function viewerId(): Promise<string | null> {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/**
 * GET /api/orgs/[slug]/verify-request: the button's first state, for the
 * owner and officers. 200 {ok, verified, asked} (asked = within a day).
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const me = await viewerId();
  if (!me) return fail(401, "unauthorized", "Sign in first.");
  const service = createSupabaseServiceClient();
  const staff = await staffOf(service, slug, me);
  if (staff.res) return staff.res;
  if (staff.org.verified === true) return NextResponse.json({ ok: true, verified: true, asked: false });
  const last = await askedSince(service, staff.org.id);
  if (last === "error") return fail(500, "failed", ORG_COPY.verifyAsk.failed);
  return NextResponse.json({ ok: true, verified: false, asked: last !== null });
}

/**
 * POST /api/orgs/[slug]/verify-request: "Ask Vibe to verify" (Dec 9, 2026).
 *
 * The owner or an officer asks; every Vibe admin (`users.is_platform_admin`,
 * the same flag the admin routes check) gets an `org_verify_asked` notice for
 * the club. AT MOST ONE ASK A DAY PER CLUB, whoever asks: the notices already
 * sent are the record, so a second ask inside the day sends nothing and
 * answers `already: true`. Asking for a club that is verified sends nothing.
 *
 * 200 {ok, asked: true, already?} | {ok, verified: true}. Refusals: 401; 429;
 * the restriction gate's; 404 (no club, or hidden from a non-member); 403
 * officers_only; 500 failed.
 */
export async function POST(_req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const me = await viewerId();
  if (!me) return fail(401, "unauthorized", "Sign in first.");

  const rl = await limitFor("orgOfficer", me);
  if (!rl.allowed) return tooManyRequests(rl, OFFICER_BUSY);
  // The service role skips the policies' restriction check: ask here.
  const restricted = await requireNotRestricted(me);
  if (restricted) return restricted;

  const service = createSupabaseServiceClient();
  const staff = await staffOf(service, slug, me);
  if (staff.res) return staff.res;
  if (staff.org.verified === true) return NextResponse.json({ ok: true, verified: true });

  const last = await askedSince(service, staff.org.id);
  if (last === "error") return fail(500, "failed", ORG_COPY.verifyAsk.failed);
  if (last !== null) return NextResponse.json({ ok: true, asked: true, already: true });

  const { data: admins, error } = await service.from("users").select("id").eq("is_platform_admin", true);
  if (error) {
    console.error("[orgs/[slug]/verify-request admins read]", error.code || "no code");
    return fail(500, "failed", ORG_COPY.verifyAsk.failed);
  }
  // The asker is never told about their own tap (an admin who is also the
  // club's officer): insertNotice skips it too, this keeps the list honest.
  const to = ((admins ?? []) as Array<{ id: string }>).filter((a) => a.id !== me);
  const sent = await insertNotice(
    to.map((a) => ({ userId: a.id, type: "org_verify_asked" as const, actorId: me, orgId: staff.org.id })),
    { service },
  );
  // Nothing landed (the notice kinds' migration not in yet, or a failed
  // write): say so, so the officer can ask again instead of waiting on nobody.
  if (to.length > 0 && sent.inserted === 0) return fail(500, "failed", ORG_COPY.verifyAsk.failed);
  return NextResponse.json({ ok: true, asked: true });
}

import { NextResponse } from "next/server";

import { readClubLog } from "@/lib/club-log/read";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };

/** A paging officer, not a scraper (the followers list's budget). */
const LOG_LIMIT = { limit: 60, windowSec: 60 };

const NO_STORE = { "cache-control": "no-store" };

/** The error shape every org route speaks (`join/route.ts`). */
function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code }, { status, headers: NO_STORE });
}

/**
 * GET /api/orgs/[slug]/log?cursor= — the Club log (Dec 7, 2026): which
 * officer did what with the club's voice and controls, newest first.
 *
 * WHO: the club's current owner and admins only (src/lib/club-log/read.ts).
 * Members, followers and ex-officers get 403. A hidden club is 404 to anyone
 * who isn't an officer of it.
 *
 * WHAT: up to 50 lines per page. No user ids: each line is the actor's label
 * ("Casey", "A former officer"), the verb phrase, and an optional sub-line.
 * Post and Board words are read live; a deleted post's line says so.
 *
 * RESPONSES
 *   200 {ok, lines:[{id, at, actor_label, line, sub, kind}], next_cursor}
 *   400 invalid_cursor · 401 unauthorized · 403 officers_only ·
 *   404 not_found · 429 · 500 request_failed
 */
export async function GET(req: Request, { params }: Params) {
  const { slug } = await params;
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`org-log:${user.id}`, LOG_LIMIT);
  if (!rl.allowed) return tooManyRequests(rl, "Too many tries. Try again in a minute.");

  const service = createSupabaseServiceClient();
  const { data: orgRow, error: orgErr } = await service
    .from("orgs")
    .select("id, hidden_at")
    .eq("handle", slug)
    .maybeSingle();
  if (orgErr) {
    console.error("[orgs/[slug]/log load org]", orgErr.code ?? "no code");
    return fail(500, "request_failed", "Request failed");
  }
  if (!orgRow) return fail(404, "not_found", "Not found");
  const org = orgRow as { id: string; hidden_at: string | null };

  const cursor = new URL(req.url).searchParams.get("cursor");
  const res = await readClubLog({ supabase, service, orgId: org.id, viewerId: user.id, cursor });
  if (!res.ok) {
    if (res.code === "officers_only") {
      // A hidden club stays a 404 to everyone but its officers.
      if (org.hidden_at) return fail(404, "not_found", "Not found");
      return fail(403, "officers_only", "Only the club's owner and officers can see the Club log.");
    }
    if (res.code === "invalid_cursor") return fail(400, "invalid_cursor", "Invalid cursor");
    return fail(500, "request_failed", "Request failed");
  }
  return NextResponse.json({ ok: true, lines: res.lines, next_cursor: res.next_cursor }, { headers: NO_STORE });
}

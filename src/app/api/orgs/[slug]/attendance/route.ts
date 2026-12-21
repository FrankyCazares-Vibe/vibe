import { NextResponse } from "next/server";

import { termStartLabel, termStartMs } from "@/lib/events/term";
import { cleanAttendanceRows } from "@/lib/orgs/attendance-words";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type Params = { params: Promise<{ slug: string }> };

const READ_LIMIT = { limit: 60, windowSec: 60 };

/** Postgres "no such function" and PostgREST's "not in the schema cache": the migration isn't in yet. */
const MISSING_FUNCTION = new Set(["42883", "PGRST202"]);

/**
 * GET /api/orgs/[slug]/attendance: how many of the club's events this term
 * each member checked in at (Dec 16, 2026; design call c, SPEC section 3).
 *
 * The club is found the way the members route finds it: by handle with the
 * service role, a stranger gets 404 on a hidden club and 403 `members_only`
 * on any other. The service role reads `orgs` and `org_members` only.
 *
 * THE COUNTS COME FROM THE VIEWER'S OWN CLIENT. service_role has no grant on
 * `event_checkins`; `club_term_attendance(p_org_id, p_since)` is a SECURITY
 * DEFINER function that owns that read and decides on `auth.uid()`: the
 * club's owner and officers get one row per current member (members with an
 * active account restriction left out), any other member only their own row,
 * everyone else nothing. This route adds no rows and widens nothing.
 *
 * `p_since` is the term's start (Aug 1 or Jan 1 in campus time, term.ts).
 *
 * 200 {ok, available, since_label, rows: [{user_id, came}], mine}: `mine`
 * is the viewer's own number or null; `available: false` (no rows) before
 * the migration is in place, so a screen draws nothing rather than failing.
 * Refusals: 401; 403 members_only; 404; 429; 500 load_failed.
 */
export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const { slug } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sign in first.", code: "unauthorized" }, { status: 401 });
  }

  const rl = await rateLimit(`org-attendance:${user.id}`, READ_LIMIT);
  if (!rl.allowed) return tooManyRequests(rl, "Too many requests. Try again in a minute.");

  const service = createSupabaseServiceClient();
  const { data: org, error: orgErr } = await service.from("orgs").select("id, hidden_at").eq("handle", slug).maybeSingle();
  if (orgErr) return failed("club read", orgErr);
  if (!org) return notFound();

  const { data: viewer, error: memberErr } = await service
    .from("org_members")
    .select("role")
    .eq("org_id", org.id)
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) return failed("membership read", memberErr);
  if (!viewer) {
    if (org.hidden_at) return notFound();
    return NextResponse.json({ ok: false, error: "Members only", code: "members_only" }, { status: 403 });
  }

  const nowMs = Date.now();
  const sinceLabel = termStartLabel(nowMs);
  const { data, error } = await supabase.rpc("club_term_attendance", {
    p_org_id: org.id,
    p_since: new Date(termStartMs(nowMs)).toISOString(),
  });
  if (error) {
    if (MISSING_FUNCTION.has(String((error as { code?: unknown }).code ?? ""))) {
      return NextResponse.json({ ok: true, available: false, since_label: sinceLabel, rows: [], mine: null });
    }
    return failed("attendance read", error);
  }

  const rows = cleanAttendanceRows(data);
  const mine = rows.find((r) => r.user_id === user.id)?.came ?? null;
  return NextResponse.json({ ok: true, available: true, since_label: sinceLabel, rows, mine });
}

function notFound(): Response {
  return NextResponse.json({ ok: false, error: "Not found", code: "not_found" }, { status: 404 });
}

function failed(what: string, error: unknown): Response {
  console.error(`[orgs/[slug]/attendance GET] ${what}`, error);
  return NextResponse.json(
    { ok: false, error: "Couldn't load who came.", code: "load_failed" },
    { status: 500 },
  );
}

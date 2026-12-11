import { NextResponse } from "next/server";

import { isUuid } from "@/lib/pgrest";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

/** How many of the club's events one answer carries (the sheet shows 2 rows and 3 places). */
const RECENT_LIMIT = 10;
/** The only columns read and answered: no creator, no cover key, no description. */
const RECENT_COLUMNS = "id,title,starts_at,ends_at,location";

/** One of the club's own events, as "Post one again" and the place offers read it. */
export type RecentClubEvent = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  location: string | null;
};

export type RecentClubEventsResponse =
  | { ok: true; events: RecentClubEvent[] }
  | { ok: false; error: string; code: string };

/**
 * Every answer, refusals included, says no-store: it is one officer's view of
 * their own club, so nothing between may keep it.
 */
function json(body: RecentClubEventsResponse, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(status: number, code: string, error: string) {
  return json({ ok: false, error, code }, status);
}

/**
 * GET /api/events/recent?org_id=<uuid> -> { ok: true, events }
 *
 * The club's own events, newest POSTED first, at most 10: what the New event
 * sheet's "Post one again" rows and the place offers are made from. Ended and
 * upcoming alike, members-only included, because only the club's officers can
 * read it. "Newest" is when it was posted (created_at), not when it starts, so
 * an event set far ahead doesn't push last week's out.
 *
 * WHO. The same people POST /api/events lets post for the club: a CURRENT
 * owner or admin (officer) of a checked club that moderators haven't hidden.
 * A missing or hidden club is 404 for everyone (as POST); anyone else is 403
 * org_role_required before the checked rule, so a stranger learns nothing
 * more than that the club exists; an officer of an unchecked club gets 403
 * org_unverified, since that club can't post one again anyway.
 *
 * SERVICE role, like POST's checks: `org_members` hides a roster from
 * non-members and `orgs_select` a private club. The events read runs only
 * after the officer check, scoped to this club, and asks for five columns:
 * never creator_id or cover_key.
 *
 * No moderation gate: it only reads, and a restricted account may read
 * (src/proxy.ts). Limited per account: the sheet asks once when it opens and
 * once per club change.
 *
 * 400 org_required · 401 unauthorized · 404 not_found · 403 org_role_required
 * · 403 org_unverified · 429 · 500 request_failed.
 */
export async function GET(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`event-recent:${user.id}`, { limit: 120, windowSec: 600 });
  if (!rl.allowed) {
    // The shared 429 sets only its type and retry-after; every answer here says no-store.
    const limited = tooManyRequests(rl);
    limited.headers.set("Cache-Control", "no-store");
    return limited;
  }

  const rawOrgId = (new URL(req.url).searchParams.get("org_id") ?? "").trim();
  // A malformed id would reach PostgREST as 22P02 and answer 500.
  if (!isUuid(rawOrgId)) return fail(400, "org_required", "Pick a club for this event.");
  // As the database prints a uuid.
  const orgId = rawOrgId.toLowerCase();

  if (!isSupabaseServiceConfigured()) {
    console.error("[events/recent] service role not configured");
    return fail(500, "request_failed", "Request failed");
  }
  const service = createSupabaseServiceClient();
  const [{ data: org, error: orgErr }, { data: membership, error: mErr }] = await Promise.all([
    service.from("orgs").select("id,verified,hidden_at").eq("id", orgId).maybeSingle(),
    service.from("org_members").select("role").eq("org_id", orgId).eq("user_id", user.id).maybeSingle(),
  ]);
  if (orgErr || mErr) {
    // Codes only: the messages can carry ids.
    console.error("[events/recent club]", orgErr?.code ?? null, mErr?.code ?? null);
    return fail(500, "request_failed", "Request failed");
  }
  if (!org || org.hidden_at) return fail(404, "not_found", "That club isn't available.");
  const role = membership?.role ?? null;
  if (role !== "owner" && role !== "admin") {
    return fail(403, "org_role_required", "You can't post events for that club.");
  }
  if (!org.verified) return fail(403, "org_unverified", "Only a checked club can post events.");

  const { data: rows, error } = await service
    .from("events")
    .select(RECENT_COLUMNS)
    .eq("org_id", orgId)
    // A hidden event (deleted after it ended, call 14) is never offered again.
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(RECENT_LIMIT);
  if (error) {
    console.error("[events/recent read]", error.code ?? null);
    return fail(500, "request_failed", "Request failed");
  }

  // Only the five keys leave, whatever the read returned.
  const events: RecentClubEvent[] = ((rows ?? []) as unknown as Record<string, unknown>[]).flatMap((r) =>
    typeof r.id === "string" &&
    typeof r.title === "string" &&
    typeof r.starts_at === "string" &&
    typeof r.ends_at === "string"
      ? [
          {
            id: r.id,
            title: r.title,
            starts_at: r.starts_at,
            ends_at: r.ends_at,
            location: typeof r.location === "string" ? r.location : null,
          },
        ]
      : [],
  );
  return json({ ok: true, events });
}

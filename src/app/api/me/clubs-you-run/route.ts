import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { orgAssetProxyUrl } from "@/lib/org-asset-url";
import type { ClubYouRun } from "@/lib/orgs/club-switch";
import { loadVisibleOrgCards } from "@/lib/orgs/following";
import { storedClubTitle } from "@/lib/profile/club-flair";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { loadHiddenUsers } from "@/lib/safety/hidden-users";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

type RunRow = { org_id: string; role: unknown; title: unknown };

const LIST_LIMIT = { limit: 60, windowSec: 60 };
/** Nobody runs this many clubs; the cap keeps the card read's URL short. */
const RUN_MAX = 50;
/** Pending requests read at most, across every club I run, counted in code. */
const REQUESTS_MAX = 1000;

/**
 * Each club's Board id, for clubs this person runs only (the caller passes
 * just those). Any failure is an empty map: no Board row, never a failed
 * route. A club with two Boards (none should) keeps the first one read.
 */
async function loadBoardIds(service: SupabaseClient, orgIds: string[]): Promise<Map<string, string>> {
  const byOrg = new Map<string, string>();
  if (orgIds.length === 0) return byOrg;
  try {
    const { data, error } = await service
      .from("channels")
      .select("id, org_id")
      .eq("kind", "board")
      .in("org_id", orgIds)
      .limit(RUN_MAX * 2);
    if (error) {
      console.error("[me/clubs-you-run boards]", error.code, error.message);
      return byOrg;
    }
    for (const row of (data ?? []) as { id?: unknown; org_id?: unknown }[]) {
      if (typeof row.id !== "string" || typeof row.org_id !== "string") continue;
      if (!byOrg.has(row.org_id)) byOrg.set(row.org_id, row.id);
    }
  } catch (e) {
    console.error("[me/clubs-you-run boards]", e);
  }
  return byOrg;
}

function fail(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, error, code }, { status });
}

/**
 * GET /api/me/clubs-you-run — the clubs I'm the owner or an officer of, for
 * the phone's club switcher, the Profile tab's dot and the desktop "Clubs you
 * run" lines (wave 2, WAVE2-DESIGN.md C2). Only ever the signed-in person's
 * own rows.
 *
 * WHICH CLIENT. My memberships are a SERVICE read filtered to my id, the same
 * as `/api/me/clubs`. The pending requests are a service read too, limited to
 * clubs that read just proved I run, minus anyone in a block pair with me
 * (as `/api/orgs/[slug]/requests` lists them); only their number leaves the
 * server, never who asked. Clubs Vibe hid (the test clubs among them) are left out:
 * there is no page to switch to.
 *
 * `requests` is null when its read failed, so the dot and "n to review" stay
 * off rather than say 0 for a club that has people waiting.
 *
 * `event_requests` (Dec 11, 2026) is the waiting requests to go to the club's
 * By request events that haven't ended and weren't deleted, the same rows
 * and block pairs as `loadOfficerCounts`. The client adds it to `requests`.
 * Null when that read failed (the client then adds nothing).
 *
 * `verified` is the club's check (`orgs.verified`, read with the club cards):
 * only a checked club may hold events. `board_id` is the club's Board
 * (`channels`, kind 'board'), a service read limited to the clubs that first
 * read proved I run, for the phone Campus feed's "Post as." sheet (Dec 7,
 * Door C) to open the Board. A failed Board read is null for every club and
 * never fails the route: the sheet just leaves the Board row out.
 *
 * RESPONSES
 *   200 {ok, clubs:[{org_id, handle, name, logo_url, role, title, requests, event_requests, verified, board_id}]}
 *       owner rows first, then by name
 *   401 unauthorized · 429 · 500 request_failed
 */
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail(401, "unauthorized", "Unauthorized");

  const rl = await rateLimit(`me-clubs-run:${user.id}`, LIST_LIMIT);
  if (!rl.allowed) return tooManyRequests(rl, "Too many tries. Try again in a minute.");

  const service = createSupabaseServiceClient();
  const runRes = await service
    .from("org_members")
    .select("org_id, role, title")
    .eq("user_id", user.id)
    .in("role", ["owner", "admin"])
    .limit(RUN_MAX);
  if (runRes.error) {
    console.error("[me/clubs-you-run read]", runRes.error);
    return fail(500, "request_failed", "Request failed");
  }
  const rows = ((runRes.data ?? []) as RunRow[]).filter((r) => r.role === "owner" || r.role === "admin");
  if (rows.length === 0) return NextResponse.json({ ok: true, clubs: [] });

  const cards = await loadVisibleOrgCards(service, rows.map((r) => r.org_id));
  if (!cards.ok) return fail(500, "request_failed", "Request failed");
  const visible = rows.filter((r) => cards.byId.has(r.org_id));
  if (visible.length === 0) return NextResponse.json({ ok: true, clubs: [] });

  // The officers' request list leaves out anyone in a block pair with the
  // officer reading it, either way (blocks only, not mutes: the requests
  // route), so this count does too, or "1 to review" would tell an officer
  // that someone who blocked them asked. Blocks are read with MY client
  // (RLS shows both directions of my own). Either read failing: unknown.
  const visibleIds = visible.map((r) => r.org_id);
  const [pendingRes, asksRes, hiddenRes, boards] = await Promise.all([
    service
      .from("org_join_requests")
      .select("org_id, user_id")
      .eq("status", "pending")
      .in("org_id", visibleIds)
      .limit(REQUESTS_MAX),
    service
      .from("event_requests")
      .select("user_id, events!inner(org_id)")
      .eq("status", "pending")
      .in("events.org_id", visibleIds)
      .gt("events.ends_at", new Date().toISOString())
      .is("events.deleted_at", null)
      .limit(REQUESTS_MAX),
    loadHiddenUsers(supabase, user.id),
    loadBoardIds(service, visibleIds),
  ]);
  let pending: Map<string, number> | null = null;
  if (pendingRes.error || !hiddenRes.ok) {
    console.error("[me/clubs-you-run requests]", pendingRes.error ?? (hiddenRes.ok ? null : hiddenRes.error));
  } else {
    const blocked = hiddenRes.hidden.blocked;
    pending = new Map();
    for (const r of (pendingRes.data ?? []) as { org_id: string; user_id: string }[]) {
      if (blocked.has(r.user_id)) continue;
      pending.set(r.org_id, (pending.get(r.org_id) ?? 0) + 1);
    }
  }
  let asks: Map<string, number> | null = null;
  if (asksRes.error || !hiddenRes.ok) {
    console.error("[me/clubs-you-run event requests]", asksRes.error?.code ?? "hidden users");
  } else {
    const blocked = hiddenRes.hidden.blocked;
    asks = new Map();
    for (const r of (asksRes.data ?? []) as { user_id?: unknown; events?: unknown }[]) {
      const ev = (Array.isArray(r.events) ? r.events[0] : r.events) as { org_id?: unknown } | null | undefined;
      if (typeof r.user_id !== "string" || typeof ev?.org_id !== "string") continue;
      if (blocked.has(r.user_id)) continue;
      asks.set(ev.org_id, (asks.get(ev.org_id) ?? 0) + 1);
    }
  }

  const clubs: ClubYouRun[] = visible
    .flatMap((r) => {
      const org = cards.byId.get(r.org_id);
      if (!org) return [];
      const role: ClubYouRun["role"] = r.role === "owner" ? "owner" : "admin";
      return [
        {
          org_id: org.id,
          handle: org.handle,
          name: org.name,
          logo_url: orgAssetProxyUrl(org.handle, org.logo_url, "logo"),
          role,
          title: storedClubTitle(r.title),
          requests: pending ? (pending.get(org.id) ?? 0) : null,
          event_requests: asks ? (asks.get(org.id) ?? 0) : null,
          verified: org.verified === true,
          board_id: boards.get(org.id) ?? null,
        },
      ];
    })
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
      return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
    });

  return NextResponse.json({ ok: true, clubs });
}

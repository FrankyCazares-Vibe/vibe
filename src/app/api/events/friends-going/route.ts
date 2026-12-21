import { NextResponse } from "next/server";

import { groupFriendsGoing, parseEventIds, type FriendsGoingResponse } from "@/lib/events/friends-going";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * GET /api/events/friends-going?ids=a,b,c (Dec 16, 2026; SPEC section 2)
 * → `{ ok, events: { [eventId]: { total, people: [{ handle, name, avatar }] } } }`.
 *
 * Up to 60 event ids. Events with nobody to show are left out. The
 * database's `event_friends_going` decides who shows, on the VIEWER's own
 * client (it reads auth.uid()): people the viewer follows each other with,
 * who turned on "Show friends when I'm going", whose answer is Going, on
 * events the viewer can see, with no block either way, no mute and no
 * account restriction. Never the service client: that would have no viewer.
 * No account ids go to the browser.
 *
 * Read limit: a DAY window on purpose, as the other event reads, so the
 * count says only that an account looked at events that day, never when.
 */

const READ_BUDGET = { limit: 2000, windowSec: 86_400 } as const;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(req: Request) {
  // Signed out is a 401 whatever was asked: the function would answer nothing anyway.
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) return json({ ok: false, code: "unauthorized", error: "Unauthorized" }, 401);

  const ids = parseEventIds(new URL(req.url).searchParams.get("ids"));
  if (ids === null) return json({ ok: false, code: "invalid_event_ids", error: "Up to 60 event ids" }, 400);

  const rl = await rateLimit(`friends-going-read:${user.id}`, READ_BUDGET);
  if (!rl.allowed) return tooManyRequests(rl);

  if (ids.length === 0) return json({ ok: true, events: {} } satisfies FriendsGoingResponse);

  const { data, error } = await supabase.rpc("event_friends_going", { p_event_ids: ids });
  if (error) {
    console.error("[events/friends-going]", error.code, error.message);
    return json({ ok: false, code: "request_failed", error: "Request failed" }, 500);
  }
  // Only the events asked for, whatever came back.
  const asked = new Set(ids);
  const events: FriendsGoingResponse["events"] = {};
  for (const [id, fg] of Object.entries(groupFriendsGoing(data))) {
    if (asked.has(id) && fg.total > 0) events[id] = fg;
  }
  return json({ ok: true, events } satisfies FriendsGoingResponse);
}

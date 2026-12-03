import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

const DAY_MS = 86_400_000;

/**
 * True when this account's question was answered for it by New link: its
 * sign-up holds a place on a members' link from the last 30 days, not
 * joined, already answered, and the club's officers changed that link (New
 * link, off or on) after the sign-up came through it.
 *
 * New link counts every open place on the link as answered
 * (renewMembersLinkCode in src/lib/club-links/store.ts). A welcome page
 * opened before that still shows "Join <club>?", and with nothing waiting
 * both buttons would fail. The redeem route treats such a place like a
 * turned-off link instead: Join says the link was turned off, and Not now
 * goes to Campus. A place doesn't note who answered it, so this goes by the
 * link's last change. Reads only. Never throws: false when a read fails.
 */
export async function answeredAfterLinkChanged(service: SupabaseClient, userId: string): Promise<boolean> {
  try {
    const { data, error } = await service
      .from("club_link_uses")
      .select("link_id, claimed_at, dismissed_at")
      .eq("user_id", userId)
      .gt("claimed_at", new Date(Date.now() - 30 * DAY_MS).toISOString())
      .is("joined_at", null)
      .order("claimed_at", { ascending: false })
      .limit(5);
    if (error) {
      console.error("[club-links] answered place", error.message);
      return false;
    }
    const places = ((data ?? []) as { link_id: string; claimed_at: string; dismissed_at: string | null }[]).filter(
      (p) => p.dismissed_at !== null,
    );
    for (const place of places) {
      const { data: link, error: linkErr } = await service
        .from("club_links")
        .select("kind, updated_at")
        .eq("id", place.link_id)
        .maybeSingle();
      if (linkErr) {
        console.error("[club-links] answered place (link)", linkErr.message);
        return false;
      }
      const l = link as { kind?: unknown; updated_at?: unknown } | null;
      if (l?.kind === "members" && typeof l.updated_at === "string" && Date.parse(l.updated_at) > Date.parse(place.claimed_at)) {
        return true;
      }
    }
    return false;
  } catch (e) {
    console.error("[club-links] answered place", e);
    return false;
  }
}

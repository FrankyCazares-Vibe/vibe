import type { SupabaseClient } from "@supabase/supabase-js";

import { REQUEST_COPY } from "@/lib/events/request-copy";
import { FOLLOWER_COUNT_FLOOR } from "@/lib/orgs/following";
import { isUuid } from "@/lib/pgrest";

/**
 * The numbers a club's officers see on its page (the club's view, wave 2;
 * handoffs/2026-10-20-club-view/WAVE2-DESIGN.md C7): the header's two counts,
 * exact for them, and the "needs you" line under it ("2 want to join · 3
 * asking to go · +6 followers this week"; the asks are requests to go to the
 * club's By request events, Dec 11, 2026).
 *
 * SERVER ONLY, with the SERVICE client (the COUNTS RULE in `following.ts`:
 * under a user's client these reads are 1-or-0). No `import "server-only"`,
 * so `officer-counts.test.ts` loads it under `node --test`; nothing here
 * creates a client. Nothing throws: a failed read is logged and answers null,
 * and a null is never shown as zero.
 */

export type OfficerCounts = {
  pendingRequests: number | null;
  /** Requests to go still waiting on the club's events that haven't ended and weren't deleted. */
  pendingEventRequests: number | null;
  newFollowersThisWeek: number | null;
};

/**
 * "This week": people who first followed in the last 7 days
 * (`org_followers.first_followed_at`), so an unfollow and a follow back never
 * count twice. Only current followers: the row goes when they unfollow.
 */
export const NEW_FOLLOWER_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A head count as PostgREST sends it, or null. */
function asCount(count: unknown): number | null {
  return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null;
}

type HeadQuery = PromiseLike<{ count: number | null; error: unknown }>;

async function headCount(label: string, query: () => HeadQuery): Promise<number | null> {
  try {
    const { count, error } = await query();
    if (error) {
      console.error(`[orgs/officer-counts ${label}]`, error);
      return null;
    }
    return asCount(count);
  } catch (err) {
    console.error(`[orgs/officer-counts ${label}]`, err);
    return null;
  }
}

/** The roles that run a club (join-state.ts SETTINGS_ROLES, kept here so the test loads no more). */
const STAFF_ROLES = ["owner", "admin"] as const;

/**
 * The club's owner and officers, or null when the read failed. Their own
 * follows are not news to them: joining follows a club by itself (the
 * `org_members_imply_follow` trigger), so a club's founder used to read
 * "+1 follower this week" on day one (Dec 10, 2026, walk R18).
 */
async function loadStaffIds(service: SupabaseClient, orgId: string): Promise<string[] | null> {
  try {
    const { data, error } = await service
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .in("role", [...STAFF_ROLES]);
    if (error) {
      console.error("[orgs/officer-counts staff]", error);
      return null;
    }
    if (!Array.isArray(data)) return null;
    return (data as { user_id?: unknown }[])
      .map((r) => r.user_id)
      .filter((id): id is string => typeof id === "string");
  } catch (err) {
    console.error("[orgs/officer-counts staff]", err);
    return null;
  }
}

/** The `not user_id in (...)` list: uuids only, each once, never anything else sent. */
export function excludedIdList(...groups: Iterable<string>[]): string[] {
  const all = new Set<string>();
  for (const g of groups) for (const id of g) all.add(id);
  return [...all].filter(isUuid);
}

/**
 * Two head-count reads with the service client; each null when its read
 * failed. `excludeUserIds` (optional) leaves people out of both counts: pass
 * the viewing officer's block pairs (`loadHiddenUsers(...).hidden.blocked`) so
 * the line never counts a request or a follower the officer's own lists hide
 * from them (the requests and followers routes' BLOCKS rule), which would tell
 * them someone who blocked them asked or followed. Ids that aren't uuids are
 * dropped, never sent.
 *
 * The new-followers count also leaves out the club's own owner and officers
 * (walk R18): their follow came with running the club. If that read fails,
 * the count is null (no line), never one that counts them.
 *
 * The asks to go (Dec 11, 2026): waiting `event_requests` on this club's
 * events that haven't ended and weren't deleted (hidden), with the same
 * block pairs left out, as the event's Requests list leaves them out.
 */
export async function loadOfficerCounts(
  service: SupabaseClient,
  orgId: string,
  nowMs: number,
  excludeUserIds?: Iterable<string>,
): Promise<OfficerCounts> {
  const excluded = excludedIdList(excludeUserIds ?? []);
  const pending = headCount("pending", () => {
    let q = service
      .from("org_join_requests")
      .select("id", { count: "exact", head: true })
      .eq("org_id", orgId)
      .eq("status", "pending");
    if (excluded.length > 0) q = q.not("user_id", "in", `(${excluded.join(",")})`);
    return q;
  });
  const since = Number.isFinite(nowMs) ? new Date(nowMs - NEW_FOLLOWER_WINDOW_MS).toISOString() : null;
  const followers = since
    ? loadStaffIds(service, orgId).then((staff) => {
        if (staff === null) return null;
        const left = excludedIdList(excluded, staff);
        return headCount("followers", () => {
          let q = service
            .from("org_followers")
            .select("id", { count: "exact", head: true })
            .eq("org_id", orgId)
            .gte("first_followed_at", since);
          if (left.length > 0) q = q.not("user_id", "in", `(${left.join(",")})`);
          return q;
        });
      })
    : Promise.resolve(null);
  const nowIso = Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : null;
  const asks = nowIso
    ? headCount("event asks", () => {
        let q = service
          .from("event_requests")
          .select("event_id, events!inner(id)", { count: "exact", head: true })
          .eq("status", "pending")
          .eq("events.org_id", orgId)
          .gt("events.ends_at", nowIso)
          .is("events.deleted_at", null);
        if (excluded.length > 0) q = q.not("user_id", "in", `(${excluded.join(",")})`);
        return q;
      })
    : Promise.resolve(null);
  const [pendingRequests, pendingEventRequests, newFollowersThisWeek] = await Promise.all([pending, asks, followers]);
  return { pendingRequests, pendingEventRequests, newFollowersThisWeek };
}

/** The header's number: exact for officers, else null below FOLLOWER_COUNT_FLOOR (5); null stays null. */
export function headerCount(raw: number | null, exact: boolean): number | null {
  const n = asCount(raw);
  if (n === null) return null;
  if (exact) return n;
  return n < FOLLOWER_COUNT_FLOOR ? null : n;
}

const fmt = (n: number) => n.toLocaleString("en-US");

/**
 * "2 want to join · 3 asking to go · +6 followers this week" (that order), or
 * null when all are 0 or unknown. "1 wants to join", "1 asking to go".
 */
export function needsYouText(
  c: Omit<OfficerCounts, "pendingEventRequests"> & { pendingEventRequests?: number | null },
): string | null {
  const pending = asCount(c.pendingRequests) ?? 0;
  const asks = asCount(c.pendingEventRequests) ?? 0;
  const fresh = asCount(c.newFollowersThisWeek) ?? 0;
  const parts: string[] = [];
  if (pending > 0) parts.push(`${fmt(pending)} ${pending === 1 ? "wants" : "want"} to join`);
  if (asks > 0) parts.push(REQUEST_COPY.askingLine(asks));
  if (fresh > 0) parts.push(`+${fmt(fresh)} ${fresh === 1 ? "follower" : "followers"} this week`);
  return parts.length > 0 ? parts.join(" · ") : null;
}

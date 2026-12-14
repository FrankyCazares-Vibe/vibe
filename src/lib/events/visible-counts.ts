/**
 * Counts that agree with the lists (D1, Dec 12, 2026): an event's numbers
 * leave out every account with a restriction in force right now (suspended
 * or banned), the way the attendee list already does through RLS
 * (`users_select_authenticated` hides a restricted person's row, and the list
 * embeds users with `!inner`).
 *
 * `event_rsvp_counts`, the door's feed (`event_checkin_door`) and the chat's
 * service-role tallies count raw rows, so a suspended student's Going made
 * the card say "8 going" while the sheet said "Going · 7". One service-role
 * read of who is restricted now (usually nobody, and then nothing else runs),
 * then their RSVPs (and, for the door, their check-ins) per event, subtracted
 * wherever one of those numbers is read.
 *
 * NOT `event_checkin_state`: since 20261214100000 the database leaves
 * restricted accounts out of "N checked in" itself, before its from-5 floor,
 * for every viewer. Subtracting from that number would take them off twice.
 *
 * WHAT LEAVES: numbers only. The restricted ids never leave this module's
 * callers, and only ids are read. A failed read fails OPEN to today's
 * numbers for that kind (counts, never identities: the lists stay filtered
 * by RLS either way), logged with the error code only.
 *
 * WHO READS WHAT (walk fix, Dec 12, 2026): restrictions and RSVPs through the
 * service role; check-ins through the viewer's own client (`CheckinReader`),
 * because the service role has no grant on `event_checkins`. The first build
 * read them with the service role, got 42501 in every environment, and threw
 * the RSVP tally away with it, so no count moved.
 *
 * No "server-only" (tests load it directly); the service client is handed in.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingRestrictionsStore } from "@/lib/club-routes/club-posts";

/** The most restriction rows one read takes (far above any real day's count). */
export const RESTRICTED_READ_MAX = 500;

export type HiddenTally = { going: number; maybe: number; checkins: number };

type ErrorLike = { code?: unknown; message?: unknown } | null | undefined;

/** The code only: the messages of these reads can carry ids. */
function logCode(what: string, error: ErrorLike | unknown): void {
  const code =
    error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "threw";
  console.error(`[visible-counts ${what}]`, { code });
}

/**
 * Who has a restriction in force now: not lifted, started, and either
 * permanent or not yet run out (the `user_visible()` rule, read-time expiry
 * as everywhere else). A missing table is nobody; any other failure is also
 * nobody (fail open to today's numbers), logged by code.
 */
export async function loadRestrictedIds(service: SupabaseClient): Promise<Set<string>> {
  const nowIso = new Date().toISOString();
  try {
    const { data, error } = await service
      .from("account_restrictions")
      .select("user_id")
      // A deleted account's ban outlives it with a null id: skip those, so
      // they never use up the cap below.
      .not("user_id", "is", null)
      .is("lifted_at", null)
      .lte("starts_at", nowIso)
      .or(`ends_at.is.null,ends_at.gt.${nowIso}`)
      .limit(RESTRICTED_READ_MAX);
    if (error) {
      if (!isMissingRestrictionsStore(error as ErrorLike)) logCode("restricted", error);
      return new Set();
    }
    const out = new Set<string>();
    for (const row of (data ?? []) as Array<{ user_id?: unknown }>) {
      if (typeof row.user_id === "string" && row.user_id) out.add(row.user_id.toLowerCase());
    }
    return out;
  } catch (err) {
    logCode("restricted", err);
    return new Set();
  }
}

/**
 * Just what reads `event_checkins`: the VIEWER's own client. The service role
 * has no grant on that table (20261019120000:207 revokes it, nothing grants it
 * back: a service-role read is 42501), so the restricted people's check-ins
 * come through the viewer's RLS (`event_checkins_select_own_or_manager`): every
 * row at events they manage, else their own. Only the door passes one, and
 * only its managers see the door.
 */
export type CheckinReader = Pick<SupabaseClient, "from">;

/**
 * Per event, the Going / Interested RSVPs (service role) and the check-ins
 * (the viewer's client, `checkins`; none without it) of accounts restricted
 * now. Nobody restricted: exactly one read and an empty map. Pass
 * `restricted` when the caller already read it (one read per call).
 * Each read fails on its own: a failed one counts nothing (today's numbers
 * for that kind), logged by code, and the other still counts.
 */
export async function loadHiddenTallies(
  service: SupabaseClient,
  eventIds: readonly string[],
  restricted?: ReadonlySet<string>,
  checkins?: CheckinReader,
): Promise<Map<string, HiddenTally>> {
  const out = new Map<string, HiddenTally>();
  const ids = [...new Set(eventIds.filter((id) => typeof id === "string" && id))];
  if (ids.length === 0) return out;
  const who = restricted ?? (await loadRestrictedIds(service));
  if (who.size === 0) return out;
  const users = [...who];
  const slot = (eventId: string): HiddenTally => {
    let t = out.get(eventId);
    if (!t) out.set(eventId, (t = { going: 0, maybe: 0, checkins: 0 }));
    return t;
  };
  /** One read's rows, or none (logged by code) when it failed or threw. */
  const rowsOf = async (what: string, read: PromiseLike<{ data: unknown; error: unknown }>): Promise<unknown[]> => {
    try {
      const res = await read;
      if (res.error) {
        logCode(`hidden ${what}`, res.error);
        return [];
      }
      return Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      logCode(`hidden ${what}`, err);
      return [];
    }
  };
  const [rsvpRows, checkinRows] = await Promise.all([
    rowsOf(
      "rsvps",
      service
        .from("rsvps")
        .select("event_id,status")
        .in("event_id", ids)
        .in("user_id", users)
        .in("status", ["going", "maybe"]),
    ),
    checkins
      ? rowsOf("checkins", checkins.from("event_checkins").select("event_id").in("event_id", ids).in("user_id", users))
      : Promise.resolve([] as unknown[]),
  ]);
  for (const row of rsvpRows as Array<{ event_id?: unknown; status?: unknown }>) {
    if (typeof row?.event_id !== "string") continue;
    if (row.status === "going") slot(row.event_id).going += 1;
    else if (row.status === "maybe") slot(row.event_id).maybe += 1;
  }
  for (const row of checkinRows as Array<{ event_id?: unknown }>) {
    if (typeof row?.event_id === "string") slot(row.event_id).checkins += 1;
  }
  return out;
}

/** A count less the hidden ones, never below 0. */
export function lessHidden(n: number, minus: number | undefined): number {
  return Math.max(0, n - (minus ?? 0));
}

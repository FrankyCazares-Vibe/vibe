/**
 * `eventRefsFor` (handoffs/chat-redesign/wave-2-contracts.md 5.5): one
 * `EventRef` builder for every read (the Event cards of a page, the inbox's
 * `next_event`, the space's rooms and `up_next`, the calendar's three
 * fields).
 *
 * Service role, three reads for the whole list — `rsvps` (skipped with
 * `counts: false`), `channels`, `channel_members` — plus the viewer's
 * `org_members` rows for the events' clubs. Then per event: `state` by
 * `roomState`; `room_id` = the room's id when the viewer holds a row on it
 * OR is an owner / admin of the club (the rule of `can_view_org_channel`'s
 * event arm, DM:3.6), else null; `viewer_status` from the viewer's own RSVP;
 * `going_count` / `maybe_count` from all RSVPs; `location` "" when null;
 * `visibility` from the row given (Oct 22, 2026: "Members only" events), so
 * every caller's event select names `visibility` (EVENT_REF_COLUMNS); a row
 * without it reads as "everyone", the column's default.
 * By request events and hidden events (Dec 11, 2026; 20261211180000): the
 * ref carries `admission`, the viewer's own `viewer_request` (a service read
 * of `event_requests` by the viewer's id, only when some event of the list is
 * By request) and `viewer_ask` (`viewerAskFor`: host members never ask). A
 * HIDDEN event (`deleted_at` set, call 14) gets no ref at all: every caller
 * then shows it as gone, as a cancelled one. EVENT_REF_COLUMNS names both new
 * columns, so a caller's select hands them in.
 * `null` on any failed read (logged). Not `event_rsvp_counts()`: it applies
 * `event_visible` to the caller and the service role has no `auth.uid()`.
 *
 * On a database without migration A (`channels.event_id` missing) the
 * `channels` read fails: null, one log line (contract 3.10, the calendar row).
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { eventAdmissionOf, eventRequestStatusOf, viewerAskFor, type EventRequestStatus } from "@/lib/events/admission";
import { eventVisibilityOf } from "@/lib/events/validate";
import { lessHidden, loadHiddenTallies, loadRestrictedIds, type HiddenTally } from "@/lib/events/visible-counts";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

import { BOARD_POSTER_ROLES, isClubRole } from "./room-rules";
import { roomState } from "./room-state";
import { isMissingChatSchema, warnMissingChatSchemaOnce } from "./schema";
import type { EventRef } from "./types";

export type EventRow = {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  location: string | null;
  org_id: string | null;
  /** "everyone" | "members" | "invited" (20261211180000); left out = "everyone". */
  visibility?: string | null;
  /** "open" | "request" (20261211180000); left out = "open". */
  admission?: string | null;
  /** Set = hidden (call 14): no ref is built for it. */
  deleted_at?: string | null;
};

/** What `eventRefsFor` needs of an event, for every caller's `events` select. */
export const EVENT_REF_COLUMNS = "id, title, starts_at, ends_at, location, org_id, visibility, admission, deleted_at";

/** True for a row whose event was deleted after it ended or once people checked in (call 14). */
export function eventRowHidden(row: { deleted_at?: unknown } | null | undefined): boolean {
  return typeof row?.deleted_at === "string" && row.deleted_at !== "";
}

const TAG = "chat/event-refs";

/** Ids sent in one `in (...)` filter: keeps the request line well under the proxy's limit. */
const IDS_PER_READ = 100;

/** Going and maybe RSVPs read in one go per chunk of events; past this the counts are asked apart. */
const RSVPS_READ_MAX = 500;

type Status = "going" | "maybe";

type Tally = { going: Map<string, number>; maybe: Map<string, number>; mine: Map<string, Status> };

function inChunks<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) chunks.push(items.slice(start, start + size));
  return chunks;
}

/** The service-role client, or null (said in the log) where the key is not set. Never throws. */
function serviceOrNull(): SupabaseClient | null {
  if (!isSupabaseServiceConfigured()) {
    console.error(`[${TAG}] service role not configured`);
    return null;
  }
  try {
    return createSupabaseServiceClient();
  } catch (err) {
    console.error(`[${TAG}]`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** One log line for a failed read; a database without the chat schema is said once. */
function logFailed(what: string, error: { code?: string; message?: string }): void {
  if (isMissingChatSchema(error)) warnMissingChatSchemaOnce(TAG);
  else console.error(`[${TAG} ${what}]`, error.code, error.message);
}

/**
 * The going / maybe RSVPs of one chunk of events, in one read with the exact
 * total. More rows than one read holds: the two counts and the viewer's own
 * answer are asked apart, per event of the chunk, as `readRoomEvent` does.
 * D1 (Dec 12, 2026): accounts restricted now (`restricted`, read once per
 * call) are not counted: their rows are dropped from a whole read, and their
 * RSVPs subtracted from the split counts, so the cards agree with the
 * attendee list. The viewer's own answer is always theirs.
 */
async function tallyRsvps(
  service: SupabaseClient,
  chunk: string[],
  viewerId: string,
  tally: Tally,
  restricted: ReadonlySet<string>,
): Promise<boolean> {
  const { data, error, count } = await service
    .from("rsvps")
    .select("event_id, user_id, status", { count: "exact" })
    .in("event_id", chunk)
    .in("status", ["going", "maybe"])
    .limit(RSVPS_READ_MAX);
  if (error) {
    logFailed("rsvps", error);
    return false;
  }
  const rows = (data ?? []) as { event_id: string; user_id: string; status: unknown }[];
  const whole = typeof count === "number" ? count <= rows.length : rows.length < RSVPS_READ_MAX;
  if (whole) {
    for (const row of rows) {
      if (row.status !== "going" && row.status !== "maybe") continue;
      if (row.user_id === viewerId) tally.mine.set(row.event_id, row.status);
      if (restricted.has(String(row.user_id).toLowerCase())) continue;
      const bucket = row.status === "going" ? tally.going : tally.maybe;
      bucket.set(row.event_id, (bucket.get(row.event_id) ?? 0) + 1);
    }
    return true;
  }
  const hidden = restricted.size > 0 ? await loadHiddenTallies(service, chunk, restricted) : new Map<string, HiddenTally>();
  for (const eventId of chunk) {
    const countOf = (s: Status) =>
      service.from("rsvps").select("id", { count: "exact", head: true }).eq("event_id", eventId).eq("status", s);
    const [going, maybe, mine] = await Promise.all([
      countOf("going"),
      countOf("maybe"),
      service.from("rsvps").select("status").eq("event_id", eventId).eq("user_id", viewerId).maybeSingle(),
    ]);
    for (const res of [going, maybe, mine]) {
      if (res.error) {
        logFailed("rsvps counts", res.error);
        return false;
      }
    }
    tally.going.set(eventId, lessHidden(going.count ?? 0, hidden.get(eventId)?.going));
    tally.maybe.set(eventId, lessHidden(maybe.count ?? 0, hidden.get(eventId)?.maybe));
    const status = (mine.data as { status?: unknown } | null)?.status;
    if (status === "going" || status === "maybe") tally.mine.set(eventId, status);
  }
  return true;
}

export async function eventRefsFor(
  events: EventRow[],
  viewerId: string,
  opts?: { now?: Date; counts?: boolean },
): Promise<Map<string, EventRef> | null> {
  const refs = new Map<string, EventRef>();
  // Each event once, the first row given; nothing is read for an empty list.
  const rows: EventRow[] = [];
  const seen = new Set<string>();
  for (const row of events) {
    if (typeof row?.id !== "string" || seen.has(row.id)) continue;
    seen.add(row.id);
    // A hidden event (call 14) is gone for every reader of a ref.
    if (eventRowHidden(row)) continue;
    rows.push(row);
  }
  if (rows.length === 0) return refs;
  const now = opts?.now ?? new Date();
  const withCounts = opts?.counts !== false;
  const service = serviceOrNull();
  if (!service) return null;
  const ids = rows.map((row) => row.id);
  const orgIds = Array.from(new Set(rows.map((row) => row.org_id).filter((id): id is string => typeof id === "string")));

  const tally: Tally = { going: new Map(), maybe: new Map(), mine: new Map() };
  const roomOfEvent = new Map<string, string>();
  const officerOf = new Set<string>();
  const memberOf = new Set<string>();
  const requestOf = new Map<string, EventRequestStatus>();
  const byRequest = rows.filter((row) => eventAdmissionOf(row.admission) === "request").map((row) => row.id);

  // The RSVPs, the rooms and the viewer's roles do not depend on each other.
  const rsvpsRead = withCounts
    ? (async () => {
        // Who is restricted now (D1), once for every chunk; usually nobody.
        const restricted = await loadRestrictedIds(service);
        for (const chunk of inChunks(ids, IDS_PER_READ)) {
          if (!(await tallyRsvps(service, chunk, viewerId, tally, restricted))) return false;
        }
        return true;
      })()
    : Promise.resolve(true);
  const roomsRead = (async () => {
    for (const chunk of inChunks(ids, IDS_PER_READ)) {
      const { data, error } = await service.from("channels").select("id, event_id").in("event_id", chunk);
      if (error) {
        logFailed("channels", error);
        return false;
      }
      for (const row of (data ?? []) as { id: string; event_id: string | null }[]) {
        if (typeof row.event_id === "string" && !roomOfEvent.has(row.event_id)) roomOfEvent.set(row.event_id, row.id);
      }
    }
    return true;
  })();
  const rolesRead = (async () => {
    for (const chunk of inChunks(orgIds, IDS_PER_READ)) {
      const { data, error } = await service
        .from("org_members")
        .select("org_id, role")
        .eq("user_id", viewerId)
        .in("org_id", chunk);
      if (error) {
        logFailed("org_members", error);
        return false;
      }
      for (const row of (data ?? []) as { org_id: string; role: unknown }[]) {
        memberOf.add(row.org_id);
        if (isClubRole(row.role) && BOARD_POSTER_ROLES.includes(row.role)) officerOf.add(row.org_id);
      }
    }
    return true;
  })();
  // The viewer's own requests, only for the By request events of the list.
  const requestsRead = (async () => {
    for (const chunk of inChunks(byRequest, IDS_PER_READ)) {
      const { data, error } = await service
        .from("event_requests")
        .select("event_id, status")
        .eq("user_id", viewerId)
        .in("event_id", chunk);
      if (error) {
        logFailed("event_requests", error);
        return false;
      }
      for (const row of (data ?? []) as { event_id: string; status: unknown }[]) {
        const status = eventRequestStatusOf(row.status);
        if (status) requestOf.set(row.event_id, status);
      }
    }
    return true;
  })();
  const [rsvpsOk, roomsOk, rolesOk, requestsOk] = await Promise.all([rsvpsRead, roomsRead, rolesRead, requestsRead]);
  if (!rsvpsOk || !roomsOk || !rolesOk || !requestsOk) return null;

  // The rooms the viewer holds a row on.
  const held = new Set<string>();
  for (const chunk of inChunks(Array.from(roomOfEvent.values()), IDS_PER_READ)) {
    const { data, error } = await service
      .from("channel_members")
      .select("channel_id")
      .in("channel_id", chunk)
      .eq("user_id", viewerId);
    if (error) {
      logFailed("channel_members", error);
      return null;
    }
    for (const row of (data ?? []) as { channel_id: string }[]) held.add(row.channel_id);
  }

  for (const row of rows) {
    const roomId = roomOfEvent.get(row.id) ?? null;
    const mayEnter =
      roomId !== null && (held.has(roomId) || (typeof row.org_id === "string" && officerOf.has(row.org_id)));
    const request = requestOf.get(row.id) ?? null;
    const isHostMember = typeof row.org_id === "string" && memberOf.has(row.org_id);
    refs.set(row.id, {
      id: row.id,
      title: typeof row.title === "string" ? row.title : "",
      // The two dates exactly as the database sent them (`roomState` reads the zone).
      starts_at: row.starts_at,
      ends_at: row.ends_at,
      location: typeof row.location === "string" ? row.location : "",
      state: roomState(row.starts_at, row.ends_at, now),
      room_id: mayEnter ? roomId : null,
      viewer_status: withCounts ? (tally.mine.get(row.id) ?? null) : null,
      going_count: withCounts ? (tally.going.get(row.id) ?? 0) : 0,
      maybe_count: withCounts ? (tally.maybe.get(row.id) ?? 0) : 0,
      visibility: eventVisibilityOf(row.visibility),
      admission: eventAdmissionOf(row.admission),
      viewer_request: request,
      viewer_ask: viewerAskFor({ admission: row.admission, isHostMember, request }),
    });
  }
  return refs;
}

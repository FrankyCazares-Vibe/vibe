import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { loadPartState } from "@/lib/events/part-state";
import type { ReportedUpdate } from "@/lib/moderation/reports";
import { loadOrgRole } from "@/lib/orgs/following";

import { EVENT_UPDATE_LIMIT, EVENT_UPDATE_MAX, type EventUpdate } from "./event-updates";

/**
 * Who reads an event's updates, and what the database's answers mean (Dec 14,
 * 2026; handoffs/2026-12-14-event-updates-and-handover/SPEC.md, part A).
 *
 * WHO READS: the club's current owner and officers, and people whose own RSVP
 * is Going and whom `event_part_state` still lets take part. Nobody else, and
 * they get an empty list rather than an error: the words can hold a door code.
 *
 * SERVICE ROLE ONLY: `event_updates` has no policy and no browser grant.
 * `sent_by` is read in one place (`updatesForReport`, for moderators) and
 * never returned to a reader.
 */

const LOG = "[events updates]";

type UpdateRow = {
  id: string;
  body: string;
  reached: number;
  created_at: string;
  removed_at: string | null;
};

export type UpdatesEvent = { id: string; org_id: string; title: string };

/** The club event, or null: no such event, a personal one, or one hidden after it ended. */
export async function loadUpdatesEvent(
  service: SupabaseClient,
  eventId: string,
): Promise<{ ok: true; event: UpdatesEvent | null } | { ok: false }> {
  const { data, error } = await service
    .from("events")
    .select("id, org_id, title, deleted_at")
    .eq("id", eventId)
    .maybeSingle();
  if (error) {
    console.error(LOG, "event", { code: error.code });
    return { ok: false };
  }
  const row = data as { id: string; org_id: string | null; title: string | null; deleted_at: string | null } | null;
  if (!row?.org_id || row.deleted_at) return { ok: true, event: null };
  return { ok: true, event: { id: row.id, org_id: row.org_id, title: row.title ?? "" } };
}

/** How this person stands to the event's updates; null when a read failed. */
export async function updatesAccess(
  service: SupabaseClient,
  event: Pick<UpdatesEvent, "id" | "org_id">,
  userId: string,
): Promise<"officer" | "going" | "none" | null> {
  const [role, rsvp] = await Promise.all([
    loadOrgRole(service, event.org_id, userId),
    service.from("rsvps").select("status").eq("event_id", event.id).eq("user_id", userId).maybeSingle(),
  ]);
  if (!role.ok) return null;
  if (role.role === "owner" || role.role === "admin") return "officer";
  if (rsvp.error) {
    console.error(LOG, "rsvp", { code: rsvp.error.code });
    return null;
  }
  if ((rsvp.data as { status?: unknown } | null)?.status !== "going") return "none";
  // Going isn't enough by itself: taken out of the club, blocked by one of its
  // officers, or an event since closed to them (the rule every event notice uses).
  const state = await loadPartState(service, event.id, userId);
  if (!state) return null;
  return state === "ok" ? "going" : "none";
}

export type UpdatesRead =
  | { ok: true; updates: EventUpdate[]; officer?: { reach: number; left: number; limit: number } }
  | { ok: false };

/** GET's answer for one person. Newest first, removed ones out. */
export async function readEventUpdates(
  service: SupabaseClient,
  eventId: string,
  userId: string,
): Promise<UpdatesRead> {
  const found = await loadUpdatesEvent(service, eventId);
  if (!found.ok) return { ok: false };
  if (!found.event) return { ok: true, updates: [] };
  const access = await updatesAccess(service, found.event, userId);
  if (!access) return { ok: false };
  if (access === "none") return { ok: true, updates: [] };

  const officer = access === "officer";
  const [rowsRes, reach] = await Promise.all([
    // Removed ones too: they still count toward the limit.
    service
      .from("event_updates")
      .select("id, body, reached, created_at, removed_at")
      .eq("event_id", eventId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
    officer ? loadReach(service, eventId, userId) : Promise.resolve(0),
  ]);
  if (rowsRes.error) {
    console.error(LOG, "read", { code: rowsRes.error.code });
    return { ok: false };
  }
  if (reach === null) return { ok: false };

  const rows = (rowsRes.data ?? []) as UpdateRow[];
  const updates = rows
    .filter((r) => !r.removed_at)
    .map((r): EventUpdate => ({
      id: r.id,
      body: r.body,
      created_at: r.created_at,
      ...(officer ? { reached: r.reached } : {}),
    }));
  if (!officer) return { ok: true, updates };
  const left = Math.max(0, EVENT_UPDATE_LIMIT - rows.length);
  return { ok: true, updates, officer: { reach, left, limit: EVENT_UPDATE_LIMIT } };
}

/**
 * How many people an update from this officer would reach now: the same
 * function the send uses, so the number on screen is the number it goes to.
 * The exact count, with one row fetched: a list would stop at PostgREST's
 * 1,000 rows. Null when the read failed.
 */
async function loadReach(service: SupabaseClient, eventId: string, officerId: string): Promise<number | null> {
  const { count, error } = await service
    .rpc("event_update_audience", { p_event: eventId, p_officer: officerId }, { count: "exact" })
    .limit(1);
  if (error || typeof count !== "number") {
    console.error(LOG, "reach", { code: error?.code ?? "no_count" });
    return null;
  }
  return count;
}

/**
 * The words behind this person's own `event_update` notices, by update id
 * (GET /api/me/otto). A notice outlives the RSVP that earned it, so each
 * event is asked again with GET's rule: no longer Going, taken out of the
 * club or blocked means no words. Removed ones and failed reads give none
 * either; the row stays without them.
 */
export async function updateTextsFor(
  service: SupabaseClient,
  userId: string,
  updateIds: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (updateIds.length === 0) return out;
  const { data, error } = await service
    .from("event_updates")
    .select("id, body, event_id, org_id")
    .in("id", updateIds)
    .is("removed_at", null);
  if (error) {
    console.error(LOG, "texts", { code: error.code });
    return out;
  }
  const rows = (data ?? []) as Array<{ id: string; body: string; event_id: string; org_id: string }>;
  const orgOf = new Map(rows.map((r) => [r.event_id, r.org_id]));
  const mayRead = new Set<string>();
  await Promise.all(
    [...orgOf].map(async ([id, org_id]) => {
      const access = await updatesAccess(service, { id, org_id }, userId);
      if (access === "officer" || access === "going") mayRead.add(id);
    }),
  );
  for (const r of rows) if (mayRead.has(r.event_id)) out.set(r.id, r.body);
  return out;
}

/**
 * What a retry ("already") finds of the send that did go through: the words
 * that went out under this id, so the route can tell when they differ from
 * the words sent now. The Club log line is not asked about: the database
 * wrote it with the update, in the same transaction. Null when the read
 * failed or found nothing.
 */
export async function loadSentBody(
  service: SupabaseClient,
  eventId: string,
  officerId: string,
  updateId: string,
): Promise<string | null> {
  const { data, error } = await service
    .from("event_updates")
    .select("body")
    .eq("id", updateId)
    .eq("event_id", eventId)
    .eq("sent_by", officerId)
    .maybeSingle();
  if (error) {
    console.error(LOG, "first send", { code: error.code });
    return null;
  }
  const body = (data as { body?: unknown } | null)?.body;
  return typeof body === "string" ? body : null;
}

/** A word from the database as the refusal to send back. */
export type UpdateRefusal = { status: number; code: string; error: string };

export const UPDATE_COPY = {
  gone: "That event is no longer available.",
  notOfficer: "Only the club's owner and officers can send an update.",
  notRemover: "Only the club's owner and officers can remove an update.",
  updateGone: "That update isn't there anymore.",
  unchecked: "Only a checked club can send an update.",
  hidden: "You can't send an update from this club right now.",
  ended: "This event has ended.",
  limit: `You've sent all ${EVENT_UPDATE_LIMIT} updates for this event.`,
  nobody: "Nobody else has said Going yet. You can send an update once someone does.",
  tooLong: `Keep it to ${EVENT_UPDATE_MAX} characters.`,
  empty: "Write something to send.",
  alreadySent: "Your first try did go out. Sending this is a new update.",
  sendFailed: "Couldn't send that. Try again.",
  removeFailed: "Couldn't remove that. Try again.",
} as const;

export type SendAnswer =
  /** `fresh` is false when this id had already been sent (a retry). */
  | { kind: "sent"; fresh: boolean; reached: number; left: number }
  /** The account gate's own response: a restriction in force. */
  | { kind: "restricted" }
  /** Not a current owner or officer, or one whose school email isn't confirmed. */
  | { kind: "forbidden" }
  /** The club isn't checked, or moderators hid it. */
  | { kind: "unverified" }
  | { kind: "refused"; refusal: UpdateRefusal }
  | { kind: "unexpected" };

const whole = (v: unknown): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

/** `event_update_send`'s jsonb `{word, reached, left}`, read once. */
export function sendAnswer(data: unknown): SendAnswer {
  const a = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const refused = (status: number, code: string, error: string): SendAnswer => ({
    kind: "refused",
    refusal: { status, code, error },
  });
  switch (a.word) {
    case "sent":
    case "already": {
      const reached = whole(a.reached);
      const left = whole(a.left);
      if (reached === null || left === null) return { kind: "unexpected" };
      return { kind: "sent", fresh: a.word === "sent", reached, left };
    }
    case "not_found":
      return refused(404, "not_found", UPDATE_COPY.gone);
    case "forbidden":
      return { kind: "forbidden" };
    case "restricted":
      return { kind: "restricted" };
    case "unverified":
      return { kind: "unverified" };
    case "ended":
      return refused(409, "event_ended", UPDATE_COPY.ended);
    case "limit":
      return refused(409, "limit", UPDATE_COPY.limit);
    case "nobody":
      return refused(409, "nobody", UPDATE_COPY.nobody);
    default:
      return { kind: "unexpected" };
  }
}

/**
 * An event's live updates for a report's evidence, only when the reporter
 * could read them (an empty list otherwise: a report must not become a way to
 * reach the words). Null when a read failed: a report is never lost over this.
 */
export async function updatesForReport(
  service: SupabaseClient,
  eventId: string,
  reporterId: string,
): Promise<ReportedUpdate[] | null> {
  const found = await loadUpdatesEvent(service, eventId);
  if (!found.ok) return null;
  if (!found.event) return [];
  const access = await updatesAccess(service, found.event, reporterId);
  if (!access) return null;
  if (access === "none") return [];
  const { data, error } = await service
    .from("event_updates")
    .select("id, body, created_at, sent_by")
    .eq("event_id", eventId)
    .is("removed_at", null)
    .order("created_at", { ascending: false });
  if (error) {
    console.error(LOG, "report", { code: error.code });
    return null;
  }
  return (data ?? []) as ReportedUpdate[];
}

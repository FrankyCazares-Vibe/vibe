/**
 * "An event you're going to changed" (Dec 9, 2026, notices wave, plan 4C,
 * launch criteria A4): the notice PATCH /api/events/[id] sends after an
 * officer's edit is saved.
 *
 * WHEN. Only when the day, the time or the place really changed, or when
 * someone lost the event because it switched to Members only. A title,
 * details, icon or cover edit sends nothing (call b keeps titles quiet).
 *
 * WHO.
 *  - A new day, time or place: everyone going or interested, minus the
 *    officer who edited (`collectCancelRecipients` from notify-cancel.ts,
 *    unchanged). On a Members only event, only the club's current members.
 *  - A switch to Members only: the people going or interested whose RSVP the
 *    switch took off (they aren't members), so they aren't left expecting
 *    an event they can no longer open.
 *
 * ALWAYS ON (Franky, Dec 9): no switch turns it off, a club mute doesn't
 * stop it, and blocking the officer doesn't either (it's from the club, as
 * the cancel notice is: ruling 14). It never counts toward the one-a-day
 * limit of club-notice.ts.
 *
 * AT MOST ONE PER EVENT PER PERSON EVERY 10 MINUTES. An officer fixing a
 * typo in the time three times buzzes nobody three times:
 *  - someone who got this event's change notice in the last 10 minutes has
 *    that row brought up to date (title and start), with no new push (an
 *    UPDATE fires no push trigger);
 *  - anyone else has their older unread change notices for this event taken
 *    off the desk and gets one new row, which queues one push.
 *
 * EVERY COPY FOLLOWS THE EVENT (R26, Dec 10). Before any of that, a new
 * title or start is copied onto every notice about the event (new, changed,
 * reminders), so an older "New event" row never shows the old time under the
 * "Changed" one. On a Members only event, only the club's current members'
 * rows follow: a follower who got "New event" while it was open to everyone
 * keeps the old copy and never learns the new title or time.
 *
 * INVITED CLUBS (Dec 11, 2026). Every rule above that says "Members only"
 * means any event not open to everyone (`eventIsClosed`: Members only, shown
 * only to clubs it invites, or a value this build doesn't know). On an
 * invited-clubs event the club's current members AND the invited clubs'
 * current members (`invitedOrgIds`) hear and keep their copy up to date.
 *
 * Best-effort: never throws; logs the event id and counts, never a student.
 * SERVICE ROLE ONLY.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { eventIsClosed } from "@/lib/events/admission";
import { collectCancelRecipients } from "@/lib/events/notify-cancel";

/**
 * insert-notice.ts, loaded when a notice is really written: it pulls in the
 * push dispatcher (web-push), which the routes' own tests never load.
 */
const insertNotice: typeof import("@/lib/notify/insert-notice").insertNotice = async (notices, opts) =>
  (await import("@/lib/notify/insert-notice")).insertNotice(notices, opts);

/** The event's fields an edit can move, as read before and after the write. */
export type EventShape = {
  starts_at: string;
  ends_at: string;
  location?: string | null;
  visibility?: unknown;
  /** Read before the write: a rename brings every notice's copy up to date (R26). */
  title?: string | null;
};

export type EventChange = {
  timeMoved: boolean;
  placeMoved: boolean;
  /**
   * Not open to everyone now, and who can see it changed (Members only or
   * invited clubs now, something else before): the people the narrowing
   * took off hear (`droppedIds`). The name predates invited clubs.
   */
  becameMembersOnly: boolean;
};

/** One window for "at most one notice per event per person". */
export const CHANGE_NOTICE_WINDOW_MS = 10 * 60 * 1000;

const instant = (v: string | null | undefined): number | null => {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

/** A place as people read it: trimmed, and blank is no place. */
const placeOf = (v: string | null | undefined): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/** What an edit changed that people need to hear about. */
export function eventChangeOf(before: EventShape, after: EventShape): EventChange {
  return {
    timeMoved: instant(before.starts_at) !== instant(after.starts_at) || instant(before.ends_at) !== instant(after.ends_at),
    placeMoved: placeOf(before.location) !== placeOf(after.location),
    becameMembersOnly: eventIsClosed(after.visibility) && before.visibility !== after.visibility,
  };
}

/**
 * The event notices that keep a copy of the event's title and start: every
 * one about this event, read or not, for everyone who may still see it
 * (R26, Dec 10). Not the
 * cancelled kind, whose event is gone.
 */
export const COPY_NOTICE_TYPES = [
  "event_new",
  "event_changed",
  "event_reminder_day",
  "event_reminder_hour",
  "event_request",
  "event_request_approved",
  "event_update",
] as const;

/**
 * True when the notices' saved copy (title and start) no longer matches the
 * event. A title is compared only when the caller read it before the write.
 */
export function copyIsStale(before: EventShape, saved: { starts_at: string; title: string }): boolean {
  if (instant(before.starts_at) !== instant(saved.starts_at)) return true;
  return typeof before.title === "string" && before.title !== saved.title;
}

/** True when the edit sends any notice at all. */
export function changeSendsNotices(c: EventChange): boolean {
  return c.timeMoved || c.placeMoved || c.becameMembersOnly;
}

/**
 * Who hears, once each: the RSVP'd people when the day, time or place moved,
 * plus the people the Members only switch took off. Never the editor.
 */
export function changeRecipientIds(input: {
  change: EventChange;
  rsvpIds: readonly string[];
  droppedIds: readonly string[];
  actorId: string;
}): string[] {
  const out = new Set<string>();
  if (input.change.timeMoved || input.change.placeMoved) for (const id of input.rsvpIds) out.add(id);
  if (input.change.becameMembersOnly) for (const id of input.droppedIds) out.add(id);
  out.delete(input.actorId);
  out.delete("");
  return [...out];
}

/**
 * Split recipients into the ones heard from in the last 10 minutes (their
 * row is refreshed, no push) and the rest (a new row, one push).
 */
export function splitByRecentNotice(
  ids: readonly string[],
  recent: ReadonlyArray<{ user_id?: unknown; created_at?: unknown }>,
  nowMs: number,
): { fresh: string[]; refresh: string[] } {
  const heard = new Set<string>();
  for (const r of recent) {
    const at = typeof r.created_at === "string" ? Date.parse(r.created_at) : NaN;
    if (typeof r.user_id === "string" && Number.isFinite(at) && nowMs - at < CHANGE_NOTICE_WINDOW_MS) heard.add(r.user_id);
  }
  const fresh: string[] = [];
  const refresh: string[] = [];
  for (const id of ids) (heard.has(id) ? refresh : fresh).push(id);
  return { fresh, refresh };
}

// ── The send ────────────────────────────────────────────────────────────────

/** Ids per `in (...)` filter: the request line stays short. */
const IDS_PER_REQUEST = 100;

type Rows = { data: unknown; error: { code?: string } | null };

function chunks<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

/** The event as saved: what the notice copies. */
export type SavedEvent = EventShape & { id: string; org_id: string; title: string };

/** The club and the clubs an invited-clubs event invites, once each. */
function audienceClubs(orgId: string, invitedOrgIds: readonly string[] | null | undefined): string[] {
  return [...new Set([orgId, ...(invitedOrgIds ?? []).filter((id) => typeof id === "string" && id)])];
}

/** Members read per page when a members-only event's copy is refreshed. */
const MEMBERS_PAGE = 1000;

/**
 * The club's current member ids, or null when the read failed. Paged so a
 * big club isn't cut off at the API's row cap.
 */
async function currentMemberIds(service: SupabaseClient, orgId: string, eventId: string): Promise<string[] | null> {
  const ids: string[] = [];
  for (let from = 0; ; from += MEMBERS_PAGE) {
    const res = (await service
      .from("org_members")
      .select("user_id")
      .eq("org_id", orgId)
      .order("user_id", { ascending: true })
      .range(from, from + MEMBERS_PAGE - 1)) as Rows;
    if (res.error) {
      console.error("[events notify-change copy members]", { eventId, code: res.error.code });
      return null;
    }
    const page = (Array.isArray(res.data) ? res.data : []) as Array<{ user_id?: unknown }>;
    for (const row of page) if (typeof row.user_id === "string") ids.push(row.user_id);
    if (page.length < MEMBERS_PAGE) return ids;
  }
}

/**
 * Brings the saved copy (title and start) of every notice about the event up
 * to date (R26). Only for people who may still see it: on an event not open
 * to everyone, only the current members' rows (of the club and of any club
 * it invites) follow the edit, so a follower's old "New event" row, or
 * someone who left, never learns the new title or time. A failed members
 * read skips the refresh (old copy beats a leak). True when it all went
 * through.
 */
async function refreshNoticeCopy(
  service: SupabaseClient,
  saved: SavedEvent,
  invitedOrgIds: readonly string[] | null | undefined,
): Promise<boolean> {
  const copy = { event_title: saved.title, event_starts_at: saved.starts_at };
  const update = () =>
    service.from("notifications").update(copy).eq("event_id", saved.id).in("type", [...COPY_NOTICE_TYPES]);
  let ok = true;
  if (!eventIsClosed(saved.visibility)) {
    const res = (await update()) as Rows;
    if (res.error) {
      console.error("[events notify-change copy]", { eventId: saved.id, code: res.error.code });
      ok = false;
    }
    return ok;
  }
  const lists = await Promise.all(audienceClubs(saved.org_id, invitedOrgIds).map((id) => currentMemberIds(service, id, saved.id)));
  if (lists.some((l) => l === null)) return false;
  const members = [...new Set(lists.flatMap((l) => l ?? []))];
  for (const part of chunks(members, IDS_PER_REQUEST)) {
    const res = (await update().in("user_id", part)) as Rows;
    if (res.error) {
      console.error("[events notify-change copy]", { eventId: saved.id, code: res.error.code });
      ok = false;
    }
  }
  return ok;
}


export type ChangeSendResult = { sent: number; refreshed: number; failed: boolean };

/**
 * After a saved edit: work out who hears, collapse within 10 minutes, write.
 * `droppedIds`: the people going or interested whose RSVP the Members only
 * (or invited clubs) switch took off (empty when it didn't happen).
 * `invitedOrgIds`: the clubs an invited-clubs event invites, as saved.
 * Never throws.
 */
export async function sendEventChangeNotices(
  service: SupabaseClient,
  input: {
    before: EventShape;
    saved: SavedEvent;
    actorId: string;
    droppedIds: readonly string[];
    invitedOrgIds?: readonly string[] | null;
  },
  nowMs: number = Date.now(),
): Promise<ChangeSendResult> {
  const result: ChangeSendResult = { sent: 0, refreshed: 0, failed: false };
  const eventId = input.saved.id;
  try {
    // Every earlier notice about this event follows the edit first, even when
    // the edit tells nobody (a rename, a move with no RSVPs): a "New event"
    // row never keeps showing the old start (R26). An UPDATE queues no push.
    if (copyIsStale(input.before, input.saved) && !(await refreshNoticeCopy(service, input.saved, input.invitedOrgIds))) {
      result.failed = true;
    }

    const change = eventChangeOf(input.before, input.saved);
    if (!changeSendsNotices(change)) return result;

    let rsvpIds: string[] = [];
    if (change.timeMoved || change.placeMoved) {
      const membersOf = eventIsClosed(input.saved.visibility) ? input.saved.org_id : null;
      const collected = await collectCancelRecipients(service, eventId, input.actorId, {
        membersOf,
        invitedOrgIds: input.invitedOrgIds ?? null,
      });
      if (!collected.ok) result.failed = true;
      else rsvpIds = collected.ids;
    }
    const ids = changeRecipientIds({ change, rsvpIds, droppedIds: input.droppedIds, actorId: input.actorId });
    if (ids.length === 0) return result;

    // Who already heard about this event in the last 10 minutes.
    const since = new Date(nowMs - CHANGE_NOTICE_WINDOW_MS).toISOString();
    const recent: Array<{ user_id?: unknown; created_at?: unknown }> = [];
    for (const part of chunks(ids, IDS_PER_REQUEST)) {
      const res = (await service
        .from("notifications")
        .select("user_id,created_at")
        .eq("type", "event_changed")
        .eq("event_id", eventId)
        .gte("created_at", since)
        .in("user_id", part)) as Rows;
      if (res.error) {
        // Can't tell who heard: nobody is buzzed twice, so nobody new is sent.
        console.error("[events notify-change recent]", { eventId, code: res.error.code });
        return { ...result, failed: true };
      }
      recent.push(...((res.data ?? []) as typeof recent));
    }
    const { fresh, refresh } = splitByRecentNotice(ids, recent, nowMs);
    const copy = { event_title: input.saved.title, event_starts_at: input.saved.starts_at };

    // Heard lately: their row follows the edit, no new push.
    for (const part of chunks(refresh, IDS_PER_REQUEST)) {
      const res = (await service
        .from("notifications")
        .update(copy)
        .eq("type", "event_changed")
        .eq("event_id", eventId)
        .in("user_id", part)
        .select("id")) as Rows;
      if (res.error) {
        console.error("[events notify-change refresh]", { eventId, code: res.error.code });
        result.failed = true;
      } else result.refreshed += Array.isArray(res.data) ? res.data.length : 0;
    }

    // Everyone else: older unread change notices for this event come off the
    // desk, and one new row each (the trigger queues one push).
    for (const part of chunks(fresh, IDS_PER_REQUEST)) {
      const res = (await service
        .from("notifications")
        .delete()
        .eq("type", "event_changed")
        .eq("event_id", eventId)
        .is("read_at", null)
        .in("user_id", part)) as Rows;
      if (res.error) console.error("[events notify-change collapse]", { eventId, code: res.error.code });
    }
    if (fresh.length > 0) {
      const res = await insertNotice(
        fresh.map((userId) => ({
          userId,
          type: "event_changed" as const,
          actorId: input.actorId,
          orgId: input.saved.org_id,
          eventId,
          eventTitle: copy.event_title,
          eventStartsAt: copy.event_starts_at,
        })),
        { service },
      );
      result.sent = res.inserted;
      if (!res.ok) result.failed = true;
    }
    if (result.failed) console.warn("[events notify-change]", { eventId, ...result });
    return result;
  } catch (err) {
    console.error("[events notify-change]", { eventId, error: err instanceof Error ? err.message : "unknown" });
    return { ...result, failed: true };
  }
}

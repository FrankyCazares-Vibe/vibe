/**
 * A club's "cancelled event" notice (S68 officer tools, contracts C1 and C4 in
 * handoffs/wave-plan-s68/officer-tools.md): the rules every reader shares.
 * The lists (/api/me/notifications, /api/me/otto), the unread counts, the
 * app-icon badge, the push and the three Otto renderers all come here.
 *
 * FROM THE CLUB, NEVER THE OFFICER. `actor_id` is the officer who pressed
 * Cancel (the column is NOT NULL), and nothing shows it: the lists send
 * `actor: null` for these rows, the rows render the club's name and picture,
 * and the push carries no actor at all.
 *
 * ALWAYS DELIVERED (ruling 14). A student's blocks and mutes of the officer
 * don't hide it: not in the lists, the counts, the badge or the push, and it
 * has no Settings switch. Someone who blocked a harassing officer still finds
 * out the event they RSVP'd to is off. The row itself is trustworthy: clients
 * can't insert notifications (T2, 20260922120000), only the events route can.
 *
 * PURE AND CLIENT-SAFE: no runtime import (the SupabaseClient import is a
 * type), so the Otto components can use it and node:test can load it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const EVENT_CANCELLED = "event_cancelled";

/**
 * Types shown whoever the actor is: notices from a club (or from Vibe), never
 * a person. The Dec 9, 2026 kinds (migration 20261209120000; words in
 * src/lib/notify/notice-kinds.ts, which keeps the same list as
 * NEW_CLUB_NOTICE_TYPES) join the cancelled event: a role given, a club
 * verified, a verify request, an event added or changed, a Board post and
 * the two reminders. Their `actor_id` (the officer, the admin, or the event's
 * creator for a reminder) is never sent or shown. Written out here, not
 * imported, so this file keeps no runtime import (event-notice.test.ts loads
 * it bare).
 *
 * "By request" events (Dec 11, 2026, migration 20261211180000) add both
 * request kinds: `event_request` to a club's owner and officers (its actor,
 * the first asker, is never sent, so no asker's name reaches an officer's
 * device or stays with someone who stops being one; blocks are handled when
 * the row is written) and `event_request_approved` to the asker (its actor,
 * the officer who approved, is never shown).
 *
 * The event update and the three hand-over kinds (Dec 14, 2026) are the
 * club's too: the sender of an update, and who asked or answered about taking
 * a club over, are never sent.
 */
const CLUB_NOTICE_TYPES: readonly string[] = [
  EVENT_CANCELLED,
  "org_role_given",
  "org_verified",
  "org_verify_asked",
  "event_changed",
  "event_new",
  "board_post",
  "event_reminder_day",
  "event_reminder_hour",
  "event_request",
  "event_request_approved",
  "event_update",
  "club_handover_offer",
  "club_handover_done",
  "club_handover_declined",
];

/** The one kind whose words are kept elsewhere (`event_updates`, service role only). */
const EVENT_UPDATE = "event_update";

/** Club notices about one event that is still there: their rows carry `event_id`. */
const EVENT_ID_TYPES: readonly string[] = [
  "event_changed",
  "event_new",
  "event_reminder_day",
  "event_reminder_hour",
  "event_request",
  "event_request_approved",
  EVENT_UPDATE,
];

/** Is this a notice from a club (shown whoever pressed the button)? */
export function isClubNotice(type: unknown): boolean {
  return typeof type === "string" && CLUB_NOTICE_TYPES.includes(type);
}

/**
 * The PostgREST `.or(...)` filter for "not from anyone hidden, unless it's a
 * club notice": `type.in.("event_cancelled"),actor_id.not.in.("a","b")`. It
 * replaces `.notIn("actor_id", ids)` on a notifications query. Only call it
 * with a non-empty list (as the callers already do with `.notIn`). Values are
 * double-quoted, so even a malformed id can't break out of the list.
 */
export function visibleActorFilter(hiddenIds: readonly string[]): string {
  const quote = (v: string) => `"${v.replace(/["\\]/g, "")}"`;
  const types = CLUB_NOTICE_TYPES.map(quote).join(",");
  const ids = hiddenIds.map(quote).join(",");
  return `type.in.(${types}),actor_id.not.in.(${ids})`;
}

// ── When the event was ──────────────────────────────────────────────────────

/** Campus time: the same zone the rest of the app pins dates to. */
export const CAMPUS_TIME_ZONE = "America/Indiana/Indianapolis";

function parse(iso: string | null | undefined): Date | null {
  if (typeof iso !== "string" || iso === "") return null;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d : null;
}

/**
 * "Fri, Oct 3, 7:00 PM" in campus time, or null for a missing or bad date.
 * A fixed zone, so the server render and the browser agree (no hydration
 * mismatch) and a phone set to another zone still reads the campus time.
 */
export function eventWhenText(iso: string | null | undefined): string | null {
  const d = parse(iso);
  if (!d) return null;
  return d.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: CAMPUS_TIME_ZONE,
  });
}

/** "Fri, Oct 3" in campus time (the push's short date), or null. */
export function eventShortDate(iso: string | null | undefined): string | null {
  const d = parse(iso);
  if (!d) return null;
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: CAMPUS_TIME_ZONE,
  });
}

// ── The in-app row ──────────────────────────────────────────────────────────

/** The event's name for a row, or "an event" when the row lost it. */
export function eventTitleText(title: string | null | undefined): string {
  const t = typeof title === "string" ? title.replace(/\s+/g, " ").trim() : "";
  return t || "an event";
}

/** The words after the club's name: "cancelled Game Night · Fri, Oct 3, 7:00 PM". */
export function cancelledLine(title: string | null | undefined, startsAt: string | null | undefined): string {
  const when = eventWhenText(startsAt);
  const what = `cancelled ${eventTitleText(title)}`;
  return when ? `${what} · ${when}` : what;
}

/** The club's name for a row; "A club" when it couldn't be read. */
export function clubNameText(org: { name?: string | null } | null | undefined): string {
  const name = typeof org?.name === "string" ? org.name.trim() : "";
  return name || "A club";
}

/** Up to two initials for the club's placeholder picture. */
export function clubInitials(org: { name?: string | null } | null | undefined): string {
  const name = typeof org?.name === "string" ? org.name : "";
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? "")
    .join("")
    .toUpperCase();
  return letters || "?";
}

// ── The list routes ─────────────────────────────────────────────────────────

export type EventNoticeFields = {
  event_title: string | null;
  event_starts_at: string | null;
  /**
   * Only on the Dec 9 event kinds (event_changed, event_new, the reminders),
   * the two request kinds and an update, whose event still exists: the tap
   * opens it. Absent on every other row.
   */
  event_id?: string | null;
  /**
   * Only on an `event_update`: the club's words, or null when they couldn't
   * be read. Absent on every other row.
   */
  update_text?: string | null;
};

/**
 * Adds `event_title` / `event_starts_at` to a page of notification rows and
 * sets `actor: null` on every club notice (the officer is never sent).
 *
 * The Dec 9 event kinds also gain `event_id` (EVENT_ID_TYPES), so a tap
 * opens the event itself.
 *
 * A SECOND READ, only when the page holds a club notice. Such a row can only
 * exist once 20260930100000_event_cancel_notices.sql has added the columns,
 * so a database that's behind never sees a select naming them. It's read
 * with the student's own client (`notifications_select_own`) and scoped to
 * the ids in hand. A failed read keeps the rows with null fields, which
 * render "cancelled an event": losing the notice would be worse. Never throws.
 *
 * AN UPDATE'S WORDS (`update_text`, Dec 14, 2026) live in `event_updates`,
 * which no browser role can read, so the caller passes `readUpdates`
 * (updateTextsFor in event-updates-server.ts) to get them. Only the updates
 * named by the student's OWN rows (`event_update_id`, read with their client
 * above) are asked for, and it leaves out one the club removed and one this
 * student may no longer read. The column is named only for a page that holds
 * an update: such a row can't exist before its migration.
 */
export async function withEventNotices<T extends { id: string; type?: string | null }>(
  client: SupabaseClient,
  rows: T[],
  readUpdates?: (updateIds: string[]) => Promise<Map<string, string>>,
): Promise<Array<T & EventNoticeFields>> {
  const ids = rows.filter((r) => isClubNotice(r.type)).map((r) => r.id);
  // `event_id` exists only once 20261209120000 ran, and so do the rows that
  // carry it: a page with none of them never names the column.
  const withEventId = rows.some((r) => EVENT_ID_TYPES.includes(r.type ?? ""));
  const withUpdates = rows.some((r) => r.type === EVENT_UPDATE);
  const byId = new Map<string, EventNoticeFields>();
  const updateOf = new Map<string, string>();
  if (ids.length > 0) {
    try {
      const { data, error } = await client
        .from("notifications")
        .select(
          "id,event_title,event_starts_at" + (withEventId ? ",event_id" : "") + (withUpdates ? ",event_update_id" : ""),
        )
        .in("id", ids);
      if (error) console.error("[push/event-notice]", error);
      for (const r of (data ?? []) as unknown as Array<
        { id: string; event_update_id?: string | null } & EventNoticeFields
      >) {
        const fields: EventNoticeFields = { event_title: r.event_title ?? null, event_starts_at: r.event_starts_at ?? null };
        if (withEventId) fields.event_id = r.event_id ?? null;
        byId.set(r.id, fields);
        if (r.event_update_id) updateOf.set(r.id, r.event_update_id);
      }
    } catch (e) {
      console.error("[push/event-notice]", e);
    }
  }
  let texts = new Map<string, string>();
  if (readUpdates && updateOf.size > 0) {
    try {
      texts = await readUpdates([...new Set(updateOf.values())]);
    } catch (e) {
      // The name only: an error's text could quote a row.
      console.error("[push/event-notice] updates", e instanceof Error ? e.name : "unknown");
    }
  }
  return rows.map((r) => {
    if (!isClubNotice(r.type)) return { ...r, event_title: null, event_starts_at: null };
    const got = byId.get(r.id);
    const fields: EventNoticeFields = { event_title: got?.event_title ?? null, event_starts_at: got?.event_starts_at ?? null };
    // Only the event kinds carry the id; a cancelled notice's event is gone.
    if (EVENT_ID_TYPES.includes(r.type ?? "")) fields.event_id = got?.event_id ?? null;
    if (r.type === EVENT_UPDATE && readUpdates) fields.update_text = texts.get(updateOf.get(r.id) ?? "") ?? null;
    return { ...r, ...fields, actor: null };
  });
}

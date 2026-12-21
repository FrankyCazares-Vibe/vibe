/**
 * Friends going (Dec 16, 2026; SPEC section 2, design call b). On an event,
 * the people you follow each other with who marked Going, if they turned on
 * "Show friends when I'm going" in Settings (off until they do).
 *
 * The database decides who shows (`event_friends_going`, on the viewer's
 * own client): both follow each other, the person's switch is on, their
 * answer is Going (not Interested), the event is one the viewer can see, no
 * block either way, no mute, no account restriction. At most 3 people per
 * event, each row carrying the event's `friends_total`.
 *
 * This module is the app's side: the words, reading the ids a request asks
 * for, and grouping the function's rows. No `server-only` and no `@/`
 * imports, so `node --test` loads it directly.
 */

import { isUuid } from "../pgrest";

/** At most this many event ids in one read (the function refuses more). */
export const FRIENDS_GOING_MAX_IDS = 60;
/** Faces per event: the function returns at most this many people. */
export const FRIENDS_GOING_SHOWN = 3;

/** The Settings card. Off by default: each person's own choice. */
export const FRIENDS_GOING_SWITCH = Object.freeze({
  title: "Friends going",
  label: "Show friends when I'm going",
  help: "People you follow each other with see your name and profile photo on events you mark Going.",
});

/** One person as the browser gets them: no account id. */
export type FriendGoing = { handle: string; name: string; avatar: string | null };
/** One event's friends: how many in all, and the first few to show. */
export type FriendsGoing = { total: number; people: FriendGoing[] };
/** GET /api/events/friends-going's answer. Events with nobody to show are left out. */
export type FriendsGoingResponse = { ok: true; events: Record<string, FriendsGoing> };

/** Nobody to show (an event the read left out, or a read that failed). */
export const NO_FRIENDS_GOING: FriendsGoing = Object.freeze({ total: 0, people: [] as FriendGoing[] });

/**
 * `?ids=a,b,c` as lower-case event ids, each once, in the order asked. Null
 * when any id isn't a uuid or there are more than FRIENDS_GOING_MAX_IDS (the
 * route answers 400). An empty or missing list is an empty array.
 */
export function parseEventIds(raw: string | null | undefined): string[] | null {
  if (raw == null) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const id = part.trim().toLowerCase();
    if (!id) continue;
    if (!isUuid(id)) return null;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out.length > FRIENDS_GOING_MAX_IDS ? null : out;
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** A picture link the browser may draw: http(s) or the app's own path, else none. */
function safeAvatar(v: unknown): string | null {
  const s = text(v);
  return /^https?:\/\//i.test(s) || /^\/(?!\/)/.test(s) ? s : null;
}

/**
 * The function's rows, grouped by event. A row that can't be read is
 * skipped; a person is shown once per event; at most FRIENDS_GOING_SHOWN
 * each; `total` is never below the people shown. `display_name` is
 * `users.name` (the column is `name`); `name` is read too, in case the
 * function keeps the column's own name.
 */
export function groupFriendsGoing(rows: unknown): Record<string, FriendsGoing> {
  const out: Record<string, FriendsGoing> = {};
  const seen = new Map<string, Set<string>>();
  if (!Array.isArray(rows)) return out;
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const eventId = text(row.event_id).toLowerCase();
    const handle = text(row.handle);
    if (!isUuid(eventId) || !handle) continue;
    const who = text(row.user_id) || handle;
    const group = out[eventId] ?? (out[eventId] = { total: 0, people: [] });
    const ids = seen.get(eventId) ?? new Set<string>();
    seen.set(eventId, ids);
    const total = typeof row.friends_total === "number" ? row.friends_total : Number(row.friends_total);
    if (Number.isFinite(total) && total > group.total) group.total = Math.floor(total);
    if (ids.has(who) || group.people.length >= FRIENDS_GOING_SHOWN) continue;
    ids.add(who);
    const avatar = safeAvatar(row.avatar_url) ?? safeAvatar(row.avatar);
    group.people.push({ handle, name: text(row.display_name) || text(row.name), avatar });
  }
  for (const group of Object.values(out)) {
    if (group.total < group.people.length) group.total = group.people.length;
  }
  return out;
}

/**
 * One event's answer as the browser reads it back from the route: null when
 * it isn't the right shape. People without a handle are dropped, at most
 * FRIENDS_GOING_SHOWN are kept, and `total` is never below them, so the
 * words and the faces can't throw on an odd answer.
 */
export function cleanFriendsGoing(v: unknown): FriendsGoing | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { total?: unknown; people?: unknown };
  if (typeof o.total !== "number" || !Number.isFinite(o.total) || !Array.isArray(o.people)) return null;
  const people: FriendGoing[] = [];
  for (const raw of o.people) {
    if (people.length >= FRIENDS_GOING_SHOWN) break;
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Record<string, unknown>;
    const handle = text(p.handle);
    if (!handle) continue;
    people.push({ handle, name: text(p.name), avatar: safeAvatar(p.avatar) });
  }
  return { total: Math.max(Math.floor(o.total), people.length, 0), people };
}

/** First name, as the app writes it elsewhere (Otto's `firstName`): first word of the name, else @handle. */
export function friendFirstName(p: Pick<FriendGoing, "name" | "handle">): string {
  const first = p.name.trim().split(/\s+/)[0];
  if (first) return first;
  const handle = p.handle.trim();
  return handle ? `@${handle}` : "A friend";
}

function friends(n: number): string {
  return n === 1 ? "1 more friend" : `${n} more friends`;
}

/**
 * "Maya is going", "Maya and Sam are going", "Maya, Sam and Lee are going",
 * "Maya, Sam and 2 more friends are going" (more = total minus the names
 * shown). Null when nobody shows.
 */
export function friendsGoingWords(fg: FriendsGoing | null | undefined): string | null {
  if (!fg || !(fg.total > 0)) return null;
  const names = fg.people.map(friendFirstName);
  const total = Math.max(fg.total, names.length);
  if (names.length === 0) return total === 1 ? "1 friend is going" : `${total} friends are going`;
  if (total === 1) return `${names[0]} is going`;
  if (total === 2 && names.length >= 2) return `${names[0]} and ${names[1]} are going`;
  if (total === 3 && names.length >= 3) return `${names[0]}, ${names[1]} and ${names[2]} are going`;
  const shown = names.slice(0, Math.min(2, names.length));
  const more = total - shown.length;
  return shown.length === 1 ? `${shown[0]} and ${friends(more)} are going` : `${shown[0]}, ${shown[1]} and ${friends(more)} are going`;
}

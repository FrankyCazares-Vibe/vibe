import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { newestLivePerRoom, readLatestPerRoomWithDeleted } from "@/lib/chat/latest-per-room";
import { groupClubRooms, readSince, type ClubRooms, type MembershipRow } from "@/lib/chat/reads";
import { BOARD_POSTER_ROLES, isClubRole } from "@/lib/chat/room-rules";
import { isMissingChatSchema } from "@/lib/chat/schema";
import { loadHiddenUsers, type HiddenUsers } from "@/lib/safety/hidden-users";

import { visibleActorFilter } from "./event-notice";

/**
 * THE unread number on the app icon (plan §7 2D; critic-push.md item 14).
 * One helper, read by `GET /api/me/badge` and by every push the dispatcher
 * sends, so the icon, the push and the app never show three different counts.
 *
 *   total = unread notifications + unread chats
 *   unread chats = unread DM and group threads + unread clubs
 *
 * The Messages tab shows `messages` (Dec 10, 2026, R10): it is the SAME
 * number as the Messages page's All chip (`allBadgeCount`,
 * src/components/mobile/messages/home/home-rules.ts), so a club Board post
 * lights the tab, the icon and the push badge, not just the list.
 *
 * NOTIFICATIONS: the count route's rule exactly
 * (src/app/api/me/notifications/count/route.ts): unread rows for the student,
 * leaving out actors blocked either way or muted right now, except a club's
 * cancelled-event notice, which counts whoever sent it (ruling 14,
 * event-notice.ts). That route also
 * counts the dead `connection` kind; so does this, or the Otto dot and the
 * icon would disagree (critic item 14, out-of-scope note).
 *
 * THREADS: the Messages list's rule (src/app/api/me/threads/route.ts GET), a
 * thread is unread when its latest message is from someone else and newer
 * than the student's `last_read_at`. Like the list: requests (not yet
 * accepted) are left out, a hidden thread counts again only once a newer
 * message arrives, and a 1:1 chat with someone blocked either way is gone.
 * Like the phone and desktop clients: a chat muted until later doesn't count
 * (its mute copy promises "no unread badge"). And, the one addition, the
 * recommended single rule (research code-notifications.md §E): a latest
 * message from someone blocked or muted doesn't light the icon, the same
 * people whose pushes are never sent. A message its sender deleted (the
 * "Message deleted" note, Oct 19, 2026) is nothing to read: the newest row
 * that is not a note decides (Oct 20, 2026, as the club counts already did).
 *
 * WHICH CLIENT: the badge route passes the student's own client (RLS scopes
 * every read to them, as in the count and threads routes). The dispatcher
 * passes the service client; every query below also filters on `userId`, so
 * the answer is the same. Removed messages are left out explicitly, which is
 * what RLS does for the student's own client.
 *
 * CLUBS: the Messages home's rule (src/app/api/me/inbox/route.ts, and
 * `clubHasUnread` + `allBadgeCount` in home-rules.ts): each club the student
 * holds a Board AND a Lounge row on, and a role in, counts once when either
 * room has a top-level message by someone else, not a removed one or a
 * deleted one's note, newer than their read mark (`readSince`), unless the
 * club is muted (its Lounge row's `muted_until`, as the list reads it).
 * An author blocked either way is left out, but for a current owner / admin
 * on their club's Board (the list's officer exception). The newest
 * CLUB_ROWS_PER_ROOM rows of each room decide (a room whose newest rows are
 * all the student's own is read, which posting marks anyway).
 *
 * AT MOST SIX ROUND TRIPS (loadHiddenUsers is two reads in parallel, skipped
 * when the caller already has it); one more on a database without migration
 * C, where the missing function is followed by today's read (more than 500
 * threads: one call per 500, in parallel). Any failure answers `{ ok: false }`; the
 * dispatcher then leaves the badge out of the push rather than guess.
 */

export type BadgeCounts = { notifications: number; messages: number; total: number };
export type BadgeResult = ({ ok: true } & BadgeCounts) | { ok: false; error: unknown };

/** The same budget the threads list reads, per channel (threads/route.ts). */
const MESSAGES_PER_CHANNEL = 5;
/** Rows read per club room for its unread mark. */
const CLUB_ROWS_PER_ROOM = 10;

type MemberRow = {
  channel_id: string;
  created_at: string;
  accepted_at: string | null;
  last_read_at: string | null;
  hidden_at: string | null;
  muted_until: string | null;
  pinned_at?: string | null;
  channels: { type: string; org_id: string | null; kind?: unknown } | null;
};

const MEMBER_COLUMNS = "channel_id, created_at, accepted_at, last_read_at, hidden_at, muted_until";

type LatestRow = { channel_id: string; user_id: string; created_at: string; deleted_at?: string | null };

/**
 * One club room's unread mark from its newest rows (newest first, as the
 * per-room read hands them): a row that is not a note, by someone else, not
 * left out, newer than the student's read mark. Pure, for the test.
 */
export function clubRoomUnread(
  rows: readonly LatestRow[],
  member: { last_read_at: string | null; created_at: string },
  userId: string,
  leftOut: ReadonlySet<string>,
): boolean {
  const since = time(readSince(member));
  return rows.some(
    (r) => !r.deleted_at && r.user_id !== userId && !leftOut.has(r.user_id) && time(r.created_at) > since,
  );
}

const time = (iso: string | null | undefined): number => (iso ? Date.parse(iso) : Number.NaN);

export async function loadBadgeCounts(
  client: SupabaseClient,
  userId: string,
  hiddenIn?: HiddenUsers,
): Promise<BadgeResult> {
  try {
    let hidden = hiddenIn;
    if (!hidden) {
      const res = await loadHiddenUsers(client, userId);
      if (!res.ok) return { ok: false, error: res.error };
      hidden = res.hidden;
    }
    const hiddenIds = hidden.ids;

    let unreadQuery = client
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .is("read_at", null);
    if (hiddenIds.length > 0) unreadQuery = unreadQuery.or(visibleActorFilter(hiddenIds));

    // The rooms, with `kind` (Board / Lounge) for the clubs; a database
    // without it (migration A) has no club rooms: the threads alone, as before.
    const readMembers = (withKind: boolean) =>
      client
        .from("channel_members")
        .select(`${MEMBER_COLUMNS}, channels!inner(${withKind ? "type, org_id, kind" : "type, org_id"})`)
        .eq("user_id", userId)
        .not("accepted_at", "is", null);
    const [unreadRes, firstMembers] = await Promise.all([unreadQuery, readMembers(true)]);
    if (unreadRes.error) return { ok: false, error: unreadRes.error };
    let membersRes = firstMembers;
    if (membersRes.error && isMissingChatSchema(membersRes.error)) membersRes = await readMembers(false);
    if (membersRes.error) return { ok: false, error: membersRes.error };

    const now = Date.now();
    const mutedNow = (m: { muted_until: string | null }) => !!m.muted_until && time(m.muted_until) > now;
    const rows = (membersRes.data ?? []) as unknown as MemberRow[];
    const members = rows.filter((m) => {
      const type = m.channels?.type;
      if (type !== "dm" && type !== "group") return false;
      if (m.channels?.org_id) return false;
      return !mutedNow(m);
    });
    const clubs = groupClubRooms(rows as unknown as MembershipRow[]).filter((c) => !mutedNow(c.lounge));
    // Started now, alongside the threads' read; settled (never rejected) so an
    // early return below leaves no unhandled rejection behind.
    const clubCount: Promise<{ ok: true; n: number } | { ok: false; error: unknown }> =
      clubs.length > 0
        ? countUnreadClubs(client, userId, clubs, hidden.blocked).then(
            (n) => ({ ok: true as const, n }),
            (error: unknown) => ({ ok: false as const, error }),
          )
        : Promise.resolve({ ok: true as const, n: 0 });

    let messages = 0;
    if (members.length > 0) {
      const channelIds = members.map((m) => m.channel_id);
      // The newest rows of EACH thread through `chat_latest_per_channel`
      // (S71 amendment 2), on the client given (the function runs with its
      // RLS; the service role reads as today): a busy thread can no longer
      // push a quiet one's newest message out of a shared window and off the
      // icon. A database without migration C reads today's window of
      // `channelIds.length * MESSAGES_PER_CHANNEL` rows shared by all.
      // With `deleted_at`, so a note is stepped over (a database without the
      // column reads the same rows without it: no notes there).
      const select = "channel_id, user_id, created_at";
      const latestRes = await readLatestPerRoomWithDeleted(
        client,
        { ids: channelIds, per: MESSAGES_PER_CHANNEL, topLevelOnly: false, liveOnly: true, select, tag: "push/badge chat_latest_per_channel" },
        (columns) =>
          client
            .from("messages")
            .select(columns)
            .in("channel_id", channelIds)
            .is("removed_at", null)
            .order("created_at", { ascending: false })
            .limit(channelIds.length * MESSAGES_PER_CHANNEL),
      );
      if (latestRes.error) return { ok: false, error: latestRes.error };

      const latest = newestLivePerRoom((latestRes.data ?? []) as LatestRow[]);
      for (const m of members) {
        const last = latest.get(m.channel_id);
        if (!last || last.user_id === userId) continue;
        // Blocked either way hides a 1:1 chat from the list; blocked or
        // muted, the latest message doesn't light the icon (header).
        if (hidden.blocked.has(last.user_id) || hidden.muted.has(last.user_id)) continue;
        const at = time(last.created_at);
        if (m.hidden_at && !(at > time(m.hidden_at))) continue;
        if (!m.last_read_at || at > time(m.last_read_at)) messages += 1;
      }
    }

    const unreadClubs = await clubCount;
    if (!unreadClubs.ok) return { ok: false, error: unreadClubs.error };
    messages += unreadClubs.n;
    const notifications = unreadRes.count ?? 0;
    return { ok: true, notifications, messages, total: notifications + messages };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * The clubs with something unread (CLUBS in the header). Throws a read's
 * error, which `loadBadgeCounts` answers as `{ ok: false }`.
 */
async function countUnreadClubs(
  client: SupabaseClient,
  userId: string,
  clubs: readonly ClubRooms[],
  blocked: ReadonlySet<string>,
): Promise<number> {
  const orgIds = clubs.map((c) => c.orgId);
  const roomIds = clubs.flatMap((c) => [c.board.channel_id, c.lounge.channel_id]);
  const select = "channel_id, user_id, created_at";
  const [rolesRes, latestRes] = await Promise.all([
    // The student's own role (the list shows a club only to someone who
    // holds one) and, for the Board's officer exception, the blocked
    // authors' roles in the same clubs.
    client
      .from("org_members")
      .select("org_id, user_id, role")
      .in("org_id", orgIds)
      .in("user_id", [userId, ...blocked]),
    readLatestPerRoomWithDeleted(
      client,
      { ids: roomIds, per: CLUB_ROWS_PER_ROOM, topLevelOnly: true, liveOnly: true, select, tag: "push/badge club rooms" },
      (columns) =>
        client
          .from("messages")
          .select(columns)
          .in("channel_id", roomIds)
          .is("thread_root_id", null)
          .is("removed_at", null)
          .order("created_at", { ascending: false })
          .limit(roomIds.length * CLUB_ROWS_PER_ROOM),
    ),
  ]);
  if (rolesRes.error) throw rolesRes.error;
  if (latestRes.error) throw latestRes.error;

  const roles = new Map<string, string>();
  for (const r of (rolesRes.data ?? []) as { org_id: string; user_id: string; role: unknown }[]) {
    if (isClubRole(r.role)) roles.set(`${r.org_id}:${r.user_id}`, r.role);
  }
  const byRoom = new Map<string, LatestRow[]>();
  for (const row of (latestRes.data ?? []) as LatestRow[]) {
    const list = byRoom.get(row.channel_id);
    if (list) list.push(row);
    else byRoom.set(row.channel_id, [row]);
  }

  let count = 0;
  for (const club of clubs) {
    if (!roles.has(`${club.orgId}:${userId}`)) continue;
    const loungeLeftOut = new Set(blocked);
    const boardLeftOut = new Set(
      [...blocked].filter((id) => {
        const role = roles.get(`${club.orgId}:${id}`);
        return !(role && (BOARD_POSTER_ROLES as readonly string[]).includes(role));
      }),
    );
    const board = clubRoomUnread(byRoom.get(club.board.channel_id) ?? [], club.board, userId, boardLeftOut);
    const lounge = board || clubRoomUnread(byRoom.get(club.lounge.channel_id) ?? [], club.lounge, userId, loungeLeftOut);
    if (board || lounge) count += 1;
  }
  return count;
}

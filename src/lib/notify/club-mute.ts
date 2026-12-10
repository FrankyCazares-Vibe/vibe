/**
 * IS A CLUB MUTED FOR SOMEONE? (Dec 9, 2026; plan Wave 4, batch 4E.)
 *
 * Franky's rule: muting a club stops its NEW EVENTS and BOARD POSTS pushes,
 * never a change or a cancel of an event you're going to. The club notices
 * (event_new, board_post) ask this before they are written or pushed.
 *
 * WHERE A MUTE LIVES (no new storage):
 *   - A MEMBER mutes the club from its chat (the bell in the club header, on
 *     the phone and on desktop). That is the existing chat mute,
 *     `channel_members.muted_until`, on the member's LOUNGE row: the row the
 *     Messages home already reads as the club's mute (`InboxClub.muted_until`,
 *     "From my Lounge row"), so the list, the unread number and the Lounge's
 *     own pushes go quiet with it. A Board row muted in the future counts too.
 *   - A FOLLOWER holds no room row, so the only mute they have is the club
 *     page's "Mute posts" (`org_post_mutes`). It counts ONLY for someone with
 *     no Lounge or Board row: a member who muted the club's feed posts still
 *     hears about its events until they mute the chat.
 *
 * A read that fails answers "not muted" (logged): a missed mute costs one
 * push, bounded by the one-a-day limit; a false mute would drop notices
 * nobody asked to lose. A database without `org_post_mutes` reads as none.
 *
 * Server-only in practice (it reads other people's rows with the service
 * role). No static `@/` import, so `club-mute.test.ts` runs under plain
 * `node --test` with a fake client.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

/** The room kinds whose row holds a member's club mute. */
export const CLUB_MUTE_ROOM_KINDS = ["lounge", "board"] as const;

/** How many user ids ride in one `.in()` filter (URL length). */
export const USER_CHUNK = 150;

export type MuteRoomRow = { user_id: string; muted_until: string | null };
export type PostMuteRow = { user_id: string };

/** `muted_until` still in the future. */
export function mutedNow(mutedUntil: string | null | undefined, now: Date): boolean {
  if (!mutedUntil) return false;
  const t = new Date(mutedUntil).getTime();
  return Number.isFinite(t) && t > now.getTime();
}

/**
 * Who of `userIds` has the club muted, from the rows read. A muted Lounge or
 * Board row mutes; a club-page mute counts only for someone with no such row.
 */
export function mutedFrom(
  userIds: readonly string[],
  roomRows: readonly MuteRoomRow[],
  postMutes: readonly PostMuteRow[],
  now: Date,
): Set<string> {
  const hasRow = new Set<string>();
  const out = new Set<string>();
  for (const r of roomRows) {
    hasRow.add(r.user_id);
    if (mutedNow(r.muted_until, now)) out.add(r.user_id);
  }
  const asked = new Set(userIds);
  for (const m of postMutes) {
    if (!hasRow.has(m.user_id)) out.add(m.user_id);
  }
  for (const id of out) if (!asked.has(id)) out.delete(id);
  return out;
}

function chunks<T>(xs: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}

type PgError = { code?: unknown; message?: unknown } | null | undefined;

function missingTable(error: PgError, table: string): boolean {
  if (!error) return false;
  const code = typeof error.code === "string" ? error.code : "";
  const message = typeof error.message === "string" ? error.message : "";
  return (code === "42P01" || code === "PGRST205") && message.includes(table);
}

async function serviceClient(): Promise<SupabaseClient> {
  const mod = await import("@/lib/supabase/service");
  return mod.createSupabaseServiceClient();
}

/**
 * Which of `userIds` have club `orgId` muted right now. One read for the
 * club's rooms, then two per chunk of {@link USER_CHUNK} people. Never
 * throws; a failed read leaves those people unmuted (header).
 */
export async function clubMutedUsers(
  orgId: string,
  userIds: readonly string[],
  client?: SupabaseClient,
  now: Date = new Date(),
): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((x) => typeof x === "string" && x))];
  if (!orgId || ids.length === 0) return new Set();
  try {
    const db = client ?? (await serviceClient());
    const rooms = await db
      .from("channels")
      .select("id")
      .eq("org_id", orgId)
      .in("kind", [...CLUB_MUTE_ROOM_KINDS]);
    if (rooms.error) {
      console.error("[notify/club-mute rooms]", rooms.error);
      return new Set();
    }
    const roomIds = ((rooms.data ?? []) as { id: string }[]).map((r) => r.id);
    const out = new Set<string>();
    for (const part of chunks(ids, USER_CHUNK)) {
      const [rows, posts] = await Promise.all([
        roomIds.length === 0
          ? Promise.resolve({ data: [] as MuteRoomRow[], error: null })
          : db.from("channel_members").select("user_id, muted_until").in("channel_id", roomIds).in("user_id", part),
        db.from("org_post_mutes").select("user_id").eq("org_id", orgId).in("user_id", part),
      ]);
      if (rows.error) {
        console.error("[notify/club-mute rows]", rows.error);
        continue;
      }
      let postRows: PostMuteRow[] = [];
      if (posts.error) {
        if (!missingTable(posts.error, "org_post_mutes")) console.error("[notify/club-mute post mutes]", posts.error);
      } else {
        postRows = (posts.data ?? []) as PostMuteRow[];
      }
      for (const id of mutedFrom(part, (rows.data ?? []) as MuteRoomRow[], postRows, now)) out.add(id);
    }
    return out;
  } catch (err) {
    console.error("[notify/club-mute]", err instanceof Error ? err.message : err);
    return new Set();
  }
}

/**
 * The club-page mutes (`org_post_mutes`) for these clubs and people, for the
 * push dispatcher's send-time re-check of new-event and Board-post pushes
 * only (never a chat push). Kept here so the club mute has one home outside
 * the chat and push code. A database without the table reads as none; any
 * other error throws, so the dispatcher fails closed.
 */
export async function readClubPostMutes(
  db: SupabaseClient,
  orgIds: readonly string[],
  userIds: readonly string[],
): Promise<Array<{ org_id: string; user_id: string }>> {
  const { data, error } = await db
    .from("org_post_mutes")
    .select("org_id, user_id")
    .in("org_id", [...orgIds])
    .in("user_id", [...userIds]);
  if (error) {
    if (missingTable(error as PgError, "org_post_mutes")) return [];
    throw error;
  }
  return (data ?? []) as Array<{ org_id: string; user_id: string }>;
}

/** Has `userId` muted club `orgId` right now? See {@link clubMutedUsers}. */
export async function isClubMuted(
  userId: string,
  orgId: string,
  client?: SupabaseClient,
  now: Date = new Date(),
): Promise<boolean> {
  const muted = await clubMutedUsers(orgId, [userId], client, now);
  return muted.has(userId);
}

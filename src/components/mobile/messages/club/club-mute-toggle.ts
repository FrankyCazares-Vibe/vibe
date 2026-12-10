/**
 * THE ORDER OF A CLUB MUTE'S TWO REQUESTS (Dec 10, 2026; review of batch B6).
 *
 * A member's club mute lives on two `channel_members` rows: the Lounge (the
 * row the bell and the Messages home read) and the Board. The push rule
 * (`mutedFrom` in `src/lib/notify/club-mute.ts`) counts EITHER row as a
 * muted club. So the bell may only say "unmuted" once BOTH rows are clear:
 *
 *   - Unmute: the Board first, then the Lounge only if the Board answered.
 *     A failed Board request leaves both rows muted, and the bell keeps
 *     saying muted (true to the pushes). It also clears a Board muted alone
 *     from the older room menu.
 *   - Mute: the Lounge first (it alone makes the club muted for the bell
 *     and for pushes), then the Board, best effort: a Board that fails to
 *     mute leaves the club muted anyway.
 *
 * Plain TypeScript with no imports, so its test runs under `node --test`.
 */

export type MuteSend = (roomId: string, quiet: boolean) => Promise<{ ok: boolean }>;

/** What the bell should show after the toggle, and whether it worked. */
export type MuteToggleResult = { ok: boolean; muted: boolean };

/**
 * Runs the requests in the safe order. `wasMuted` is what the bell showed;
 * the answer is what it should show now. `send(id, quiet)`: `quiet` true
 * means the request shows no failure toast of its own.
 */
export async function runClubMuteToggle(
  wasMuted: boolean,
  loungeId: string,
  boardId: string | null,
  send: MuteSend,
): Promise<MuteToggleResult> {
  if (wasMuted) {
    if (boardId) {
      const board = await send(boardId, false);
      if (!board.ok) return { ok: false, muted: true };
    }
    const lounge = await send(loungeId, false);
    return lounge.ok ? { ok: true, muted: false } : { ok: false, muted: true };
  }
  const lounge = await send(loungeId, false);
  if (!lounge.ok) return { ok: false, muted: false };
  if (boardId) await send(boardId, true);
  return { ok: true, muted: true };
}

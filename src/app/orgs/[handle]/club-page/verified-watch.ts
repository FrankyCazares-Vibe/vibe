/**
 * The timing rules behind VerifiedWatch.tsx (club page) and the Clubs tab's
 * "came back after a while" reload (CampusMobile.tsx), kept pure so they
 * can be tested without React (B4, Dec 9, 2026: a club checked by the
 * founders showed as unchecked until the officer reloaded by hand).
 *
 * No window, no React, no imports: safe from any file and from node --test.
 */

/** The club page asks the server again at most once in this long. */
export const VERIFIED_RECHECK_MS = 30_000;

/** The Clubs tab reloads its lists after being off screen at least this long. */
export const CLUBS_AWAY_MS = 60_000;

/**
 * True when at least `gapMs` has passed since `since`. A missing mark is
 * never due (nothing to measure from), and a clock that went backwards
 * (the phone's time was changed) is due, so a stuck clock can't stop the
 * check for good.
 */
export function isDue(since: number | null, now: number, gapMs: number): boolean {
  if (since === null || !Number.isFinite(since) || !Number.isFinite(now)) return false;
  if (now < since) return true;
  return now - since >= gapMs;
}

/** Whether the club page watches at all: only its officers, only while unchecked. */
export function watchesForCheck(verified: boolean, isOfficer: boolean): boolean {
  return isOfficer && !verified;
}

/**
 * The club page came back on screen (or into focus) at `now`, last asked
 * at `lastAsked`: ask again? Officers of an unchecked club only, and not
 * twice inside VERIFIED_RECHECK_MS (focus and visibilitychange both fire on
 * the same return).
 */
export function shouldRecheckVerified(input: {
  verified: boolean;
  isOfficer: boolean;
  visible: boolean;
  lastAsked: number | null;
  now: number;
}): boolean {
  if (!watchesForCheck(input.verified, input.isOfficer) || !input.visible) return false;
  return isDue(input.lastAsked, input.now, VERIFIED_RECHECK_MS);
}

/**
 * The club went from unchecked to checked while this page was open: the
 * cached "clubs I run" (which says whether a club may hold events) is now
 * wrong and must be asked again. Not on the first render (`prev` null).
 */
export function becameVerified(prev: boolean | null, next: boolean): boolean {
  return prev === false && next === true;
}

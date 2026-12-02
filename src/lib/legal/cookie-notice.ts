/**
 * The cookie notice's rules (`src/components/legal/CookieNotice.tsx`).
 *
 * "Vibe only uses cookies that keep you signed in and your account safe. No
 * ads, no trackers." Both kinds are strictly necessary (the sign-in cookies
 * and the security cookie in src/lib/auth/known-device.ts), so there is no
 * consent to ask for and nothing to decline. The notice says so once, on the
 * signed-out pages. Closing it writes ONE note in the browser, under the key
 * below. Nothing is sent to Vibe, nothing is counted, and no cookie is set
 * (Privacy Policy section 7 says the same: change both together).
 *
 * No imports, so the test loads this file directly.
 */

/** The one browser-storage key. The value says only "closed". */
export const COOKIE_NOTICE_STORAGE_KEY = "vibe_cookie_notice_closed";
const CLOSED = "1";

/** The words on the notice. No "Accept" and no "Decline": there is no choice to make. */
export const COOKIE_NOTICE_COPY = {
  label: "Cookie notice",
  text: "Vibe only uses cookies that keep you signed in and your account safe. No ads, no trackers.",
  link: "Privacy Policy",
  linkHref: "/legal/privacy",
  button: "Got it",
} as const;

/**
 * What the notice must never sit on top of: the landing's and the waitlist's
 * buttons, the sign-in forms' submit button and error messages (a covered one
 * looks like nothing happened), the box that checks you are a person
 * (TurnstileBox carries the attribute), and every field, box, button and link
 * on the sign-in and sign-up pages. While one of them is under the notice's
 * place, the notice steps out of the way.
 */
export const COOKIE_NOTICE_KEEP_CLEAR =
  ".vln-btn, .vibe-auth-submit, .vibe-auth-error, [data-keep-clear], " +
  ".vibe-auth-page :is(input, select, textarea, label, button, a)";

/** Clear space kept around those, in px. */
export const COOKIE_NOTICE_GAP = 8;

/**
 * While the notice is up, the sign-in and sign-up pages keep this much room
 * at their foot (cookie-notice.css), so their last field, link and button can
 * always sit above it: the notice's height, its distance from the bottom of
 * the window, and the clear gap. In px; 0 when there is nothing to measure.
 */
export function cookieNoticeRoom(height: number, bottom: number, gap = COOKIE_NOTICE_GAP): number {
  if (!Number.isFinite(height) || height <= 0) return 0;
  return Math.ceil(height + (Number.isFinite(bottom) && bottom > 0 ? bottom : 0) + gap);
}

/** The custom property and the attribute on <html> that carry the room. */
export const COOKIE_NOTICE_ROOM_VAR = "--cookie-notice-room";
export const COOKIE_NOTICE_ROOM_ATTR = "data-cookie-notice-room";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** Has this browser closed the notice before? False when storage can't be read. */
export function cookieNoticeClosed(storage: StorageLike | null | undefined): boolean {
  try {
    return storage?.getItem(COOKIE_NOTICE_STORAGE_KEY) === CLOSED;
  } catch {
    return false;
  }
}

/** Remember the close. False when the browser refused (private mode, storage off). */
export function rememberCookieNoticeClosed(storage: StorageLike | null | undefined): boolean {
  try {
    if (!storage) return false;
    storage.setItem(COOKIE_NOTICE_STORAGE_KEY, CLOSED);
    return true;
  } catch {
    return false;
  }
}

/**
 * Never inside another page's frame (the mini messenger frames
 * `/messages?mini=1`, and a signed-out frame can land on the log-in page),
 * and never on an address that carries `mini=1` itself.
 */
export function cookieNoticeAllowedHere(framed: boolean, search: string): boolean {
  if (framed) return false;
  return !/(^|[?&])mini=1(&|$)/.test(search);
}

export type Box = { left: number; top: number; right: number; bottom: number };

/** Do two boxes come within `gap` px of each other? An empty box touches nothing. */
export function boxesTouch(a: Box, b: Box, gap = 0): boolean {
  if (a.right <= a.left || a.bottom <= a.top || b.right <= b.left || b.bottom <= b.top) return false;
  return a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
}

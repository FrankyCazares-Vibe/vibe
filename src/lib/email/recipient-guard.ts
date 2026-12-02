/**
 * No email ever goes to a sign-in ID (src/lib/auth/signin-id.ts). A sign-in
 * ID is how Supabase knows an account made without a code, and it isn't an
 * inbox. The two places that actually send (sendWithLog in send-log-core.ts,
 * for every email the app sends itself, and postToResend in resend-fetch.ts,
 * for the Send Email Hook) both ask this first, so no caller can send one by
 * mistake. They log the fixed line below, send nothing and answer "not sent".
 *
 * Pure: its one import is pure too, so the node test runner loads it.
 */

import { SIGNIN_ID_DOMAIN } from "../auth/signin-id";

/** The one line logged when a send is stopped. It never holds the address. */
export const SIGNIN_ID_NOT_SENT_LINE = "[email] not sent: the address is a sign-in ID, not an inbox";

const AT_SIGNIN_DOMAIN = `@${SIGNIN_ID_DOMAIN}`;

/**
 * True when any recipient is at the sign-in ID domain, in any capitals, with
 * spaces, a trailing dot or a display name around it ("Name <...>"). Broader
 * than isSigninId on purpose: nothing at that domain is an inbox.
 */
export function namesSigninId(to: unknown): boolean {
  const list: unknown[] = Array.isArray(to) ? to : [to];
  return list.some((address) => {
    if (typeof address !== "string") return false;
    const text = address.toLowerCase();
    const at = text.indexOf(AT_SIGNIN_DOMAIN);
    if (at < 0) return false;
    // What follows the domain: nothing, a dot, a ">" or a space.
    return /^\.?(?:[>\s]|$)/.test(text.slice(at + AT_SIGNIN_DOMAIN.length));
  });
}

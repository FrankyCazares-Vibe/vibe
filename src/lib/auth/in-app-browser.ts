/**
 * Instagram's own browser, and the others like it (Facebook, TikTok,
 * Snapchat, LinkedIn): a sign-in made there stays there, so the quick start
 * suggests opening the page in Safari or Chrome first, with a link to copy.
 *
 * UNVERIFIED, as in src/lib/pwa/display-mode.ts: these are the markers each
 * app is widely reported to add to its user agent, and they can change. The
 * store apps (src/lib/native/detect.ts) are never an in-app browser here.
 *
 * Pure: two pure imports, so the node test runner loads it.
 */

import { detectAppShell } from "../native/detect";
import { sanitizeReturnTo } from "./login-next";

/** The same list as display-mode.ts. */
const IN_APP = /Instagram|FBAN|FBAV|musical_ly|BytedanceWebview|TikTok|Snapchat|LinkedInApp/;

export function isInAppBrowser(ua: unknown): boolean {
  if (typeof ua !== "string" || !ua) return false;
  if (detectAppShell(ua)) return false;
  return IN_APP.test(ua);
}

/**
 * The link to copy and open in a real browser, built only from what is safe
 * to share: this site, the page (sign-up or a club link), an access code
 * that came in the link or was typed, and the return address (`next`) the
 * person came in with, if it passes sanitizeReturnTo. Never the email,
 * username, password or anything else typed on the page. A club link wins:
 * its own way back comes from the club link it holds.
 */
export function startPageLink(
  origin: string,
  page: { clubCode: string | null; accessCode: string | null; returnTo?: string | null },
): string {
  const base = origin.replace(/\/+$/, "");
  if (page.clubCode && /^[0-9A-Z]{16}$/.test(page.clubCode)) return `${base}/c/${page.clubCode}`;
  const code = page.accessCode && /^VIBE-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(page.accessCode) ? page.accessCode : null;
  const next = sanitizeReturnTo(page.returnTo);
  const query = [
    code ? `access_code=${encodeURIComponent(code)}` : null,
    next ? `next=${encodeURIComponent(next)}` : null,
  ].filter(Boolean);
  return query.length ? `${base}/auth/signup?${query.join("&")}` : `${base}/auth/signup`;
}

/** What the help says (Franky's words for the first line). */
export const IN_APP_COPY = {
  line: "Open this in Safari or Chrome first. It's easier to get back in there.",
  how: "Use this app's menu to open the page in your browser, or copy the link and paste it there.",
  copy: "Copy link",
  copied: "Link copied.",
  failed: "Couldn't copy it. Try this app's menu instead.",
  anyway: "You can keep going here too.",
} as const;

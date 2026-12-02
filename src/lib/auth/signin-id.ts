/**
 * The sign-in ID of an account made without a code (Franky, Dec 1, 2026:
 * join first, verify later). Supabase needs an address to sign in with, and
 * the school email typed at sign-up isn't proven yet, so these accounts get a
 * random one that never changes. It isn't an inbox: nothing is ever sent to
 * it, and no page shows it. People sign in with their @username, or with an
 * email once they have confirmed it. Pure, so the browser and tests can use it.
 */
export const SIGNIN_ID_DOMAIN = "signin.vibe.invalid";

const SIGNIN_ID = /^[0-9a-f]{32}@signin\.vibe\.invalid$/;

export function isSigninId(email: string | null | undefined): boolean {
  return typeof email === "string" && SIGNIN_ID.test(email.trim().toLowerCase());
}

/**
 * True for any address at the sign-in ID domain, however it's written
 * (capitals, spaces, a trailing dot, "Name <...>"). Broader than isSigninId
 * on purpose: nothing at that domain is an inbox, and none of it is shown.
 */
export function atSigninIdDomain(address: unknown): boolean {
  if (typeof address !== "string") return false;
  const text = address.toLowerCase();
  const at = text.indexOf(`@${SIGNIN_ID_DOMAIN}`);
  return at >= 0 && /^\.?(?:[>\s]|$)/.test(text.slice(at + SIGNIN_ID_DOMAIN.length + 1));
}

/** The sign-in email to show a person: null when it's a sign-in ID. */
export function shownSignInEmail(email: string | null | undefined): string | null {
  return email && email.trim() && !atSigninIdDomain(email) ? email : null;
}

/**
 * How a page names the signed-in account: its sign-in email when that is a
 * real one, else "@username", else null. Never a sign-in ID.
 */
export function accountLabel(email: string | null | undefined, username: string | null | undefined): string | null {
  const shown = shownSignInEmail(email);
  if (shown) return shown;
  const name = typeof username === "string" ? username.trim().replace(/^@/, "") : "";
  return /^[a-z0-9_]{1,30}$/i.test(name) ? `@${name.toLowerCase()}` : null;
}

/** A typed username: no "@" in front, no spaces around it, lowercase. Null when it's an email. */
export function typedUsername(raw: string): string | null {
  const text = raw.trim().replace(/^@/, "").toLowerCase();
  return text && !text.includes("@") ? text : null;
}

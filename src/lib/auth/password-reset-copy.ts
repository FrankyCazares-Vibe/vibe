/**
 * What the forgot-password page (src/app/auth/forgot-password/page.tsx) says
 * after POST /api/auth/password-reset. Kept here, with no imports, so the
 * node test runner loads it (password-reset-limits.test.ts runs the limits
 * and this copy together).
 */

/**
 * The per-network limit's window is 15 minutes; the per-address one is the
 * UTC day (src/lib/auth/password-reset-limits.ts). Retry-After is the time
 * actually left in the window that refused.
 */
const DEFAULT_RETRY_MINUTES = 15;

/**
 * The forgot-password page's own words (join first, verify later, Dec 2026).
 * POST /api/auth/password-reset emails a way back in to the email an account
 * logs in with (a reset link), or to one it has confirmed: a reset link that
 * names the @username for an account made at the quick sign-up, or a note
 * naming the email to use for an older account. A school email only typed at
 * the quick sign-up gets nothing, so a student with no confirmed email is
 * sent to help. The answer stays the same for every address.
 */
export const FORGOT_COPY = {
  sub: "Type the email you log in with, or one you've confirmed in Settings. If it's on a Vibe account, we'll email you a way back in.",
  hint: "not your @username",
  noEmailYet:
    "Joined with a username and never confirmed an email? We can't email you. Write to help@connectvibe.app.",
  helpAddress: "help@connectvibe.app",
  username: "Type your email, not your @username.",
  empty: "Type the email you log in with.",
} as const;

/** True when what was typed is an @username, not an email: the page asks for an email instead. */
export function looksLikeUsername(typed: string): boolean {
  const text = typed.trim();
  return text !== "" && (text.startsWith("@") ? !text.slice(1).includes("@") : !text.includes("@"));
}

export const UNAVAILABLE_COPY =
  "Password reset isn't available right now. Try again in a few minutes.";

/**
 * The 429's `code` says why: "limiter_unavailable" when the server couldn't
 * count the request and refused it to be safe, "rate_limited" when a limit
 * is spent (src/app/api/auth/password-reset/route.ts).
 */
export function tooManyRequestsCopy(retryAfter: string | null, code: unknown): string {
  if (code === "limiter_unavailable") return UNAVAILABLE_COPY;
  const seconds = Number(retryAfter);
  const known = retryAfter !== null && Number.isFinite(seconds) && seconds > 0;
  // No code: an answer from before the code existed, when a wait shorter
  // than the shortest limit meant the server couldn't count the request.
  if (code !== "rate_limited" && known && seconds < DEFAULT_RETRY_MINUTES * 60) return UNAVAILABLE_COPY;
  // Over an hour is the per-address daily limit. It resets at midnight UTC,
  // which is evening in Indiana, so "tomorrow" could be too early: 24 hours
  // is the longest the wait can be.
  if (known && seconds > 60 * 60) {
    return "Too many reset requests. Try again in 24 hours.";
  }
  const minutes = known ? Math.max(1, Math.ceil(seconds / 60)) : DEFAULT_RETRY_MINUTES;
  return `Too many reset requests. Try again in ${minutes === 1 ? "a minute" : `${minutes} minutes`}.`;
}

/**
 * What to tell the student after POST /api/auth/password-reset, or null when
 * the request went through. Never the server's own text: a 503 carries a
 * config message meant for us, and a 5xx from the host may not be JSON.
 */
export function resetRequestError(
  status: number,
  retryAfter: string | null,
  body: unknown,
): string | null {
  if (status === 429) {
    const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : null;
    return tooManyRequestsCopy(retryAfter, code);
  }
  const ok =
    status >= 200 &&
    status < 300 &&
    typeof body === "object" &&
    body !== null &&
    (body as { ok?: unknown }).ok === true;
  return ok ? null : UNAVAILABLE_COPY;
}

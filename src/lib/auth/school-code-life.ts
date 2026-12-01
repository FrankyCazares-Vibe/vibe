/**
 * How long a school-email code works: one number for the server (the code's
 * window, school-email-token.ts) and the words the pages and the email say.
 * No server-only imports, so the school-email page can read it too.
 *
 * Nov 28, 2026: from 30 minutes to 6 hours, so an email that arrives late
 * still has a working code.
 *
 * The code is checked for this window and the one before, so it works for at
 * least SCHOOL_CODE_WINDOW_SEC and at most twice that, and a resend inside a
 * window repeats the same code (a late first email and its resend agree).
 * Guessing is bounded per account by the confirm route's limiter (5 tries a
 * quarter hour), and only two codes are ever live, so the odds of a guess do
 * not change with the window's length.
 */
export const SCHOOL_CODE_WINDOW_SEC = 6 * 60 * 60;

/** The window in words, for "It works for at least …". */
export const SCHOOL_CODE_LIFE_WORDS = "6 hours";

/**
 * After a failed send, whether to offer "I already have a code" (`status` is
 * the HTTP one, 0 when there was no answer). An earlier code may still work
 * whatever failed: a limit, the email service, the server, the connection or
 * the sign-in. Not when the server refused the address itself (400, 403,
 * 409), because no code can work for that. Every check stays on the server.
 *
 * public/html/onboarding.html has a hand copy (purdue-wait.test.ts).
 */
export function offersCodeBox(status: number): boolean {
  return status !== 400 && status !== 403 && status !== 409;
}

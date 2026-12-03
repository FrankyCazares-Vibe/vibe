/**
 * The sentences a student may be shown from /api/me/personal-email and
 * /api/me/school-checkin when they refuse something. The shared failure copy
 * (src/lib/feedback/failure-copy.ts) replaces most of a route's own text, so
 * without this a wrong code read "Couldn't add that email." and a school
 * address read "Couldn't send the code."
 *
 * Only an answer that is exactly one of these is shown ({@link knownLine}).
 * Anything else a server could say is not, and the shared copy stands.
 *
 * The personal-email route answers with these. The check-in route has its own
 * copies; personal-email-lines.test.ts checks they're the same. No imports,
 * so the form, the routes and the tests can all load it.
 */

/** 400s from /api/me/personal-email. */
export const PERSONAL_EMAIL_LINES = {
  invalidEmail: "That doesn't look like an email address.",
  schoolEmail: "That's a school email. Add a personal one, like Gmail or iCloud.",
  sameAsSignIn: "That's already the email you sign in with.",
  otherEmail: "Enter the personal email you sent the code to.",
  codeShape: "Enter the 8-digit code from the email.",
  codeInvalid: "That code didn't match. Check the newest email: codes work for 30 minutes.",
} as const;

/** 400s from /api/me/school-checkin. */
export const CHECKIN_LINES = {
  nothingOpen: "There's no check-in waiting on your account.",
  codeShape: "Enter the 8-digit code from the email.",
  codeInvalid: "That code didn't match. Use the newest email from Vibe to your school address.",
} as const;

/** 429s that say how long is left. A refused send says it sent nothing. */
export const WAIT_LINES = {
  send: (wait: string) => `No new email was sent. You can try again in ${wait}.`,
  sendNetwork: (wait: string) =>
    `No new email was sent. There have been a lot of requests from this network. Try again in ${wait}.`,
  tries: (wait: string) => `Too many tries. Wait ${wait}, then ask for a new code.`,
  checkinTries: (wait: string) => `Too many tries. Wait ${wait}, then try again.`,
} as const;

/** The other 429s. The last two are the limiter itself being down, not a limit. */
export const LIMIT_LINES = {
  triesNetwork: "Lots of tries from this network. Try again later this hour.",
  checkinSends: "We've sent it a few times today. Try again tomorrow, or add a personal email instead.",
  checkinSendNetwork: "Lots of requests from this network. Try again later.",
  sendDown: "Couldn't send the code right now. Try again in a minute.",
  checkDown: "Couldn't check your code right now. Try again in a minute.",
} as const;

const FIXED_400: readonly string[] = [...Object.values(PERSONAL_EMAIL_LINES), ...Object.values(CHECKIN_LINES)];
const FIXED_429: readonly string[] = Object.values(LIMIT_LINES);

/** Whether `text` is one of the WAIT_LINES with a real wait in it: "a minute", or 2 to 60 minutes. */
function isWaitLine(text: string): boolean {
  const wait = /\b(a minute|[2-9] minutes|[1-5]\d minutes|60 minutes)\b/.exec(text)?.[1];
  return wait !== undefined && Object.values(WAIT_LINES).some((line) => line(wait) === text);
}

/** The route's own sentence when it's one of ours, else null. Never anything else a server says. */
export function knownLine(r: { status: number; error: string | null }): string | null {
  const text = r.error;
  if (!text) return null;
  if (r.status === 400) return FIXED_400.includes(text) ? text : null;
  if (r.status === 429) return FIXED_429.includes(text) || isWaitLine(text) ? text : null;
  return null;
}

/**
 * Failure copy: what a student sees when a request is refused
 * (silent-failure design, handoffs/2026-09-11-silent-failure-design.md §1).
 *
 * Pure and DOM-free, apart from one read of the user agent (is this the
 * store app?) that is null on the server and in `node --test`. `vibeRequest`
 * (./request.ts) builds the signal from the response and shows the result in
 * a toast. The first matching rule wins, in the design table's order.
 *
 * The static pages can't import TS, so public/html/_persistence.js keeps a
 * copy of this table in `vibeFeedbackInit`. Change both together.
 *
 * The static pages mirror the store-app line under `plus_required`
 * (public/html/_persistence.js, _vibeInStoreApp): the Android app reaches them
 * on wide screens, where it gets the desktop layout.
 */

import { appShellOnClient } from "@/lib/native/detect";

export type FailureSignal = {
  status: number;
  code: string | null;
  error: string | null;
  retryAfterSec: number | null;
  /**
   * Which input the server refused, when a form has several (the word filter
   * sends it with `content_blocked`: "bio", "name", "content"…). Optional, so
   * a caller that doesn't read it off the body still typechecks.
   */
  field?: string | null;
};

export type ToastAction = { label: string; href: string };

/** Where a restricted student reads what happened, and how to appeal. */
const SUSPENDED_PAGE = "/account/suspended";

/** The address a student writes to about a restriction (plan §5, S64). */
const SUPPORT_EMAIL = "help@connectvibe.app";

/** Server `error` tokens that say nothing to a student. */
const GENERIC_ERRORS = new Set([
  "unauthorized",
  "forbidden",
  "request failed",
  "unavailable",
  "not found",
  "invalid json",
  "bad request",
  "internal server error",
]);

/** 429s that last until tomorrow and carry their own sentence (src/lib/limits/new-account.ts). */
const DAY_LIMIT_CODES: ReadonlySet<string> = new Set(["new_follow_limit", "new_chat_limit"]);

/** The only 400 strings worth showing verbatim; the rest are developer-facing. */
const PASS_THROUGH_400 = new Set(["Comment is empty", "Message too long", "Empty message"]);
const EXCEEDS_LIMIT = /exceeds \d+ characters/;

/**
 * Conservative "reads like a sentence" check for 403/409 `error` strings: a
 * capital first letter, at least three words, everyday punctuation only, and
 * nothing code-shaped. "Join the org first" and "That handle is taken" pass;
 * "Admin only", "Forbidden" and "channel_ids must be UUIDs" don't. → … · count
 * as everyday: the org-create 403 ends "(Profile → School verification.)".
 */
function isHumanSentence(error: string | null): error is string {
  if (!error) return false;
  const s = error.trim();
  if (s.length === 0 || s.length > 160) return false;
  if (GENERIC_ERRORS.has(s.toLowerCase())) return false;
  if (!/^[A-Z]/.test(s)) return false;
  if (s.split(/\s+/).length < 3) return false;
  if (!/^[A-Za-z0-9 ,.'’"“”!?:()/&—–→…·-]+$/.test(s)) return false;
  return !/\b(json|uuid|null|undefined|ids?)\b/i.test(s);
}

/** The caller's own line, never empty, always ending in punctuation. */
function asSentence(line: string): string {
  const s = line.trim() || "Something went wrong.";
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** The caller's line plus " Try again.", unless it already says so. */
function withTryAgain(line: string): string {
  const s = asSentence(line);
  return /try again/i.test(s) ? s : `${s} Try again.`;
}

/**
 * Retry-After from `tooManyRequests` is the whole window (60 s up to an hour),
 * not the time left, so only a sub-minute value is quoted exactly and a long
 * window doesn't promise "a minute".
 */
function retryLine(sec: number | null): string {
  if (sec !== null && sec > 0 && sec < 60) {
    const n = Math.ceil(sec);
    return `Try again in ${n} second${n === 1 ? "" : "s"}.`;
  }
  if (sec !== null && sec >= 120) return "Try again later.";
  return "Try again in a minute.";
}

/**
 * One short plain-English line for a failed request, plus the action that
 * fixes it when there is one. `fallback` is the caller's own line ("Couldn't
 * post your comment."); `here` is the page to come back to after Sign in or
 * Review Terms (pathname + search).
 */
export function describeFailure(
  sig: FailureSignal,
  fallback: string,
  here: string,
): { message: string; action?: ToastAction; field?: string } {
  const { status, code, error } = sig;
  const next = encodeURIComponent(here || "/");

  if (status === 0) {
    return { message: "Couldn't reach Vibe. Check your connection and try again." };
  }
  if (status === 401) {
    return {
      message: "You've been signed out. Sign in and try again.",
      action: { label: "Sign in", href: `/auth/login?next=${next}` },
    };
  }
  if (status === 403 && code === "terms_required") {
    return {
      message: "Accept the Terms first, then try again.",
      action: { label: "Review Terms", href: `/auth/terms?next=${next}` },
    };
  }
  // The three moderation 403s sit here, above the generic 403 below, because
  // each one has somewhere to send the student. None of them can fall through
  // `isHumanSentence`: "You don't have access to do that." is a telling-off
  // that leaves them nowhere.
  //
  // Posting, commenting and messaging need a verified school email (S64). The
  // page that sends the code is /auth/school-email; /auth/verify-school is
  // where the emailed LINK lands, so never point a student at that one.
  if (status === 403 && code === "school_email_required") {
    return {
      message: "Verify your school email to post.",
      action: { label: "Verify", href: `/auth/school-email?next=${next}` },
    };
  }
  // A suspension or a ban. The page says what happened, until when, and how
  // to appeal — this line deliberately doesn't repeat any of it.
  if (status === 403 && code === "account_restricted") {
    return {
      message: "Your account is restricted.",
      action: { label: "See details", href: SUSPENDED_PAGE },
    };
  }
  // The school address itself is restricted (a banned student signing up
  // again). No action: there is nothing they can do in the app about it.
  if (status === 403 && code === "school_email_restricted") {
    return {
      message: `This school email can't be used on Vibe. Questions: ${SUPPORT_EMAIL}`,
    };
  }
  // A Vibe+ gate is not a wrist-slap: the student did nothing wrong, they just
  // don't have the plan. "You don't have access to do that." (the generic 403
  // below) reads as a telling-off and gives them nowhere to go — and the
  // route's own sentence, `plusRequiredResponse()` in
  // src/lib/premium/require-plus.ts, can't fall through `isHumanSentence`
  // anyway, because "Vibe+" contains a "+". Say the plain thing and point at
  // the page. `/plus` re-checks `next` with isSafeRelativePath, so an
  // attacker-shaped path lands on the page with no back link rather than off
  // the site.
  if (status === 403 && code === "plus_required") {
    // Inside the App Store / Google Play app Vibe+ isn't for sale
    // (handoffs/wave-plan-pwa/plan.md §5 SD1), so there is no plan to name
    // and no page to point at: /plus there has nothing to buy. Read here
    // rather than passed in, so every caller keeps its signature
    // (critic-s2s3.md item 17).
    if (appShellOnClient()) return { message: "That isn't available in the app." };
    return {
      message: "That's a Vibe+ feature.",
      action: { label: "See Vibe+", href: `/plus?next=${next}` },
    };
  }
  // The cap on signed-out reads (src/lib/security/anon-read-limit.ts,
  // ANON_READ_LINE): a busy hour for visitors who aren't signed in, nothing
  // this one did. Signing in is the way past it, so the pill is Sign in, not
  // a Retry the same hour refuses again.
  if (status === 429 && code === "anon_read_limited") {
    return {
      message: "Vibe is getting a lot of visits from people who aren't signed in. Try again later, or sign in.",
      action: { label: "Sign in", href: `/auth/login?next=${next}` },
    };
  }
  // A new account's daily limits (its first 7 days: follows and new chats,
  // the same for every account). Waiting until tomorrow is the answer, so the
  // server's own sentence says it, not "You're going a little fast."
  if (status === 429 && code !== null && DAY_LIMIT_CODES.has(code) && isHumanSentence(error)) {
    return { message: error.trim() };
  }
  if (status === 429) {
    return { message: `You're going a little fast. ${retryLine(sig.retryAfterSec)}` };
  }
  if (status === 403) {
    // "Unavailable" is the block check (either direction) on follows and DMs.
    if (error === "Unavailable") return { message: "You can't follow or message this person." };
    if (isHumanSentence(error)) return { message: error.trim() };
    // "Forbidden", "Request failed", "Admin only"… A 403 with no JSON error
    // at all falls through to the non-JSON line at the bottom.
    if (error) return { message: "You don't have access to do that." };
  }
  // The word filter (422). Without a branch of its own this landed on the
  // caller's "Couldn't post your comment. Try again." — which is wrong twice:
  // trying again does nothing, and it doesn't say what to change. `field`
  // rides along so a form with several inputs can point at the right one.
  // We never repeat the word that matched.
  // The display name rule (src/lib/profile/name-rule.ts): what to leave out,
  // with the field so the form can point at the name. Twin in
  // public/html/_persistence.js; change both together.
  if (status === 422 && code === "name_not_allowed") {
    return {
      message: "That name can't be used on Vibe. Leave out check marks, and don't say you're verified or part of the Vibe team.",
      ...(sig.field ? { field: sig.field } : {}),
    };
  }
  if (status === 422 && code === "content_blocked") {
    return {
      message: "That includes words that aren't allowed on Vibe. Edit it and try again.",
      ...(sig.field ? { field: sig.field } : {}),
    };
  }
  // School-email verification couldn't reach the restriction check, so nobody
  // verifies until it can (src/lib/auth/school-email-apply.ts). The server's
  // own sentence carries the useful part — waiting IS the fix — which the
  // generic 5xx line at the bottom would throw away. Passed through rather
  // than restated here, the same way the 409 below is.
  if (status === 503 && code === "restriction_check_failed" && isHumanSentence(error)) {
    return { message: error.trim() };
  }
  if (status === 404) return { message: "That's no longer available." };
  if (status === 409 && isHumanSentence(error)) return { message: error.trim() };
  if (status === 400) {
    if (error && (PASS_THROUGH_400.has(error) || EXCEEDS_LIMIT.test(error))) {
      return { message: error };
    }
    return { message: asSentence(fallback) };
  }
  // 5xx, a non-JSON body, a 2xx with ok:false, and anything unmapped.
  return { message: withTryAgain(fallback) };
}

/**
 * Statuses where loading again gets the same answer: a bad request (400), a
 * refusal (403), something that's gone (404), the word filter (422). A failed
 * first load with one of these shows its line without a Retry button
 * (wave B, B5: a deleted post said "That's no longer available." above a
 * Retry that could only fail again). Everything else keeps Retry: offline,
 * 408, 409, 429, 5xx, a 2xx with the wrong shape.
 *
 * public/html/_persistence.js keeps the same list as `NO_RETRY` in
 * `vibeFeedbackInit` (failure-copy.test.ts checks the two match).
 */
export const NO_RETRY_STATUSES: readonly number[] = Object.freeze([400, 403, 404, 422]);

/**
 * Whether a Retry button can help after a failure with this status. Pass the
 * student's line too: when it says "Try again" (a 403 or 422 whose body
 * isn't our JSON falls through to the caller's line + " Try again."), the
 * button stays, so the line and the button never disagree. Capital T on
 * purpose: the word filter's "Edit it and try again." is about editing, not
 * retrying. Additive only: `describeFailure`'s return shape is unchanged.
 */
export function failureRetryable(status: number, message = ""): boolean {
  if (!NO_RETRY_STATUSES.includes(status)) return true;
  return /\bTry again\b/.test(message);
}

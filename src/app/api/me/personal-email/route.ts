import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import {
  isSchoolAddress,
  normalizePersonalEmail,
  personalEmailCode,
  verifyPersonalEmailCode,
} from "@/lib/auth/personal-email";
import { LIMIT_LINES, PERSONAL_EMAIL_LINES, WAIT_LINES } from "@/lib/auth/personal-email-lines";
import { isSchoolVerifySecretConfigured } from "@/lib/auth/school-email-token";
import { atSigninIdDomain, isSigninId } from "@/lib/auth/signin-id";
import { findByConfirmedEmail } from "@/lib/auth/signin-id-lookup";
import { isMissingColumnError } from "@/lib/db/missing-column";
import { sendPersonalEmailCodeEmail } from "@/lib/email/resend-transactional";
import { limitFor } from "@/lib/limits/budgets";
import { clientNetworkCode, rateLimit, tooManyRequests, type RateLimitResult } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient, isSupabaseServiceConfigured } from "@/lib/supabase/service";

/**
 * /api/me/personal-email — the personal address an account can add after
 * sign-up (school email first, S75). What a stored one does depends on the
 * account's sign-in email:
 *   - a school address: it ends the yearly school check-in
 *     (src/lib/auth/school-checkin.ts); sign-in and password resets stay on
 *     the school email;
 *   - a sign-in ID (src/lib/auth/signin-id.ts): it is one more way to log in
 *     (api/auth/username-login) and a password reset can go to it
 *     (api/auth/password-reset);
 *   - any other email: sign-in and password resets stay on that email.
 * Private: `users.personal_email` has no client grant (20261008130000), so
 * every read and write is here, service role, scoped to the session's user.
 *
 *   GET     { ok, available, personal_email, suggested, school_sign_in, signin_id,
 *             reset_without_personal }
 *           `available` false until the columns exist. `school_sign_in`: the
 *           sign-in email is a school address. `signin_id`: the account signs
 *           in with a sign-in ID. Both let the page say what the address does
 *           for this account. `suggested`: a school sign-in and no personal
 *           one set, which is when the app offers the step.
 *           `reset_without_personal`: a password reset still reaches this
 *           account with no personal email (`resetReachesWithoutPersonal`).
 *           False means Remove asks first.
 *   POST    { email }        → emails an 8-digit code to it. Answers ok and
 *           sends NOTHING when another account already uses the address, so
 *           the route never says whose an address is.
 *   PUT     { email, code }  → stores the address, proven.
 *   DELETE                   → removes it.
 *
 * Only a proven address is ever stored.
 */

const TAG = "me/personal-email";
/** The columns of 20261008130000: missing until that file is applied. */
const COLUMNS = ["personal_email", "personal_email_verified_at"] as const;
const NO_STORE = { "cache-control": "no-store" } as const;
const NOT_YET = "Adding a personal email isn't available yet.";
const NOT_AVAILABLE = {
  ok: true,
  available: false,
  personal_email: null,
  suggested: false,
  school_sign_in: false,
  signin_id: false,
  reset_without_personal: false,
};
const SEND_WINDOW_SEC = 3600;
const TRY_WINDOW_SEC = 900;

const json = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });
const fail = (status: number, code: string, error: string) => json({ ok: false, code, error }, status);

/** Every limit here fails closed: when the limiter can't count, these say so, not "you've asked too often". */
const SEND_DOWN = LIMIT_LINES.sendDown;
const CHECK_DOWN = LIMIT_LINES.checkDown;

/** The 429 for a refused limit: `limitCopy` when the count is spent, `downCopy` when the limiter couldn't count. */
function denied(result: RateLimitResult, limitCopy: string, downCopy: string) {
  return tooManyRequests(result, result.reason === "unavailable" ? downCopy : limitCopy);
}

/** The wait actually left, as the Retry-After header says it (rounded up to whole minutes). */
function waitLeft(retryAfterSec: number): string {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  return minutes === 1 ? "a minute" : `${minutes} minutes`;
}

async function signedIn() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  return error || !user ? null : user;
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * True when a password reset still reaches this account without its personal
 * email (api/auth/password-reset), by the reset's own rule:
 *   - it signs in with a real email: the reset goes there;
 *   - it signs in with a sign-in ID: only when its confirmed school email
 *     finds it (findByConfirmedEmail: no other account holds that address,
 *     and none signs in with it).
 * False when the lookup fails, so Remove asks.
 */
async function resetReachesWithoutPersonal(
  service: SupabaseClient,
  user: { id: string; email?: string | null },
  school: { email: unknown; verified: unknown },
): Promise<boolean> {
  if (!isSigninId(user.email)) return !!user.email && !atSigninIdDomain(user.email);
  if (school.verified !== true || typeof school.email !== "string" || !school.email) return false;
  try {
    const found = await findByConfirmedEmail(service, school.email);
    return found?.id === user.id;
  } catch {
    console.error(`[${TAG} GET reset check] lookup failed`);
    return false;
  }
}

export async function GET() {
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");
  if (!isSupabaseServiceConfigured()) return json(NOT_AVAILABLE);

  const service = createSupabaseServiceClient();
  const { data, error } = await service
    .from("users")
    .select("personal_email, school_email, school_verified")
    .eq("id", user.id)
    .maybeSingle();
  if (error) {
    if (isMissingColumnError(error, COLUMNS)) return json(NOT_AVAILABLE);
    console.error(`[${TAG} GET]`, error.code, error.message);
    return fail(500, "request_failed", "Request failed");
  }
  const personal = typeof data?.personal_email === "string" ? data.personal_email : null;
  const schoolSignIn = !!user.email && isSchoolAddress(user.email);
  return json({
    ok: true,
    available: true,
    personal_email: personal,
    suggested: !personal && schoolSignIn,
    school_sign_in: schoolSignIn,
    signin_id: isSigninId(user.email),
    reset_without_personal: await resetReachesWithoutPersonal(service, user, {
      email: data?.school_email,
      verified: data?.school_verified,
    }),
  });
}

export async function POST(req: Request) {
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");
  if (!isSchoolVerifySecretConfigured() || !isSupabaseServiceConfigured()) return fail(503, "not_available", NOT_YET);

  const body = await readBody(req);
  const email = normalizePersonalEmail(body?.email);
  if (!email) return fail(400, "invalid_email", PERSONAL_EMAIL_LINES.invalidEmail);
  if (isSchoolAddress(email)) {
    return fail(400, "school_email", PERSONAL_EMAIL_LINES.schoolEmail);
  }
  if (email === (user.email ?? "").trim().toLowerCase()) {
    return fail(400, "same_as_sign_in", PERSONAL_EMAIL_LINES.sameAsSignIn);
  }

  const perUser = await rateLimit(`personal-email-send:${user.id}`, { limit: 5, windowSec: SEND_WINDOW_SEC, failClosed: true });
  // Counted before anything is sent, and a try that sends nothing counts too,
  // so this says what this try did and the wait that's really left.
  if (!perUser.allowed) return denied(perUser, WAIT_LINES.send(waitLeft(perUser.retryAfterSec)), SEND_DOWN);
  // Per network, on the network's scrambled code for the day, never the
  // address. No code (no secret) refuses, as a limiter that's down does.
  const netCode = clientNetworkCode(req, "personal-email-send-net");
  const perNet = await rateLimit(netCode === null ? null : `personal-email-send-net:${netCode}`, { limit: 40, windowSec: SEND_WINDOW_SEC, failClosed: true });
  if (!perNet.allowed) return denied(perNet, WAIT_LINES.sendNetwork(waitLeft(perNet.retryAfterSec)), SEND_DOWN);

  // Is the address someone else's already? Each matched with `.eq`, never
  // inside an `in.(…)` list. The answer below is the same either way.
  const service = createSupabaseServiceClient();
  const [asSignIn, asPersonal] = await Promise.all([
    service.from("users").select("id").eq("email", email).neq("id", user.id).limit(1),
    service.from("users").select("id").eq("personal_email", email).neq("id", user.id).limit(1),
  ]);
  if (asPersonal.error && isMissingColumnError(asPersonal.error, COLUMNS)) return fail(503, "not_available", NOT_YET);
  if (asSignIn.error || asPersonal.error) {
    console.error(`[${TAG} POST lookup]`, (asSignIn.error ?? asPersonal.error)?.code);
    return fail(500, "request_failed", "Request failed");
  }
  const taken = (asSignIn.data?.length ?? 0) > 0 || (asPersonal.data?.length ?? 0) > 0;
  if (!taken) {
    try {
      await sendPersonalEmailCodeEmail(email, personalEmailCode(user.id, email), user.id);
    } catch (err) {
      console.error(`[${TAG} POST send]`, err instanceof Error ? err.message : "failed");
      return fail(502, "send_failed", "We couldn't send the code. Try again in a minute.");
    }
  }
  return json({ ok: true, sent: true });
}

export async function PUT(req: Request) {
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");
  if (!isSchoolVerifySecretConfigured() || !isSupabaseServiceConfigured()) return fail(503, "not_available", NOT_YET);

  const body = await readBody(req);
  const email = normalizePersonalEmail(body?.email);
  if (!email || isSchoolAddress(email)) return fail(400, "invalid_email", PERSONAL_EMAIL_LINES.otherEmail);
  const code = typeof body?.code === "string" ? body.code.replace(/[\s-]/g, "") : "";
  if (!/^\d{8}$/.test(code)) return fail(400, "code_shape", PERSONAL_EMAIL_LINES.codeShape);

  // The only bound on guesses (10^8 codes): both fail closed.
  // The lockout says the minutes actually left: windows start on the quarter hour, so it's 1 to 15.
  const perUser = await rateLimit(`personal-email-code:${user.id}`, { limit: 5, windowSec: TRY_WINDOW_SEC, failClosed: true });
  if (!perUser.allowed) {
    return denied(perUser, WAIT_LINES.tries(waitLeft(perUser.retryAfterSec)), CHECK_DOWN);
  }
  const netCode = clientNetworkCode(req, "personal-email-code-net");
  const perNet = await rateLimit(netCode === null ? null : `personal-email-code-net:${netCode}`, { limit: 150, windowSec: 3600, failClosed: true });
  if (!perNet.allowed) return denied(perNet, LIMIT_LINES.triesNetwork, CHECK_DOWN);

  if (!verifyPersonalEmailCode(user.id, email, code)) {
    return fail(400, "code_invalid", PERSONAL_EMAIL_LINES.codeInvalid);
  }

  const { error } = await createSupabaseServiceClient()
    .from("users")
    .update({ personal_email: email, personal_email_verified_at: new Date().toISOString() })
    .eq("id", user.id);
  if (error) {
    if (isMissingColumnError(error, COLUMNS)) return fail(503, "not_available", NOT_YET);
    // Another account proved the same address first (users_personal_email_key).
    if (error.code === "23505") return fail(409, "not_added", "That address can't be added. Try another one.");
    console.error(`[${TAG} PUT]`, error.code, error.message);
    return fail(500, "request_failed", "Request failed");
  }
  // A personal email ends the yearly school check-in and any countdown for
  // good (src/lib/auth/school-checkin.ts). Its own write: those columns are a
  // later file (20261008140000), and the address above is already safe. The
  // rule exempts the account either way; this only tidies the dates.
  const cleared = await createSupabaseServiceClient()
    .from("users")
    .update({ school_checkin_sent_at: null, school_grace_ends_at: null })
    .eq("id", user.id);
  if (cleared.error && !isMissingColumnError(cleared.error, ["school_checkin_sent_at", "school_grace_ends_at"])) {
    console.error(`[${TAG} PUT clear check-in]`, cleared.error.code);
  }
  return json({ ok: true, personal_email: email });
}

/**
 * Removing the address counts against the `prefs` budget
 * (src/lib/limits/budgets.ts) before the write. Unlike the code limits above
 * it lets through when the limiter can't count: removing your own address
 * sends nothing and guesses nothing.
 */
export async function DELETE() {
  const user = await signedIn();
  if (!user) return fail(401, "unauthorized", "Unauthorized");
  const rl = await limitFor("prefs", user.id);
  if (!rl.allowed) return tooManyRequests(rl, "Too many changes at once. Try again in a few minutes.");
  if (!isSupabaseServiceConfigured()) return fail(503, "not_available", NOT_YET);
  const { error } = await createSupabaseServiceClient()
    .from("users")
    .update({ personal_email: null, personal_email_verified_at: null })
    .eq("id", user.id);
  if (error) {
    if (isMissingColumnError(error, COLUMNS)) return fail(503, "not_available", NOT_YET);
    console.error(`[${TAG} DELETE]`, error.code, error.message);
    return fail(500, "request_failed", "Request failed");
  }
  return json({ ok: true, personal_email: null });
}

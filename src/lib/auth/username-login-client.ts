import type { AuthError, SupabaseClient } from "@supabase/supabase-js";

export type UsernameLoginResult = { ok: true } | { ok: false; status: number; error: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const TOO_MANY_FROM_NETWORK = "Too many tries from this network. Wait a few minutes, then try again.";
const TOO_MANY_FOR_ACCOUNT = "Too many tries for this account. Wait a few minutes, then try again.";

/** "That didn't match", after an email. */
export const NO_MATCH_EMAIL = "That didn't match. Try your @username, or check your password.";
/** "That didn't match", after a username. */
export const NO_MATCH_USERNAME = "That didn't match. Check your username and password.";

/**
 * The "didn't match" line, chosen only by what was typed: an email (an "@"
 * and a dot, past any "@" in front) or a username. Never by any account.
 */
export function noMatchLine(typed: string): string {
  const text = (typeof typed === "string" ? typed : "").trim().replace(/^@/, "");
  return text.includes("@") && text.includes(".") ? NO_MATCH_EMAIL : NO_MATCH_USERNAME;
}

/** Asks in all, the first included, when a sign-in token no longer trades. */
const MOST_ASKS = 3;

/** 100 to 400 ms, at random, before asking again. */
export function pauseBeforeAskingAgain(random: () => number = Math.random): number {
  return 100 + Math.floor(Math.min(Math.max(random(), 0), 0.999999) * 301);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A sign-in token that no longer trades: another sign-in for the same
 * account made a newer one (each account holds one at a time), or it ran
 * out. Asking again gets a fresh one.
 */
function isStaleToken(error: AuthError): boolean {
  return error.code === "otp_expired" || (!error.code && (error.status === 401 || error.status === 403));
}

/**
 * Signs in with an @username or a confirmed email (POST
 * /api/auth/username-login). The server checks the password and answers
 * with a one-time sign-in token; this browser trades it for its session
 * itself, the way the quick start does after POST /api/auth/start. When the
 * token no longer trades, it waits a short, random time and asks again, up
 * to 2 more times, so sign-ins close together on different devices all get
 * in. `wait` is for tests.
 */
export async function signInWithUsername(
  supabase: SupabaseClient,
  identifier: string,
  password: string,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<UsernameLoginResult> {
  try {
    for (let asked = 1; ; asked += 1) {
      if (asked > 1) await wait(pauseBeforeAskingAgain());
      const res = await fetch("/api/auth/username-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ identifier, password }),
      });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
        token?: string;
      } | null;
      if (!res.ok || !body?.ok || typeof body.token !== "string" || !body.token) {
        if (res.status === 429) {
          const error = body?.code === "too_many_account" ? TOO_MANY_FOR_ACCOUNT : TOO_MANY_FROM_NETWORK;
          return { ok: false, status: 429, error };
        }
        if (res.status === 401) return { ok: false, status: 401, error: noMatchLine(identifier) };
        return { ok: false, status: res.status, error: body?.error || TRY_AGAIN };
      }
      const { error } = await supabase.auth.verifyOtp({ token_hash: body.token, type: "magiclink" });
      if (!error) return { ok: true };
      if (asked < MOST_ASKS && isStaleToken(error)) continue;
      return error.status === 429
        ? { ok: false, status: 429, error: TOO_MANY_FROM_NETWORK }
        : { ok: false, status: 0, error: TRY_AGAIN };
    }
  } catch {
    return { ok: false, status: 0, error: TRY_AGAIN };
  }
}

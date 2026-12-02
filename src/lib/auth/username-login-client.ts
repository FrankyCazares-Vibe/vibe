import type { AuthError, SupabaseClient } from "@supabase/supabase-js";

export type UsernameLoginResult = { ok: true } | { ok: false; status: number; error: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const TOO_MANY_FROM_NETWORK = "Too many tries from this network. Wait a few minutes, then try again.";
const TOO_MANY_FOR_ACCOUNT = "Too many tries for this account. Wait a few minutes, then try again.";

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
 * token no longer trades, it asks the server once more and trades the fresh
 * one, so two sign-ins close together both get in.
 */
export async function signInWithUsername(
  supabase: SupabaseClient,
  identifier: string,
  password: string,
): Promise<UsernameLoginResult> {
  try {
    for (let asked = 1; ; asked += 1) {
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
        return { ok: false, status: res.status, error: body?.error || TRY_AGAIN };
      }
      const { error } = await supabase.auth.verifyOtp({ token_hash: body.token, type: "magiclink" });
      if (!error) return { ok: true };
      if (asked === 1 && isStaleToken(error)) continue;
      return error.status === 429
        ? { ok: false, status: 429, error: TOO_MANY_FROM_NETWORK }
        : { ok: false, status: 0, error: TRY_AGAIN };
    }
  } catch {
    return { ok: false, status: 0, error: TRY_AGAIN };
  }
}

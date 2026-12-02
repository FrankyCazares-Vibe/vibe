import type { SupabaseClient } from "@supabase/supabase-js";

export type UsernameLoginResult = { ok: true } | { ok: false; status: number; error: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";
const TOO_MANY = "Too many tries. Wait a few minutes, then try again.";

/**
 * Signs in with an @username or a confirmed email (POST
 * /api/auth/username-login). The server checks the password and answers
 * with a one-time sign-in token; this browser trades it for its session
 * itself, the way the quick start does after POST /api/auth/start.
 */
export async function signInWithUsername(
  supabase: SupabaseClient,
  identifier: string,
  password: string,
): Promise<UsernameLoginResult> {
  try {
    const res = await fetch("/api/auth/username-login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ identifier, password }),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      token?: string;
    } | null;
    if (!res.ok || !body?.ok || typeof body.token !== "string" || !body.token) {
      const error = res.status === 429 ? TOO_MANY : body?.error;
      return { ok: false, status: res.status, error: error || TRY_AGAIN };
    }
    const { error } = await supabase.auth.verifyOtp({ token_hash: body.token, type: "magiclink" });
    if (!error) return { ok: true };
    return error.status === 429
      ? { ok: false, status: 429, error: TOO_MANY }
      : { ok: false, status: 0, error: TRY_AGAIN };
  } catch {
    return { ok: false, status: 0, error: TRY_AGAIN };
  }
}

import type { SupabaseClient } from "@supabase/supabase-js";

export type UsernameLoginResult = { ok: true } | { ok: false; status: number; error: string };

const TRY_AGAIN = "Something went wrong. Try again in a minute.";

/**
 * Signs in with an @username or a confirmed email (POST
 * /api/auth/username-login). This browser saves the session itself.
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
      access_token?: string;
      refresh_token?: string;
    } | null;
    if (!res.ok || !body?.ok || !body.access_token || !body.refresh_token) {
      const error = res.status === 429 ? "Too many tries. Wait a few minutes, then try again." : body?.error;
      return { ok: false, status: res.status, error: error || TRY_AGAIN };
    }
    const { error } = await supabase.auth.setSession({
      access_token: body.access_token,
      refresh_token: body.refresh_token,
    });
    return error ? { ok: false, status: 0, error: TRY_AGAIN } : { ok: true };
  } catch {
    return { ok: false, status: 0, error: TRY_AGAIN };
  }
}

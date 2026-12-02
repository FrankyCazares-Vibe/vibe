import type { SupabaseClient } from "@supabase/supabase-js";

import { accountLabel, atSigninIdDomain } from "./signin-id";

/**
 * How a page names the account this browser is signed in to: its sign-in
 * email when that is a real one (older accounts), "@username" for an account
 * with a sign-in ID (signin-id.ts), or null. Never a sign-in ID: every page
 * that names the signed-in account reads it through here.
 *
 * The username comes from the account's own `users` row, which the signed-in
 * browser may read. Never throws; null when it can't be read.
 */
export async function readAccountLabel(
  supabase: SupabaseClient,
  user: { id: string; email?: string | null } | null | undefined,
): Promise<string | null> {
  if (!user) return null;
  const email = typeof user.email === "string" ? user.email : null;
  if (email && email.trim() && !atSigninIdDomain(email)) return accountLabel(email, null);
  try {
    const { data } = await supabase.from("users").select("handle").eq("id", user.id).maybeSingle();
    return accountLabel(null, (data as { handle?: unknown } | null)?.handle as string | null | undefined);
  } catch {
    return null;
  }
}

/** True when the account signs in with a sign-in ID, so it logs in with its @username. */
export function logsInWithUsername(user: { email?: string | null } | null | undefined): boolean {
  return atSigninIdDomain(user?.email ?? null);
}

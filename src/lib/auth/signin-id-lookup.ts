import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizePersonalEmail } from "@/lib/auth/personal-email";
import { normalizeSchoolEmail } from "@/lib/auth/school-email-domains";
import { hintLookupKey } from "@/lib/auth/signin-hint";
import { isSigninId } from "@/lib/auth/signin-id";

export type SigninIdAccount = {
  id: string;
  /** Its sign-in ID: never emailed, and the address a reset link is made for. */
  email: string;
  /** The confirmed address that found it, exactly as typed: the inbox a reset goes to. */
  address: string;
};

/**
 * The one account with a sign-in ID (signin-id.ts) that has CONFIRMED this
 * school or personal email. Null when there isn't exactly one, and null when
 * another account can sign in with this email (Auth has it confirmed, and
 * that account is not deleted): its reset then goes the usual way, to that
 * account (public.other_account_signs_in_with). An address another account
 * only typed, at a sign-up nobody confirmed, takes nothing away. The address
 * typed at sign-up is never looked at.
 *
 * Only an address typed the way Vibe stores it finds anything (lowercase, no
 * dot on the end: `hintLookupKey`), so a limit counted on what was typed
 * counts the inbox an email would go to. Throws when a read fails.
 */
export async function findByConfirmedEmail(
  admin: SupabaseClient,
  typed: string,
): Promise<SigninIdAccount | null> {
  const address = typeof typed === "string" ? typed.trim().toLowerCase() : "";
  const school = hintLookupKey(address, normalizeSchoolEmail(address));
  const personal = hintLookupKey(address, normalizePersonalEmail(address));
  const none = { data: [] as Array<{ id: string; email: string | null }>, error: null };
  const [bySchool, byPersonal] = await Promise.all([
    school
      ? admin.from("users").select("id, email").eq("school_email", school).eq("school_verified", true).limit(2)
      : none,
    personal
      ? admin
          .from("users")
          .select("id, email")
          .eq("personal_email", personal)
          .not("personal_email_verified_at", "is", null)
          .limit(2)
      : none,
  ]);
  if (bySchool.error || byPersonal.error) throw new Error("lookup failed");
  const holders = new Set<string>();
  const found = new Map<string, string>();
  for (const row of [...(bySchool.data ?? []), ...(byPersonal.data ?? [])]) {
    holders.add(row.id);
    if (row.email && isSigninId(row.email)) found.set(row.id, row.email);
  }
  // More than one account holding it, with a sign-in ID or not: no guessing.
  if (holders.size !== 1 || found.size !== 1) return null;
  const [id, email] = [...found][0];
  const elsewhere = await admin.rpc("other_account_signs_in_with", { p_address: address, p_account: id });
  if (elsewhere.error || typeof elsewhere.data !== "boolean") throw new Error("lookup failed");
  if (elsewhere.data) return null;
  return { id, email, address };
}

/** An account's @username (without the @), or null when it can't be read. Never throws. */
export async function usernameOf(admin: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data, error } = await admin.from("users").select("handle").eq("id", userId).maybeSingle();
    if (error || typeof data?.handle !== "string") return null;
    return /^[a-z0-9_]{1,30}$/.test(data.handle) ? data.handle : null;
  } catch {
    return null;
  }
}

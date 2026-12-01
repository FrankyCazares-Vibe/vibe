import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { normalizePersonalEmail } from "@/lib/auth/personal-email";
import { normalizeSchoolEmail } from "@/lib/auth/school-email-domains";
import { isSigninId } from "@/lib/auth/signin-id";

export type SigninIdAccount = { id: string; email: string };

/**
 * The one account with a sign-in ID (signin-id.ts) that has CONFIRMED this
 * school or personal email. Null when there isn't exactly one. The address
 * typed at sign-up is never looked at. Throws when a read fails.
 */
export async function findByConfirmedEmail(
  admin: SupabaseClient,
  typed: string,
): Promise<SigninIdAccount | null> {
  const school = normalizeSchoolEmail(typed);
  const personal = normalizePersonalEmail(typed);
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
  const found = new Map<string, string>();
  for (const row of [...(bySchool.data ?? []), ...(byPersonal.data ?? [])]) {
    if (row.email && isSigninId(row.email)) found.set(row.id, row.email);
  }
  if (found.size !== 1) return null;
  const [id, email] = [...found][0];
  return { id, email };
}

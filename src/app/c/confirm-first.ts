import "server-only";

import { isSchoolEmailConfirmed } from "@/lib/orgs/officer-school-email";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * A setup link's page, for a signed-in account: running a club needs a
 * confirmed school email (D8; Franky, Dec 6, 2026, built Dec 10). For an
 * account without one this answers where the confirm page should come back
 * to, so the page asks up front instead of letting "Make me the owner" be
 * told no. The redeem route still refuses either way; a members' link never
 * asks (join first).
 *
 * Kept off the pages so /c/welcome decides its question only through
 * loadClubLinkQuestion (question-shown.test.ts).
 */
export async function setupConfirmFirst(userId: string, next: string): Promise<{ next: string } | undefined> {
  const { data, error } = await createSupabaseServiceClient().from("users").select("school_verified").eq("id", userId).maybeSingle();
  // A failed read asks nothing up front (a confirmed account is never sent to
  // confirm by a hiccup); the redeem route still refuses an unconfirmed one.
  if (error) return undefined;
  return isSchoolEmailConfirmed(data) ? undefined : { next };
}

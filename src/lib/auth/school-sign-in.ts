import "server-only";

import { isNewSchoolEmail } from "@/lib/auth/new-school-email";
import { applySchoolEmailVerification } from "@/lib/auth/school-email-apply";
import { normalizeSchoolEmail } from "@/lib/auth/school-email-token";
import { isSupabaseServiceConfigured } from "@/lib/supabase/service";

/**
 * School email first (S75, Franky): a person signs up WITH their school
 * email, so confirming that sign-up IS the school check. No second email, no
 * second code.
 *
 * Called by every gate that would otherwise send an unverified account to
 * the "verify your school email" screen (`enforceCampusAccess`,
 * `enforceSchoolEmailPage`, GET /api/me/onboarding-state). When the
 * account's own sign-in email is a school address AND the sign-in system has
 * confirmed it (the typed code or the tapped link, `email_confirmed_at`), it
 * writes the school email the same way the school-email routes do
 * (`applySchoolEmailVerification`: one account per address, the ban check,
 * the school system) and answers true.
 *
 * False for everything else, and the caller carries on as before: a personal
 * sign-in email (older accounts, the review and team accounts), a school one
 * the rule for new proof doesn't take (new-school-email.ts), an unconfirmed
 * one, an address another account already verified, a banned address, a
 * server that cannot check. Never throws. Every caller asks only about an
 * account that isn't verified yet, so a verified one is never re-judged here.
 *
 * The proof is the same one the school screen asks for: control of that
 * inbox. `email_confirmed_at` is read from the session's user as the
 * sign-in system reports it, never from the request.
 */
export async function verifySchoolFromSignInEmail(user: SignInUser): Promise<boolean> {
  return (await schoolSignInState(user)) === "verified";
}

type SignInUser = { id: string; email?: string | null; email_confirmed_at?: string | null };

/**
 * Why the sign-in email did or did not verify the school:
 *   verified     written now (or already)
 *   taken        the address is another account's verified school email
 *                (the one-address-per-account rule): the person has proven
 *                the inbox, so the screen may say so and send them to sign in
 *                to that account (feature report 3, #1)
 *   unconfirmed  the sign-in system has not confirmed the address yet
 *   not_school   not an address new proof can use (a personal sign-in email,
 *                usually): the school-email screen as before
 *   failed       the server could not tell (logged); the screen as before
 */
export type SchoolSignInState = "verified" | "taken" | "unconfirmed" | "not_school" | "failed";

export async function schoolSignInState(user: SignInUser): Promise<SchoolSignInState> {
  try {
    if (!user.email || !isNewSchoolEmail(user.email)) return "not_school";
    if (!user.email_confirmed_at) return "unconfirmed";
    const email = normalizeSchoolEmail(user.email);
    if (!email) return "not_school";
    if (!isSupabaseServiceConfigured()) return "failed";
    const result = await applySchoolEmailVerification(user.id, email);
    if (result.status === 200 && result.body.ok) return "verified";
    if (result.status === 409 && result.body.code === "school_email_taken") return "taken";
    // The status and code only: never the address.
    console.error("[school-sign-in] not applied", result.status, result.body.code ?? "");
    return "failed";
  } catch (err) {
    console.error("[school-sign-in]", err instanceof Error ? err.message : "failed");
    return "failed";
  }
}

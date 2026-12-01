import { hasVibeAccess } from "@/lib/auth/open-access";
import { redirect } from "next/navigation";

import { DEFAULT_POST_LOGIN_PATH } from "@/lib/auth/email-confirm-redirect";
import { isOttoOnboardingComplete } from "@/lib/auth/post-login";
import { verifySchoolFromSignInEmail } from "@/lib/auth/school-sign-in";
import { hasRecordedConsent, CONSENT_COLUMNS } from "@/lib/legal/terms";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * Campus shell routes: require login, accepted Terms, verified school email,
 * and Otto saved to DB.
 * Prevents hitting shell routes when the static Otto page fell back without a session.
 *
 * `currentPath` is where the student was going, query and all (a
 * notification's /profile?post=<id>), and EVERY redirect here carries it as
 * `next` so passing a gate brings them back to that exact view. It used to
 * be a bare path, and only the Terms step carried it.
 *
 * Answers who passed, for a page that needs the id right after the gate
 * (/messages asks the `chat_desktop` switch with it). Other callers ignore it.
 */
export async function enforceCampusAccess(currentPath: string): Promise<{ userId: string }> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/auth/login?next=${encodeURIComponent(currentPath)}`);
  }

  // otto_answers + the consent columns are private (not readable through
  // RLS), so the self-read goes through the service role scoped to the
  // caller's id.
  const { data: row } = await createSupabaseServiceClient()
    .from("users")
    .select(`otto_answers, school_verified, open_access, ${CONSENT_COLUMNS}`)
    .eq("id", user.id)
    .maybeSingle();

  // Consent first (S53 A4): accounts that predate consent capture — or whose
  // record is partial / stale — see the /auth/terms interstitial once, then
  // continue to `currentPath`.
  if (!hasRecordedConsent(row)) {
    redirect(`/auth/terms?next=${encodeURIComponent(currentPath)}`);
  }
  // School email first: a confirmed school sign-in email is the school check.
  if (!hasVibeAccess(row) && !(await verifySchoolFromSignInEmail(user))) {
    redirect(`/auth/school-email?next=${encodeURIComponent(currentPath)}`);
  }
  if (!isOttoOnboardingComplete(row?.otto_answers)) {
    redirect(`/onboarding?next=${encodeURIComponent(currentPath)}`);
  }
  return { userId: user.id };
}

/**
 * School email step, for an account that isn't verified yet (one that signs in with a personal
 * email, usually); skip if already verified (then continue flow).
 * Consent comes first (S53 A4): the request API 403s `terms_required`, so a
 * legacy unverified user must see the /auth/terms interstitial before this
 * page or they would be stuck with an inline error and no way forward.
 */
export async function enforceSchoolEmailPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/auth/login?next=${encodeURIComponent("/auth/school-email")}`);
  }

  // otto_answers + the consent columns are private (not readable through
  // RLS), so the self-read goes through the service role scoped to the
  // caller's id.
  const { data: row } = await createSupabaseServiceClient()
    .from("users")
    .select(`otto_answers, school_verified, open_access, ${CONSENT_COLUMNS}`)
    .eq("id", user.id)
    .maybeSingle();

  if (!hasRecordedConsent(row)) {
    redirect(`/auth/terms?next=${encodeURIComponent("/auth/school-email")}`);
  }
  // School email first: a confirmed school sign-in email is the school check,
  // so this screen is only ever shown to an account with a personal one.
  if (row?.school_verified || (await verifySchoolFromSignInEmail(user))) {
    if (isOttoOnboardingComplete(row?.otto_answers)) {
      redirect(DEFAULT_POST_LOGIN_PATH);
    }
    redirect("/onboarding");
  }
}

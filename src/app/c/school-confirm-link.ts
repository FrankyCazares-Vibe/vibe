/**
 * D8 on a club link (Dec 10, 2026): "Make me the owner" answers 409
 * `school_email_unconfirmed` for an account whose school email isn't
 * confirmed yet (join first lets it in, not run a club). The link page then
 * shows the route's line and a "Confirm your school email" link to the
 * emailed-code page, carrying this page as `next`, so confirming lands back
 * here (school-email page → /onboarding → `next` for a finished account).
 *
 * PURE ON PURPOSE: `school-confirm-link.test.ts` loads it under plain
 * `node --test`.
 */
import { isSafeRelativePath } from "@/lib/auth/login-next";
import { SCHOOL_CONFIRM_CODE, SCHOOL_CONFIRM_HREF } from "@/lib/orgs/join-copy";

/** The redeem route refused because the caller's own school email isn't confirmed. */
export function needsSchoolConfirm(status: number, code: string | null | undefined): boolean {
  return status === 409 && code === SCHOOL_CONFIRM_CODE;
}

/** The confirm page, coming back to `here` (path + query) when it's a safe path on this site. */
export function schoolConfirmHref(here: string | null | undefined): string {
  if (!isSafeRelativePath(here)) return SCHOOL_CONFIRM_HREF;
  return `${SCHOOL_CONFIRM_HREF}?next=${encodeURIComponent(here)}`;
}

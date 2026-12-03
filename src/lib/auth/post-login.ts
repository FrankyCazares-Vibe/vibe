import type { SupabaseClient } from "@supabase/supabase-js";

import { DEFAULT_POST_LOGIN_PATH } from "@/lib/auth/email-confirm-redirect";
import { isSafeRelativePath } from "@/lib/auth/login-next";

/** True when `public.users.otto_answers` has been saved after Otto onboarding. */
export function isOttoOnboardingComplete(otto: unknown): boolean {
  if (!otto || typeof otto !== "object" || Array.isArray(otto)) return false;
  return Object.keys(otto as Record<string, unknown>).length > 0;
}

/**
 * The page that asks a club link's sign-up "Set up <club>?" or "Join
 * <club>?" (CLUB_LINK_WELCOME_PATH in src/lib/club-links/redeem.ts, which is
 * server-only).
 */
export const CLUB_LINK_QUESTION_PATH = "/c/welcome";

/**
 * The club-link part of the page after sign-in: the question page while this
 * account's sign-up still has its club link's question open (GET
 * /api/club-links/waiting), else null. Only that one path is taken from the
 * answer. Any failure: null, and the usual page. Asks only: the question
 * page makes or joins nothing until the person taps.
 */
async function clubLinkQuestionAfterSignIn(): Promise<string | null> {
  try {
    const res = await fetch("/api/club-links/waiting", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: unknown; next?: unknown };
    return body.ok === true && body.next === CLUB_LINK_QUESTION_PATH ? CLUB_LINK_QUESTION_PATH : null;
  } catch {
    return null;
  }
}

/**
 * Where to send someone after a successful password login (or when no explicit `next`).
 * Order: verify school email → finish Otto → a club link's question they
 * walked away from (each sign-in, until it's answered, for up to 30 days)
 * → profile home.
 *
 * Runs in the browser with the anon/RLS client, which can no longer read
 * `otto_answers` (private column). The onboarding state comes from
 * /api/me/onboarding-state, which reads it server-side with the service
 * role scoped to the session user. On any failure we fall through to
 * `/onboarding`, whose server page redirects already-onboarded users onward.
 */
export async function getPostLoginDestination(
  supabase: SupabaseClient,
  explicitNext: string | null,
): Promise<string> {
  if (isSafeRelativePath(explicitNext)) {
    return explicitNext;
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "/auth/login";

  try {
    const res = await fetch("/api/me/onboarding-state", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.ok) {
      const body = (await res.json()) as {
        ok?: boolean;
        school_verified?: boolean;
        open_access?: boolean;
        otto_complete?: boolean;
      };
      if (body.ok) {
        if (!body.school_verified && !body.open_access) return "/auth/school-email";
        if (!body.otto_complete) return "/onboarding";
        return (await clubLinkQuestionAfterSignIn()) ?? DEFAULT_POST_LOGIN_PATH;
      }
    }
  } catch {
    // fall through
  }
  return "/onboarding";
}

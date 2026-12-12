import { hasVibeAccess } from "@/lib/auth/open-access";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { NextRequest } from "next/server";

import { DEFAULT_POST_LOGIN_PATH } from "@/lib/auth/email-confirm-redirect";
import { sanitizeReturnTo, withReturnTo } from "@/lib/auth/login-next";
import { isOttoOnboardingComplete } from "@/lib/auth/post-login";
import { isMissingColumnError } from "@/lib/db/missing-column";
import { isSchoolSystem, type SchoolSystem } from "@/lib/iu/campuses";
import { hasRecordedConsent, CONSENT_COLUMNS, type ConsentRow } from "@/lib/legal/terms";
import { injectOnbBoot, preselectCampusId, type OnboardingBoot } from "@/lib/onboarding/boot";
import { interestsRequired } from "@/lib/onboarding/finish";
import { clubKindsOf } from "@/lib/profile/club-kinds";
import {
  ONBOARDING_PREFILL_CAMPUS_COLUMNS,
  ONBOARDING_PREFILL_COLUMNS,
  buildOnboardingPrefill,
  type OnboardingPrefillRow,
} from "@/lib/profile/onboarding-prefill";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

/** Gates + prefill. `school_email` is read here and NEVER sent to the client. */
const BASE_COLUMNS = `school_verified, open_access, otto_answers, ${CONSENT_COLUMNS}, ${ONBOARDING_PREFILL_COLUMNS}, school_email`;
/** The campus columns come from migration M1 (plan §5.1). */
const CAMPUS_COLUMNS = `${BASE_COLUMNS},school_system,${ONBOARDING_PREFILL_CAMPUS_COLUMNS}`;

type ClassicUserRow = OnboardingPrefillRow &
  ConsentRow & {
    school_verified?: unknown;
    open_access?: unknown;
    otto_answers?: unknown;
    school_system?: unknown;
    school_email?: unknown;
  };

/** What only the desktop page reads from its boot tag (Dec 9, 2026). */
type DesktopBootExtras = {
  /** `school_verified`: the emailed code has been used. Decides the school email step. */
  schoolEmailConfirmed: boolean;
  /** The person's own saved club kinds (`users.interest_kinds`), known ids only. */
  interestKinds: string[];
  /**
   * Must this account answer step 4 before Finish or Skip (finish.ts's
   * interestsRequired, from `created_at`)? Left out when the read failed: the
   * page then keeps the rule and asks /api/me/profile-bootstrap itself.
   */
  interestsRequired?: boolean;
};

/**
 * Otto onboarding lives in `public/html/onboarding.html` as a static page, but
 * we serve it through the clean `/onboarding` URL (no `.html` in the address
 * bar). Auth checks happen here instead of in a layout file because Route
 * Handlers don't compose with `app/<segment>/layout.tsx`.
 *
 * `?replay=1` bypasses the "already complete" redirect so users can revisit
 * the flow after they've finished it; the static page reads the same param
 * and skips the API save so a replay doesn't overwrite their saved answers.
 *
 * BOOT DATA (plan §3.3, wave 2 B7): the same facts `/onboarding` hands the
 * phone tree are injected here as `<script id="onbBoot" type="application/
 * json">`, so the desktop page starts from the student's saved answers instead
 * of an empty form. It is served no-store and is per-user. The page is static
 * on disk, so this is the only way in; the JSON is escaped (`<` → `<`) so
 * a value can never close the script tag. Wave 3 (B13) reads the tag; the
 * bundle deployed today ignores it.
 *
 * Before migration M1 is applied the campus columns don't exist and the read
 * falls back to the base list — same handling as `/onboarding`.
 */
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const replay = url.searchParams.get("replay") === "1";
  // The new person's return address (OnboardingSwitch puts it on the frame's
  // address). Checked again here; a replay saves nothing, so it goes nowhere new.
  const returnTo = replay ? null : sanitizeReturnTo(url.searchParams.get("next"));

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const back = withReturnTo(`/onboarding${replay ? "?replay=1" : ""}`, returnTo);
    return Response.redirect(
      new URL(`/auth/login?next=${encodeURIComponent(back)}`, request.url),
      302,
    );
  }

  // otto_answers, the consent columns and school_email are private (no RLS
  // read); self-read via service role.
  const service = createSupabaseServiceClient();
  let { data, error } = await service
    .from("users")
    .select(CAMPUS_COLUMNS)
    .eq("id", user.id)
    .maybeSingle();
  if (error && isMissingColumnError(error)) {
    ({ data, error } = await service
      .from("users")
      .select(BASE_COLUMNS)
      .eq("id", user.id)
      .maybeSingle());
  }
  const row = (data ?? null) as ClassicUserRow | null;

  // Consent first (S53 A4) — mirrors src/app/onboarding/page.tsx so a direct
  // hit on /onboarding/classic (bookmark, back button) can't skip the
  // interstitial and then dead-end on onboarding-complete's 403.
  if (!hasRecordedConsent(row)) {
    const back = withReturnTo(`/onboarding${replay ? "?replay=1" : ""}`, returnTo);
    return Response.redirect(
      new URL(`/auth/terms?next=${encodeURIComponent(back)}`, request.url),
      302,
    );
  }
  if (!hasVibeAccess(row)) {
    return Response.redirect(
      new URL(withReturnTo("/auth/school-email", returnTo), request.url),
      302,
    );
  }
  if (!replay && isOttoOnboardingComplete(row?.otto_answers)) {
    return Response.redirect(
      new URL(DEFAULT_POST_LOGIN_PATH, request.url),
      302,
    );
  }

  const system: SchoolSystem | null = isSchoolSystem(row?.school_system)
    ? row.school_system
    : null;
  // "What are you into?" (Dec 9): the kinds this person picked before, so a
  // reload or a replay shows their own picks. `interest_kinds` is owner-only
  // (service role); this page is theirs, per-user and no-store, like the
  // `looking_for` already in the prefill. Read on its own so a database
  // without the column (migration 20261210100000 not applied) only loses this.
  // The same read says whether step 4 is required (R5): an account made
  // before the screen shipped may Skip without it, so the header Skip shows
  // at once instead of after a second request.
  let interestKinds: string[] = [];
  let intoRequired: boolean | undefined;
  const kinds = await service.from("users").select("interest_kinds,created_at").eq("id", user.id).maybeSingle();
  if (!kinds.error && kinds.data) {
    interestKinds = clubKindsOf((kinds.data as { interest_kinds?: unknown }).interest_kinds);
    intoRequired = interestsRequired((kinds.data as { created_at?: unknown }).created_at);
  }

  const boot: OnboardingBoot & DesktopBootExtras = {
    replay,
    userId: user.id,
    system,
    prefill: buildOnboardingPrefill(row),
    singleCampusId: preselectCampusId(row?.school_email, system),
    returnTo,
    // The last step asks for the school email only while this is false. Only
    // the flag goes out, never the address.
    schoolEmailConfirmed: row?.school_verified === true,
    interestKinds,
    ...(intoRequired === undefined ? {} : { interestsRequired: intoRequired }),
  };

  const htmlPath = join(
    process.cwd(),
    "public",
    "html",
    "onboarding.html",
  );
  const html = await readFile(htmlPath, "utf-8");
  return new Response(injectOnbBoot(html, boot), {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

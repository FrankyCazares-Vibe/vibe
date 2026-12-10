import { NextResponse } from "next/server";

import { getCountsFor } from "@/lib/connections/queries";
import { M1_USER_COLUMNS, isMissingColumnError } from "@/lib/db/missing-column";
import { termsRequiredResponse } from "@/lib/legal/require-terms";
import { hasRecordedConsent } from "@/lib/legal/terms";
import { interestsRequired } from "@/lib/onboarding/finish";
import { showSchoolCheckRow } from "@/lib/profile/badge-marks";
import { clubKindsOf, type ClubKind } from "@/lib/profile/club-kinds";
import { buildVibeUserV1FromProfile } from "@/lib/profile/build-vibe-user-v1";
import { normalizeProfileView } from "@/lib/profile/normalize-profile-view";
import {
  PROFILE_CAMPUS_COLUMNS,
  legacyCampusLabelForProfile,
  ownCampusFields,
} from "@/lib/profile/profile-campus-write";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

// pinned_post_id is fetched in a separate try/catch below so a
// migration-lag situation (column doesn't exist yet) can't 404 the
// whole bootstrap and lock the user out of their profile.
//
// `school_email` is deliberately NOT selected: this route never returns it
// (plan wave 2 B6), and the campus fields below replace what it was once
// needed for. Nor is `email`: for an account made with a username it is a
// sign-in ID, which no screen shows.
const BASE_PROFILE_SELECT =
  "id,name,handle,handle_changed_at,school,school_verified,year,major,department,bio,tagline,website,headline,location_text,banner_gradient,avatar_url,banner_url,resume_url,resume_docs,interests,skills,looking_for,work_experience,work_order_manual,current_on,resume_redactions,terms_accepted_at,terms_version,age_attested_at";

/**
 * The OPTIONAL first-tier columns: the campus columns arrive with migration
 * M1 (plan §5.1), `profile_layout` with 20260926100000 (S67 wave 2). They
 * join HERE, never BASE_PROFILE_SELECT, so the retry below still succeeds
 * while either migration lags the deploy.
 */
const PROFILE_SELECT = `${BASE_PROFILE_SELECT},${PROFILE_CAMPUS_COLUMNS},profile_layout`;

type ProfileRowRead = {
  data: Record<string, unknown> | null;
  error: { code?: string | null; message?: string | null } | null;
};

/**
 * Returns `vibe_user_v1`-shaped JSON for `public/html/profile.html`.
 * Includes real follower / following / connection counts so the profile stats
 * row (P1-014) renders truth instead of demo numbers.
 *
 * Consent gate (S53 A4): the static `?app=1` shells bootstrap through this
 * route with no server page in front of them, so a user without a complete,
 * current consent record gets 403 `terms_required` (public/html/_persistence.js
 * forwards them to /auth/terms). `termsAccepted` / `termsVersion` are still
 * exposed top-level (not on `vibeUser`) for clients that want the flag.
 */
export async function GET() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // PROFILE_SELECT includes `campus_set_at` and the consent columns, which
  // are private (no RLS read). Self-read via the service role scoped to the
  // signed-in user's id. Before migration M1 the campus columns don't exist,
  // and before 20260926100000 `profile_layout` doesn't; a 404 here would lock
  // the user out of their own profile — so a missing-column error naming one
  // of those (and only that) retries without them.
  const service = createSupabaseServiceClient();
  let { data: row, error } = (await service
    .from("users")
    .select(PROFILE_SELECT)
    .eq("id", user.id)
    .single()) as ProfileRowRead;
  if (error && isMissingColumnError(error, [...M1_USER_COLUMNS, "profile_layout"])) {
    ({ data: row, error } = (await service
      .from("users")
      .select(BASE_PROFILE_SELECT)
      .eq("id", user.id)
      .single()) as ProfileRowRead);
  }

  if (error || !row) {
    console.error("[profile-bootstrap GET]", error);
    return NextResponse.json(
      { ok: false, error: error?.message ?? "Profile not found" },
      { status: 404 },
    );
  }

  // Consent record (S53 A4) — service-role-only columns; surfaced as flags,
  // never editable from the client. No record → 403 so the static shells
  // redirect to the interstitial instead of running signed-in.
  const consentRow = row as {
    terms_accepted_at?: string | null;
    terms_version?: string | null;
    age_attested_at?: string | null;
  };
  const termsAccepted = hasRecordedConsent(consentRow);
  if (!termsAccepted) return termsRequiredResponse();
  const termsVersion = consentRow.terms_version ?? null;

  // Optional column — split out so missing-column errors (during
  // migration deploy lag) don't take the whole bootstrap down.
  let pinnedPostId: string | null = null;
  try {
    const { data: pinRow } = await supabase
      .from("users")
      .select("pinned_post_id")
      .eq("id", user.id)
      .maybeSingle();
    if (pinRow && typeof pinRow.pinned_post_id === "string") {
      pinnedPostId = pinRow.pinned_post_id;
    }
  } catch {
    /* column may not exist yet; ignore */
  }

  const counts = await getCountsFor(supabase, user.id);

  // Platform-admin flag — surfaced so the LeftNav can render the Admin link
  // without a second roundtrip. Defensive: if the column is missing (a
  // pre-governance environment), treat as false so the field still resolves.
  //
  // Read with the SERVICE role, scoped to the signed-in user's own id: since
  // 20260927141000 `authenticated` cannot select `is_platform_admin` at all
  // (security report #38, "any signed-in user can list the admin accounts"),
  // so the cookie client would silently read nothing and hide the Admin link.
  // This route returns the caller's own flag and nobody else's.
  let isPlatformAdmin = false;
  try {
    const { data: adminRow } = await service
      .from("users")
      .select("is_platform_admin")
      .eq("id", user.id)
      .maybeSingle();
    isPlatformAdmin = !!adminRow?.is_platform_admin;
  } catch {
    /* column may not exist yet; treat as not-admin */
  }

  // The one quiet "Add a school email check" row on your own profile
  // (src/lib/profile/badge-marks.ts): only without the check, and only until
  // "Not now" saved `school_check_row: "hidden"` in otto_settings, a private
  // column read here with the service role for this user alone. Owner only:
  // the public bootstrap never carries it. A failed read shows the row.
  let ottoSettings: unknown = null;
  try {
    const { data: settingsRow } = await service
      .from("users")
      .select("otto_settings")
      .eq("id", user.id)
      .maybeSingle();
    ottoSettings = settingsRow?.otto_settings ?? null;
  } catch {
    /* treat as nothing saved */
  }

  // "What are you into?" club kinds (20261210100000): OWNER ONLY, read with
  // the service role for this user alone and returned to them alone (the
  // public bootstrap never carries them). `interestKinds` is null when the
  // read failed or the column isn't there yet, so a client can tell "not
  // answered" ([]) from "unknown" and keep the Finish your profile card away
  // on a bad read. `interestsRequired` is true for accounts made from the
  // day the screen shipped (they answered in onboarding); the card is for
  // the others.
  let interestKinds: ClubKind[] | null = null;
  let interestsRequiredForMe = false;
  try {
    const { data: kindsRow, error: kindsErr } = await service
      .from("users")
      .select("interest_kinds,created_at")
      .eq("id", user.id)
      .maybeSingle();
    if (!kindsErr && kindsRow) {
      interestKinds = clubKindsOf((kindsRow as { interest_kinds?: unknown }).interest_kinds);
      interestsRequiredForMe = interestsRequired((kindsRow as { created_at?: unknown }).created_at);
    }
  } catch {
    /* column may not exist yet; leave null */
  }

  const profile = normalizeProfileView(row as Record<string, unknown>);
  const vibeUser = buildVibeUserV1FromProfile(profile, { appShell: true });
  const schoolCheckRow = showSchoolCheckRow({ schoolVerified: profile.school_verified, ottoSettings });
  vibeUser.counts = {
    followers: String(counts.followers),
    following: String(counts.following),
    connections: String(counts.connections),
    mutual: "0",
  };
  // Pass through cooldown metadata so the inline editor can show
  // "you can change again in N days" without a second roundtrip.
  vibeUser.handleChangedAt = (row as { handle_changed_at?: string | null }).handle_changed_at ?? null;
  // Major + year exposed so the inline editor can prefill them — the
  // VibeUser shape normally only encodes these into `headline`, which
  // isn't reversible for editing.
  vibeUser.major = (row as { major?: string | null }).major ?? null;
  vibeUser.year = (row as { year?: number | null }).year ?? null;
  // Pinned post id (from the optional split query above).
  vibeUser.pinnedPostId = pinnedPostId;

  // Campus, surfaced TOP-LEVEL (not on `vibeUser`, whose shape profile.html
  // already depends on) so the pickers can prefill.
  //
  // `campus` is the LEGACY label the deployed bundles read and send straight
  // back ("IU Indianapolis"); they keep working because that label maps to
  // the same campus, which makes their next save a no-op. Wave-3 clients use
  // the five fields next to it: `schoolSystem`, `campusId`, `campusBadge`,
  // `campusChangeAvailableAt` (null when a change is allowed now) and
  // `campusConfirmed` (false for the backfilled rows that never chose, which
  // is what drives the "Confirm your campus" card). `school_email` is never
  // part of this response.
  const campus = legacyCampusLabelForProfile(profile);
  const campusFields = ownCampusFields({
    school: profile.school,
    school_verified: profile.school_verified,
    school_system: profile.school_system,
    campus_id: profile.campus_id,
    campus_set_at:
      typeof row.campus_set_at === "string" ? row.campus_set_at : null,
  });

  return NextResponse.json({
    ok: true,
    vibeUser,
    campus,
    ...campusFields,
    isPlatformAdmin,
    termsAccepted,
    termsVersion,
    showSchoolCheckRow: schoolCheckRow,
    interestKinds,
    interestsRequired: interestsRequiredForMe,
  });
}

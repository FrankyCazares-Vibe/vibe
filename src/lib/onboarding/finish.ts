/**
 * Finish / Skip rules for `POST /api/me/onboarding-complete` with `{v:2}`
 * (plan 2026-09-15 §3.1 "Finish", §3.4 "Finish / Skip", question 3 option B).
 *
 * Pure: the route does the service-role read and the write; everything that
 * decides whether onboarding may be marked done lives here so it can be tested
 * without a database.
 *
 * WHAT v:2 ENFORCES, against the row and not the body — every identity fact is
 * already saved by `POST /api/me/onboarding-step`, so a client can't talk its
 * way past a step it skipped:
 *   - the school email is verified;
 *   - a real name (not the `handle_new_user` email-prefix fallback);
 *   - a real handle (not the `u<32 hex>` placeholder);
 *   - a campus in the student's system — required at Finish, OPTIONAL on Skip.
 *
 * Skip (Franky, question 3, option B) still requires the identity: skipping
 * otherwise leaves the auto handle and the email-prefix name, which is exactly
 * the 5 stranded accounts polluting suggestions today.
 *
 * Bodies WITHOUT `v` keep the legacy behaviour in the route for one release
 * (§5.5 step 4): the phone and desktop bundles deployed today send no version.
 */

import {
  allowedCampusId,
  campusIdFromLegacyLabel,
  isCampusAllowed,
  isSchoolSystem,
  legacyLabel,
  type SchoolSystem,
} from "@/lib/iu/campuses";
import { clubKindsOf, parseInterestKindsBody, type ClubKind } from "@/lib/profile/club-kinds";
import { LOOKING_FOR_MIN, lookingForForDisplay, type LookingFor } from "@/lib/profile/looking-for";
import {
  ONBOARDING_STEP_ERROR_COPY,
  isTriggerDefaultHandle,
  isTriggerDefaultName,
} from "@/lib/profile/onboarding-prefill";

// ── "What are you into?" (Franky, Dec 9, 2026) ───────────────────────────
//
// A REQUIRED onboarding screen for NEW accounts only: at least one "Here
// for" (`users.looking_for`) and at least one club kind
// (`users.interest_kinds`, owner only, migration 20261210100000). An account
// created before the cutoff is never held to it: it gets a one-time "Finish
// your profile" card on /campus instead, and is never sent back through
// onboarding. The server enforces it twice: on the step that saves the
// answers (POST /api/me/onboarding-step {step:"interests"}) and at Finish and
// Skip (`finishDecision`, when the row carries `created_at`).

/**
 * Accounts created at or after this instant must answer (the day the screen
 * ships: midnight, Dec 10, 2026, Indianapolis time, UTC-5 in December).
 */
export const INTERESTS_REQUIRED_FROM = "2026-12-10T05:00:00.000Z";
const INTERESTS_REQUIRED_FROM_MS = Date.parse(INTERESTS_REQUIRED_FROM);

/**
 * True when an account made at `createdAt` must answer "What are you into?".
 * Anything that isn't a readable timestamp is false: a missing or broken
 * `created_at` never locks anyone out of finishing.
 */
export function interestsRequired(createdAt: unknown): boolean {
  if (typeof createdAt !== "string" || !createdAt.trim()) return false;
  const ms = Date.parse(createdAt);
  return Number.isFinite(ms) && ms >= INTERESTS_REQUIRED_FROM_MS;
}

/**
 * The extra `public.users` columns the Finish route must select for the rule
 * above (append to its column list). Without them the rule is skipped.
 */
export const FINISH_INTEREST_COLUMNS = "created_at,looking_for,interest_kinds";

export type InterestsErrorCode =
  | "looking_for_required"
  | "looking_for_invalid"
  | "interest_kinds_required"
  | "interest_kinds_invalid";

/** Student-facing copy for the interests rules (step and Finish). */
export const INTERESTS_ERROR_COPY: Readonly<Record<InterestsErrorCode, string>> = Object.freeze({
  looking_for_required: "Pick at least one thing you're here for.",
  looking_for_invalid: "Pick from the list.",
  interest_kinds_required: "Pick at least one kind of club.",
  interest_kinds_invalid: "Pick from the list.",
});

export type InterestsStep =
  | { ok: true; patch: { looking_for: LookingFor[]; interest_kinds: ClubKind[] } }
  | {
      ok: false;
      code: InterestsErrorCode;
      field: "looking_for" | "interest_kinds";
      error: string;
    };

/**
 * Validate `{step:"interests", looking_for, interest_kinds}`. Both keys must
 * be arrays (the screen always sends both); `looking_for` keeps only known
 * tokens (the old "showing-work" stays valid), `interest_kinds` refuses any
 * unknown id. A NEW account (see {@link interestsRequired}) needs at least
 * one of each; an older account may save either empty. Pure.
 */
export function sanitizeInterestsStep(
  body: Record<string, unknown>,
  createdAt: unknown,
): InterestsStep {
  const refuse = (code: InterestsErrorCode, field: "looking_for" | "interest_kinds"): InterestsStep => ({
    ok: false,
    code,
    field,
    error: INTERESTS_ERROR_COPY[code],
  });
  if (!Array.isArray(body.looking_for)) return refuse("looking_for_invalid", "looking_for");
  const lookingFor = lookingForForDisplay(body.looking_for);
  const kinds = Array.isArray(body.interest_kinds) ? parseInterestKindsBody(body.interest_kinds) : "invalid";
  if (kinds === "invalid" || kinds === undefined) return refuse("interest_kinds_invalid", "interest_kinds");
  if (interestsRequired(createdAt)) {
    if (lookingFor.length < LOOKING_FOR_MIN) return refuse("looking_for_required", "looking_for");
    if (kinds.length < 1) return refuse("interest_kinds_required", "interest_kinds");
  }
  return { ok: true, patch: { looking_for: lookingFor, interest_kinds: kinds } };
}

/**
 * Where both branches send the student after onboarding (plan §3.4).
 *
 * The bundles deployed today append their own `welcome=1` to whatever `next`
 * says, giving `/campus?welcome=1&welcome=1`. That is a valid URL and
 * `campus-home.tsx` reads the param with `get()`, which returns the first
 * value (critic D8). The legacy `?otto=1` suffix is dropped: nothing reads it.
 */
export const ONBOARDING_NEXT_PATH = "/campus?welcome=1";

/** Where an unverified caller is sent instead (unchanged from today). */
export const SCHOOL_EMAIL_PATH = "/auth/school-email";

export type FinishErrorCode =
  | "profile_not_found"
  | "school_unverified"
  | "name_required"
  | "handle_required"
  | "campus_required"
  | "campus_invalid"
  | "otto_answers_required"
  | "looking_for_required"
  | "interest_kinds_required";

/**
 * Student-facing copy. The shared codes reuse the step route's table so a
 * client shows the same sentence wherever the rule bites (plan §3.5).
 */
export const FINISH_ERROR_COPY: Readonly<Record<FinishErrorCode, string>> = Object.freeze({
  profile_not_found: "Profile not found",
  school_unverified: "Verify your school email first.",
  name_required: ONBOARDING_STEP_ERROR_COPY.name_required,
  handle_required: ONBOARDING_STEP_ERROR_COPY.handle_required,
  campus_required: "Pick your campus to continue.",
  campus_invalid: ONBOARDING_STEP_ERROR_COPY.campus_invalid,
  otto_answers_required: "Couldn't finish setting up.",
  looking_for_required: INTERESTS_ERROR_COPY.looking_for_required,
  interest_kinds_required: INTERESTS_ERROR_COPY.interest_kinds_required,
});

/** The `public.users` columns {@link finishDecision} reads. */
export type FinishRow = {
  school_verified?: unknown;
  open_access?: unknown;
  school_system?: unknown;
  campus_id?: unknown;
  name?: unknown;
  handle?: unknown;
  email?: unknown;
  handle_changed_at?: unknown;
  /** Read only when the route selects {@link FINISH_INTEREST_COLUMNS}. */
  created_at?: unknown;
  looking_for?: unknown;
  interest_kinds?: unknown;
};

export type FinishField = "name" | "handle" | "campus_id" | "otto_answers" | "looking_for" | "interest_kinds";

export type FinishInput = {
  row: FinishRow | null | undefined;
  /** `{skip:true}`: the campus is optional, the identity is not (question 3). */
  skip: boolean;
};

export type FinishDecision =
  | {
      ok: true;
      /**
       * Start the 14-day handle cooldown now (plan §3.3): onboarding claims
       * leave `handle_changed_at` null so Back-and-edit is free, and Finish is
       * where the clock starts. Only ever stamps a row whose clock is unset, so
       * a replay or a retry can't re-arm a cooldown the student is already in.
       */
      stampHandleChangedAt: boolean;
    }
  | {
      ok: false;
      status: number;
      code: FinishErrorCode;
      field?: FinishField;
      error: string;
    };

function fail(status: number, code: FinishErrorCode, field?: FinishField): FinishDecision {
  return field
    ? { ok: false, status, code, field, error: FINISH_ERROR_COPY[code] }
    : { ok: false, status, code, error: FINISH_ERROR_COPY[code] };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * May this row be marked onboarded? Pure (see the file header for the rules).
 *
 * A campus outside the student's system is `campus_invalid` rather than
 * `campus_required`: the row holds something, it just isn't theirs to keep, so
 * the client sends them back to the campus screen with the right sentence.
 */
export function finishDecision(input: FinishInput): FinishDecision {
  const row = input.row;
  if (!row) return fail(404, "profile_not_found");
  if (!(row.school_verified === true || row.open_access === true)) return fail(403, "school_unverified");

  const name = text(row.name);
  if (!name || isTriggerDefaultName(name, row.email)) return fail(400, "name_required", "name");

  const handle = text(row.handle);
  if (!handle || isTriggerDefaultHandle(handle)) return fail(400, "handle_required", "handle");

  const system: SchoolSystem | null = isSchoolSystem(row.school_system) ? row.school_system : null;
  const campusId = text(row.campus_id);
  if (!input.skip) {
    if (!campusId) return fail(400, "campus_required", "campus_id");
    if (!isCampusAllowed(campusId, system)) return fail(400, "campus_invalid", "campus_id");
  }

  // "What are you into?" — new accounts only, on Finish AND Skip (the screen
  // is required; a client gets the field and sends the student back to it).
  if (interestsRequired(row.created_at)) {
    if (lookingForForDisplay(row.looking_for).length < LOOKING_FOR_MIN) {
      return fail(400, "looking_for_required", "looking_for");
    }
    if (clubKindsOf(row.interest_kinds).length < 1) {
      return fail(400, "interest_kinds_required", "interest_kinds");
    }
  }

  return { ok: true, stampHandleChangedAt: text(row.handle_changed_at) === "" };
}

/** What {@link legacyCampusPatch} needs from the row it may fill in. */
export type LegacyCampusRow = {
  school_system?: unknown;
  campus_id?: unknown;
};

/** Campus columns to merge OVER a legacy finish's sanitized profile patch. */
export type LegacyCampusColumns = { campus_id?: string; school?: string };

/**
 * The campus columns a LEGACY finish should write, given the label its body
 * carried and the row as it stands. Merged over the sanitized patch, so it can
 * add `campus_id` and correct the `school` that came with it.
 *
 * WHY THIS EXISTS. Both bundles deployed today send the campus as a label in
 * `profile.school` (`OnboardingMobile.tsx:331`, `onboarding.html:847`), and
 * `sanitizeOnboardingProfile` writes only that column. From the wave-2 push
 * until wave 3 replaces those bundles — days, per §5.5 — every student who
 * finished onboarding would land with a label and `campus_id` null, while
 * every campus read has just moved to `campus_id`: no clubs, no events, no
 * map, an empty campus lane. §5.5 step 4 says a wave-2 write writes BOTH
 * columns, and this is that rule applied to the one writer that only had the
 * label. Invisible to the client: the request, the response and every status
 * code stay exactly as they are.
 *
 * THE RULES, each one there to make the write unable to hurt:
 * - No label in this save → {}. A finish that sends no campus changes none.
 * - The row already HAS a campus → keep it, and rewrite `school` to that
 *   campus's label so the pair can't disagree. The old picker's silent
 *   Indianapolis default must never move a student who actually chose a campus
 *   (through the step route), and leaving the label behind would just relocate
 *   the same lie into every display-only reader left until M3 (critic C1).
 * - Otherwise the label must resolve to a campus in the student's OWN system.
 *   This is what keeps the write safe: `users_campus_in_system` raises on a
 *   campus outside the system — and on ANY campus when `school_system` is
 *   null, since `null = any(systems)` is null — which would turn a 200 finish
 *   into a 500. A campus that fails the check is simply not written.
 *
 * `campus_set_at` is deliberately never stamped: today's picker preselects
 * Indianapolis (`OnboardingMobile.tsx:179`), so this is a silent default,
 * exactly like the rows M1 backfilled (§2.7). Leaving the marker null is what
 * earns the student the one-time "Confirm your campus" card, and keeps their
 * first real pick free of the 30-day rule.
 */
export function legacyCampusPatch(
  label: unknown,
  row: LegacyCampusRow | null | undefined,
): LegacyCampusColumns {
  if (typeof label !== "string" || !label.trim()) return {};
  const system = isSchoolSystem(row?.school_system) ? row.school_system : null;

  const current = allowedCampusId(row?.campus_id, system);
  if (current) {
    const keep = legacyLabel(current, system);
    return keep ? { school: keep } : {};
  }
  // A campus_id the student may not keep (only reachable by bypassing the DB
  // trigger) is treated as unset, so the label still gets its chance.
  if (text(row?.campus_id)) return {};

  const campusId = allowedCampusId(campusIdFromLegacyLabel(label), system);
  if (!campusId) return {};
  return { campus_id: campusId, school: legacyLabel(campusId, system) };
}

/**
 * The `otto_answers` value a v:2 finish writes, or null when the body can't
 * mark onboarding done (→ 400 `otto_answers_required`).
 *
 * Any non-empty object is taken as-is: `isOttoOnboardingComplete` only asks
 * that the jsonb has at least one key, and Otto owns the shape. A SKIP with no
 * answers (a student who never reached a question) still has to leave a
 * non-empty value, or every app page would send them back here forever — it
 * gets the explicit `{skipped:true}` marker instead of a made-up Otto config.
 */
export function ottoAnswersForFinish(
  raw: unknown,
  skip: boolean,
): Record<string, unknown> | null {
  const isObject = !!raw && typeof raw === "object" && !Array.isArray(raw);
  if (isObject && Object.keys(raw as Record<string, unknown>).length > 0) {
    return raw as Record<string, unknown>;
  }
  if (skip && (raw === undefined || raw === null || isObject)) return { skipped: true };
  return null;
}

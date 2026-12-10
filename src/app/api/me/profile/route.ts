import { NextResponse } from "next/server";

import { isOttoOnboardingComplete } from "@/lib/auth/post-login";
import {
  newProfilePhotoPaths,
  ownProfilePhotoPath,
  staleProfilePhotoPaths,
  type ProfilePhotoColumns,
} from "@/lib/media/profile-photo-replace";
import {
  firstMissingProfilePhoto,
  readProfilePhotoColumns,
  retireProfilePhotos,
} from "@/lib/media/profile-photo-retire";
import { isSupabaseHttpsUrl } from "@/lib/org-asset-url";
import { normalizeCoverThemeInput } from "@/lib/profile/cover-themes";
import {
  campusReadUnavailable,
  campusWriteFailed,
  decideProfileCampusWrite,
  readCampusIntent,
  readCampusWriteRow,
  type CampusWriteDecision,
} from "@/lib/profile/profile-campus-write";
import { changeHandleForUser } from "@/lib/profile/handle-change";
import { isNameRuleRefusal, nameNotAllowedResponse, newNameRefused } from "@/lib/profile/name-rule-save";
import { contentBlockedResponse, requireNotRestricted } from "@/lib/moderation/access";
import { blockedProfileField } from "@/lib/moderation/profile-filter";
import { checkText } from "@/lib/moderation/text-filter";
import { isMissingColumnError } from "@/lib/db/missing-column";
import { parseInterestKindsBody, type ClubKind } from "@/lib/profile/club-kinds";
import { parseLookingForBody } from "@/lib/profile/looking-for";
import { keepStoredClubs, layoutSaveLacksClubs, sanitizeProfileLayout } from "@/lib/profile/profile-layout";
import { normalizeResumeRef } from "@/lib/profile/resume-doc-url";
import { unexpectedSelfWriteKeys } from "@/lib/profile/self-write-columns";
import { sanitizeWorkExperience } from "@/lib/profile/work-experience";
import { rateLimit, tooManyRequests } from "@/lib/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseServiceClient } from "@/lib/supabase/service";

function trimStr(s: unknown, max: number): string | null {
  if (typeof s !== "string") return null;
  return s.trim().slice(0, max);
}

function parseUrlField(val: unknown): string | null {
  if (val === null) return null;
  if (typeof val !== "string") {
    throw new Error("invalid");
  }
  const t = val.trim();
  if (!t) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      throw new Error("invalid");
    }
    return t.slice(0, 2048);
  } catch {
    throw new Error("invalid");
  }
}

/**
 * Avatar / cover URLs, which are rendered into a CSS `url()` on OTHER
 * students' screens. `parseUrlField` accepts any http(s) host, which made
 * these columns the same IP beacon `banner_gradient` was — no CSS needed.
 * So the value must live on our own Supabase host, the pin
 * `isSupabaseHttpsUrl` already applies to org assets.
 *
 * `null` / "" clears the field. Over-long input is REJECTED rather than
 * sliced: truncating a media URL silently yields a broken image, and a
 * Supabase public object URL is ~120 chars, so the cap is never reached by
 * anything legitimate.
 *
 * Note this returns false for every value when NEXT_PUBLIC_SUPABASE_URL is
 * unset, which would 400 these two fields — an environment without that
 * variable cannot create a Supabase client at all, so the route is already
 * dead by then.
 *
 * S67 wave B (B3): the value must also name the student's OWN profile photo
 * or cover file (`<uid>/avatar-*` / `<uid>/banner-*`, the plain public URL).
 * Replacing a photo now retires the old file, so a column naming another
 * student's file, or the student's own post photo, would turn a save into
 * a way to delete it. Live: every stored value already complies.
 */
function parseMediaUrlField(val: unknown, userId: string): string | null {
  if (val === null) return null;
  if (typeof val !== "string") {
    throw new Error("invalid");
  }
  const t = val.trim();
  if (!t) return null;
  if (t.length > 2048 || !isSupabaseHttpsUrl(t) || !ownProfilePhotoPath(t, userId)) {
    throw new Error("invalid");
  }
  return t;
}

function stringArray(val: unknown, maxItems: number, maxEach: number): string[] | undefined {
  if (val === undefined) return undefined;
  if (!Array.isArray(val)) return undefined;
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== "string") continue;
    const t = item.trim().slice(0, maxEach);
    if (t) out.push(t);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Update the signed-in user's `public.users` row.
 *
 * Every column is validated here and written with the SERVICE role, scoped to
 * the caller's own id, in one statement guarded by the closed column list in
 * `self-write-columns.ts`: migration 20260922130000 takes skills, interests,
 * work_experience and looking_for off the `authenticated` UPDATE grant, so
 * PostgREST can no longer skip these validators. The cookie client is used
 * for `getUser` only.
 */
export async function PATCH(req: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  // One limiter for every caller (avatar save, campus card, onboarding's
  // avatar step): rulings B3.
  const rl = await rateLimit(`me-profile:${user.id}`, { limit: 60, windowSec: 600 });
  if (!rl.allowed) return tooManyRequests(rl);

  // Terms and no restriction in force. NOT the publishing gate: onboarding
  // has to keep working for a student who hasn't verified a school email yet,
  // and this route is where they fill their profile in.
  const gate = await requireNotRestricted(user.id);
  if (gate) return gate;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  // Columns the caller's own client may no longer UPDATE (migration
  // 20260912102000) — written with the service role, scoped to this user,
  // alongside banner_gradient further down.
  const mediaPatch: Record<string, unknown> = {};
  let handleTouched = false;

  const name = trimStr(body.name, 120);
  if (name !== null) patch.name = name;

  const bio = trimStr(body.bio, 4000);
  if (bio !== null) patch.bio = bio;

  const tagline = trimStr(body.tagline, 500);
  if (tagline !== null) patch.tagline = tagline;

  const headline = trimStr(body.headline, 500);
  if (headline !== null) patch.headline = headline;

  const location_text = trimStr(body.location_text, 300);
  if (location_text !== null) patch.location_text = location_text;

  const major = trimStr(body.major, 200);
  if (major !== null) patch.major = major;

  const department = trimStr(body.department, 200);
  if (department !== null) patch.department = department;

  const interests = stringArray(body.interests, 40, 80);
  if (interests !== undefined) patch.interests = interests;

  const skills = stringArray(body.skills, 60, 80);
  if (skills !== undefined) patch.skills = skills;

  if ("work_experience" in body) {
    patch.work_experience = sanitizeWorkExperience(body.work_experience);
  }

  // Widget layout (S67 wave 2): which cards show, in what order, bio docked
  // or not. The phone sends the WHOLE document under `profile_layout`
  // (contracts C3); the sanitizer drops unknown ids, never lets `posts` hide,
  // and fills anything missing from the default, so a partial can't land.
  // Ids only, no free text: the word filter below has nothing to read here.
  if ("profile_layout" in body) {
    let layout = sanitizeProfileLayout(body.profile_layout);
    // A save from a build older than the `clubs` id (Oct 18 2026) has no
    // "clubs" at all: keep where it sat and whether it was hidden, rather
    // than let the sanitizer put it first and shown. An unreadable row fails
    // the save: un-hiding Clubs is not a safe guess.
    if (layoutSaveLacksClubs(body.profile_layout)) {
      const { data: stored, error: storedErr } = await createSupabaseServiceClient()
        .from("users")
        .select("profile_layout")
        .eq("id", user.id)
        .maybeSingle();
      if (storedErr) {
        console.error("[me/profile PATCH layout]", storedErr);
        return NextResponse.json({ ok: false, error: "Could not save profile" }, { status: 500 });
      }
      layout = keepStoredClubs(layout, (stored as { profile_layout?: unknown } | null)?.profile_layout);
    }
    patch.profile_layout = layout;
  }

  // Every free-text field is parsed above this line so the word filter sees
  // all of them at once, and it runs before ANYTHING is written — including
  // the handle change below, which carries a 14-day cooldown. Letting the
  // handle through and then refusing the bio would cost the student their
  // next handle change.
  const blocked = await blockedProfileField(createSupabaseServiceClient(), user.id, patch);
  if (blocked) return contentBlockedResponse(blocked);

  // The display name rule (name-rule.ts): a NEW name only, before anything
  // is written, for the same reason as the word filter above.
  if (typeof patch.name === "string" && (await newNameRefused(createSupabaseServiceClient(), user.id, patch.name))) {
    return nameNotAllowedResponse();
  }

  // The @handle too: it is the one piece of profile text that follows the
  // student onto every post, comment and profile card, and the 14-day cooldown
  // would leave a bad one sitting there. Whole value, not just a changed one —
  // no client sends a handle it isn't trying to set, so there is no autosave to
  // lock anyone out of.
  //
  // THIS LINE COVERS THIS ROUTE ONLY, and today no client sends a handle here:
  // the inline profile edit (public/html/profile.html) and Settings both call
  // PATCH /api/me/handle, and onboarding calls changeHandleForUser directly.
  // The filter belongs one level down, in
  // src/lib/profile/handle-change.ts:changeHandleForUser, which all three go
  // through — that file is another batch's; the exact change is in this
  // batch's outOfScope. Until it lands, the real handle paths are unfiltered.
  if (typeof body.handle === "string" && !checkText(body.handle).ok) {
    return contentBlockedResponse("handle");
  }

  // Handle changes share the same validator + 14-day cooldown as
  // /api/me/handle (changeHandleForUser). `users.handle` is not
  // self-updatable via RLS, so this branch writes through the service role.
  if ("handle" in body && body.handle !== undefined && body.handle !== null) {
    handleTouched = true;
    const result = await changeHandleForUser(user.id, body.handle);
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: result.status === 409 ? "That @handle is already taken. Try another." : result.error,
          ...(result.cooldown_days_left !== undefined
            ? { cooldown_days_left: result.cooldown_days_left }
            : {}),
        },
        { status: result.status },
      );
    }
  }

  if ("website" in body) {
    if (body.website === "" || body.website === null) {
      patch.website = "";
    } else {
      try {
        patch.website = parseUrlField(body.website) ?? "";
      } catch {
        return NextResponse.json({ ok: false, error: "Invalid website" }, { status: 400 });
      }
    }
  }

  // Cover theme. The column stores a preset KEY, never CSS: the old check
  // here ("starts with linear-gradient") passed
  // `linear-gradient(#000,#000),url(https://attacker.example/x)`, and it was
  // never a boundary anyway because the column was UPDATE-granted to
  // `authenticated` and reachable straight through PostgREST. Since
  // migration 20260912100000 the boundary is the CHECK constraint plus the
  // removed grant; this is defence in depth. A raw CSS string from an older
  // client is accepted only when it is exactly one of the presets, and is
  // stored as that preset's key.
  let coverThemePatch: string | undefined;
  if (typeof body.banner_gradient === "string") {
    const key = normalizeCoverThemeInput(body.banner_gradient);
    if (key === null) {
      return NextResponse.json({ ok: false, error: "Invalid banner_gradient" }, { status: 400 });
    }
    coverThemePatch = key;
  }

  // Self-declared campus. TWO BODY SHAPES while the wave-3 clients ship
  // (critic A4): `campus_id` is an explicit choice, while the legacy
  // `school` / `campus` label is what every DEPLOYED bundle sends on every
  // save. So a label naming the campus already on the row — and "" / null —
  // changes nothing: no write, no 400, no 429, no `campus_set_at` touch.
  // Only a DIFFERENT campus is a change, and goes through the allowed set
  // (400 `campus_not_in_system`) and the 45-day rule (429
  // `campus_change_too_soon`). All of that is decided in
  // `decideProfileCampusWrite`.
  //
  // `campus_id` / `campus_set_at` have no UPDATE grant (and `school` loses
  // its own in M2), so the write goes through the service role scoped to
  // this user, below, and dual-writes the legacy label (plan §5.5).
  //
  // A campus rule NEVER fails the rest of the patch: every other field is
  // applied either way and the campus outcome is reported separately.
  const campusTouched = readCampusIntent(body).kind !== "absent";
  let campusDecision: CampusWriteDecision = { kind: "absent" };
  if (campusTouched) {
    const read = await readCampusWriteRow(createSupabaseServiceClient(), user.id);
    campusDecision = read.ok
      ? decideProfileCampusWrite({
          body,
          row: read.row,
          onboarded: isOttoOnboardingComplete(read.row.otto_answers),
        })
      : campusReadUnavailable();
  }

  if ("year" in body) {
    const y = body.year;
    if (y === null) {
      patch.year = null;
    } else if (typeof y === "number" && Number.isInteger(y) && y >= 1 && y <= 12) {
      patch.year = y;
    } else {
      return NextResponse.json(
        { ok: false, error: "year must be null or integer 1–12" },
        { status: 400 },
      );
    }
  }

  // "What are you here for?" tokens. A non-array stays silently ignored, as
  // it always was on this route; `null` clears the answer.
  const lookingFor = parseLookingForBody(body.looking_for);
  if (Array.isArray(lookingFor)) patch.looking_for = lookingFor;

  // "What are you into?" club kinds (Dec 10, 2026): the Finish your profile
  // card and Settings save them here. OWNER ONLY (20261210100000: no browser
  // role may read or write the column), fixed ids, so an unknown id is a 400
  // rather than a silent drop; `null` clears. Written in the same statement as
  // the plain profile fields below, but added after their closed-list check,
  // so self-write-columns.ts stays the list of plain profile fields.
  const interestKinds = parseInterestKindsBody(body.interest_kinds);
  if (interestKinds === "invalid") {
    return NextResponse.json(
      { ok: false, code: "interest_kinds_invalid", error: "Pick from the list." },
      { status: 400 },
    );
  }

  // Resume refs: own-bucket proxy paths (`/api/resume/<key>`, key owner
  // must be this user) or external http(s) links. Anything else is 400.
  if ("resume_url" in body) {
    const raw = body.resume_url;
    if (raw === null || (typeof raw === "string" && !raw.trim())) {
      patch.resume_url = null;
    } else {
      const normalized = normalizeResumeRef(raw, user.id);
      if (normalized === null) {
        return NextResponse.json({ ok: false, error: "Invalid resume_url" }, { status: 400 });
      }
      patch.resume_url = normalized;
    }
  }

  if ("avatar_url" in body) {
    try {
      mediaPatch.avatar_url = parseMediaUrlField(body.avatar_url, user.id);
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid avatar_url" }, { status: 400 });
    }
  }

  if ("banner_url" in body) {
    try {
      mediaPatch.banner_url = parseMediaUrlField(body.banner_url, user.id);
    } catch {
      return NextResponse.json({ ok: false, error: "Invalid banner_url" }, { status: 400 });
    }
  }

  // The professional snapshot card is gone; a body that still carries its
  // field is ignored, never written.

  if (
    Object.keys(patch).length === 0 &&
    Object.keys(mediaPatch).length === 0 &&
    coverThemePatch === undefined &&
    !handleTouched &&
    !campusTouched &&
    interestKinds === undefined
  ) {
    return NextResponse.json({ ok: false, error: "No valid fields to update" }, { status: 400 });
  }

  // ONE service-role statement for every profile column, scoped to the
  // caller's own id (the shape changeHandleForUser uses for users.handle).
  // Several of these columns are no longer UPDATE-granted to `authenticated`
  // (banner_gradient: 20260912100000; avatar_url / banner_url: 20260912102000;
  // skills, interests, work_experience, looking_for: 20260922130000), and one
  // statement means the fields can never half-apply against each other. The
  // service role passes every grant, so the closed list in
  // `self-write-columns.ts` stands in front of it: a key outside the list is
  // a coding slip and fails the save instead of writing.
  const writePatch: Record<string, unknown> = { ...patch, ...mediaPatch };
  if (coverThemePatch !== undefined) writePatch.banner_gradient = coverThemePatch;

  // Photo or cover changing (S67 wave B, B3): snapshot the two columns so
  // the file this save replaces can be retired once the new value is stored,
  // and refuse a file that no longer exists (a stale client re-sending a
  // photo that was already replaced would otherwise set a broken image).
  let photoBefore: ProfilePhotoColumns | null = null;
  if ("avatar_url" in mediaPatch || "banner_url" in mediaPatch) {
    const service = createSupabaseServiceClient();
    photoBefore = await readProfilePhotoColumns(service, user.id);
    const missing = await firstMissingProfilePhoto(
      service,
      newProfilePhotoPaths(photoBefore, mediaPatch, user.id),
    );
    if (missing) {
      const error =
        ownProfilePhotoPath(mediaPatch.avatar_url, user.id) === missing
          ? "Invalid avatar_url"
          : "Invalid banner_url";
      return NextResponse.json({ ok: false, error }, { status: 400 });
    }
  }

  // The interest kinds (club kinds the student picked) ride in the SAME statement (added after the closed-list
  // check, which stays the list of plain profile fields), so a refused save
  // (photo gone, name rule, database error) stores none of them, and a
  // database before 20261210100000 refuses the whole statement with nothing
  // written.
  let savedInterestKinds: ClubKind[] | undefined;
  const dbPatch: Record<string, unknown> =
    interestKinds !== undefined ? { ...writePatch, interest_kinds: interestKinds } : writePatch;
  if (Object.keys(dbPatch).length > 0) {
    const bad = unexpectedSelfWriteKeys(writePatch);
    if (bad.length > 0) {
      console.error("[me/profile PATCH] unexpected columns", bad);
      return NextResponse.json({ ok: false, error: "Could not save profile" }, { status: 500 });
    }
    const { error: upErr } = await createSupabaseServiceClient()
      .from("users")
      .update(dbPatch)
      .eq("id", user.id);
    if (upErr) {
      // The database's copy of the name rule, if a name got past the check.
      if (isNameRuleRefusal(upErr)) return nameNotAllowedResponse();
      if (interestKinds !== undefined && isMissingColumnError(upErr, ["interest_kinds"])) {
        return NextResponse.json(
          { ok: false, code: "interests_not_ready", error: "This isn't available yet. Try again soon." },
          { status: 503 },
        );
      }
      console.error("[me/profile PATCH]", upErr);
      return NextResponse.json({ ok: false, error: "Could not save profile" }, { status: 500 });
    }
    if (interestKinds !== undefined) savedInterestKinds = interestKinds;
  }

  // Campus, its 45-day stamp and the dual-written legacy label go together in
  // one service-role statement so they can never half-apply against each
  // other. A rejection here is still only a campus failure (see below).
  if (campusDecision.kind === "write") {
    const { error: campusErr } = await createSupabaseServiceClient()
      .from("users")
      .update(campusDecision.patch)
      .eq("id", user.id);
    if (campusErr) {
      console.error("[me/profile PATCH campus]", campusErr);
      campusDecision = campusWriteFailed(campusErr);
    }
  }

  // A campus rule never blocks the fields that did save. When something else
  // was written the request SUCCEEDS and carries `campusError`, so a
  // deployed bundle adopts the server's campus on its next bootstrap instead
  // of failing every later save on the same rejected label (critic A4). A
  // campus-only body has nothing else to report, so the rule's own status is
  // the answer.
  const campusError = campusDecision.kind === "reject" ? campusDecision.rejection : null;
  const wroteOtherFields =
    Object.keys(writePatch).length > 0 || handleTouched || savedInterestKinds !== undefined;
  if (campusError && !wroteOtherFields) {
    return NextResponse.json(
      {
        ok: false,
        code: campusError.code,
        error: campusError.error,
        ...(campusError.availableAt ? { availableAt: campusError.availableAt } : {}),
      },
      { status: campusError.status },
    );
  }

  // school_email is a private column (no RLS read); self-read via the
  // service role scoped to the caller's id. Never `email`: for an account
  // made with a username it is a sign-in ID, which no screen shows.
  //
  // This echo is the RAW row and stays campus-blind on purpose: it carries the
  // dual-written `school` label and no campus columns at all, so a client can't
  // mistake an unasked-for column for "no campus". GET /api/me/profile-bootstrap
  // is the campus source (`campusId`, `campusBadge`, `campusConfirmed`).
  const { data: row, error: selErr } = await createSupabaseServiceClient()
    .from("users")
    .select(
      "id,name,handle,school,school_email,school_verified,year,major,department,bio,tagline,website,headline,location_text,banner_gradient,avatar_url,banner_url,resume_url,interests,skills,looking_for,work_experience",
    )
    .eq("id", user.id)
    .single();

  // The owner's own kinds go back only as what this save wrote (the echo's
  // select stays as it was, so it never depends on the new column).
  const kindsEcho = savedInterestKinds !== undefined ? { interest_kinds: savedInterestKinds } : {};

  if (selErr || !row) {
    return NextResponse.json({
      ok: true,
      profile: null,
      ...kindsEcho,
      ...(campusError ? { campusError } : {}),
    });
  }

  // The saved row is the proof: retire only own photo/cover files the row
  // named before this save and names in neither column now (quarantined
  // instead while a report about this student is open). Best-effort; the
  // save already succeeded.
  if (photoBefore) {
    await retireProfilePhotos(
      createSupabaseServiceClient(),
      user.id,
      staleProfilePhotoPaths(photoBefore, row as ProfilePhotoColumns, user.id),
    );
  }

  return NextResponse.json({
    ok: true,
    profile: row,
    ...kindsEcho,
    ...(campusError ? { campusError } : {}),
  });
}

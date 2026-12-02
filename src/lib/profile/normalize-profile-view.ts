import { isSchoolSystem, type SchoolSystem } from "@/lib/iu/campuses";
import { sanitizeCurrentOn } from "@/lib/profile/current-on";
import { sanitizeProfileLayout } from "@/lib/profile/profile-layout";
import { normalizeResumeRef } from "@/lib/profile/resume-doc-url";
import { sanitizeResumeDocs } from "@/lib/profile/resume-docs";
import { sanitizeResumeRedactions } from "@/lib/profile/resume-redactions";
import type { ProfileView } from "@/lib/profile/types";
import { sanitizeWorkExperience } from "@/lib/profile/work-experience";

/**
 * The campus model's columns (migration M1), carried next to the legacy
 * `school` label until M3 drops it. Both are null when the select didn't ask
 * for them, when the student never picked a campus, or when the stored value
 * isn't a string — every reader treats that as "no campus" and falls back to
 * the legacy label.
 */
export type ProfileCampusColumns = {
  school_system: SchoolSystem | null;
  campus_id: string | null;
};

/** {@link ProfileView} plus the campus columns {@link normalizeProfileView} adds. */
export type ProfileViewWithCampus = ProfileView & ProfileCampusColumns;

/** Coerce a DB row into ProfileView so the UI never calls .join on null/invalid fields. */
export function normalizeProfileView(row: Record<string, unknown>): ProfileViewWithCampus {
  const strArr = (v: unknown): string[] => {
    if (!Array.isArray(v)) return [];
    return v.filter((x): x is string => typeof x === "string");
  };

  const yearRaw = row.year;
  const year =
    typeof yearRaw === "number" && Number.isInteger(yearRaw) ? yearRaw : null;

  // Resume refs are re-validated against the row's own id on every read:
  // own-bucket refs must carry this user's owner prefix (and are emitted
  // as `/api/resume/<key>` proxy paths, even if the column still holds a
  // legacy public URL); anything else on our Supabase host is dropped.
  const ownerId = String(row.id ?? "");

  return {
    id: ownerId,
    // No `email`, even when the row has one: this goes to the browser, and
    // a sign-in email may be a sign-in ID that no screen shows.
    name: String(row.name ?? ""),
    handle: String(row.handle ?? ""),
    // Self-declared campus label. Kept RAW on purpose: `users.school` is
    // compared with equality by /api/events and
    // /api/me/suggested-connections, so coercing it here would silently
    // change those matches. It is never rendered raw — every display path
    // resolves it through lib/iu/campuses (campusBadgeLabel /
    // campusByLabel), which degrades an unknown or crafted value to
    // "IU verified" / "".
    school: String(row.school ?? ""),
    // Campus model (plan §2.1). The badge and every campus read prefer these
    // two over `school`; an unknown value degrades to null rather than being
    // trusted, the same rule `school` has above.
    school_system: isSchoolSystem(row.school_system) ? row.school_system : null,
    campus_id:
      typeof row.campus_id === "string" && row.campus_id.trim() !== ""
        ? row.campus_id.trim()
        : null,
    school_email:
      row.school_email != null && row.school_email !== ""
        ? String(row.school_email)
        : null,
    school_verified: row.school_verified === true,
    year,
    major: String(row.major ?? ""),
    department: String(row.department ?? ""),
    bio: String(row.bio ?? ""),
    tagline: String(row.tagline ?? ""),
    website: String(row.website ?? ""),
    headline: String(row.headline ?? ""),
    location_text: String(row.location_text ?? ""),
    banner_gradient: String(row.banner_gradient ?? ""),
    avatar_url:
      row.avatar_url != null && String(row.avatar_url).trim() !== ""
        ? String(row.avatar_url)
        : null,
    banner_url:
      row.banner_url != null && String(row.banner_url).trim() !== ""
        ? String(row.banner_url)
        : null,
    resume_url: normalizeResumeRef(row.resume_url, ownerId),
    resume_docs: sanitizeResumeDocs(row.resume_docs, ownerId),
    interests: strArr(row.interests),
    skills: strArr(row.skills),
    looking_for: strArr(row.looking_for),
    work_experience: sanitizeWorkExperience(row.work_experience),
    work_order_manual: row.work_order_manual === true,
    current_on: sanitizeCurrentOn(row.current_on),
    resume_redactions: sanitizeResumeRedactions(row.resume_redactions),
    // Widget layout (S67 wave 2). Sanitized on READ as well as on write: the
    // public bootstrap hands this to logged-out visitors and the legacy page
    // matches the ids against a closed set, so a hand-written row can only
    // ever come out as known ids. A select that didn't ask reads as default.
    profile_layout: sanitizeProfileLayout(row.profile_layout),
  };
}

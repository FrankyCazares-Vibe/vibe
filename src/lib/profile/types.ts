import type { CurrentOnItem } from "@/lib/profile/current-on";
import type { ProfileLayout } from "@/lib/profile/profile-layout";
import type { ResumeDocRow } from "@/lib/profile/resume-docs";
import type { RedactionBar } from "@/lib/profile/resume-redactions";
import type { WorkExperienceRow } from "@/lib/profile/work-experience";

/**
 * Subset of `public.users` passed to the profile UI and API responses.
 * Never the sign-in email: for an account made with a username that is a
 * sign-in ID, which no screen shows (src/lib/auth/signin-id.ts).
 */
export type ProfileView = {
  id: string;
  name: string;
  handle: string;
  school: string;
  school_email: string | null;
  school_verified: boolean;
  year: number | null;
  major: string;
  department: string;
  bio: string;
  tagline: string;
  website: string;
  headline: string;
  location_text: string;
  banner_gradient: string;
  avatar_url: string | null;
  banner_url: string | null;
  resume_url: string | null;
  /** Multi-doc array. Empty means "fall back to resume_url" for
   *  backwards compat. See lib/profile/resume-docs.ts. */
  resume_docs: ResumeDocRow[];
  interests: string[];
  skills: string[];
  /** Raw "what are you here for?" tokens as stored. Display goes through
   *  `lookingForForDisplay` (lib/profile/looking-for), which drops unknown
   *  tokens; only the owner is shown them (ruling H6). */
  looking_for: string[];
  work_experience: WorkExperienceRow[];
  /** When true, preserve the stored array order of work_experience instead of
   *  auto-sorting by parsed end date. Flipped by drag/up-down reorder editors. */
  work_order_manual: boolean;
  current_on: CurrentOnItem[];
  resume_redactions: RedactionBar[];
  /** Which widgets show, in what order, bio docked or not (S67 wave 2).
   *  Always a FULL, sanitized document (lib/profile/profile-layout); the
   *  column's `{}` default, or a select that didn't ask, reads as the default. */
  profile_layout: ProfileLayout;
};

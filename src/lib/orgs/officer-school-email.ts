/**
 * Running a club needs a confirmed school email (D8; Franky, Dec 6, 2026:
 * "Yes, officers only"; built Dec 10).
 *
 * The owner and the officers of a club see who is coming to its events, and
 * their names and majors. So whoever runs a club has confirmed a school
 * email with the emailed code (`users.school_verified`). Join first
 * (`open_access`) is still enough for everyone else: joining, following,
 * RSVPs and check-ins are NOT gated here, and must never be.
 *
 * This file owns the words, the refusal code and the small checks. Every
 * route that makes someone an owner or an officer refuses BEFORE it writes
 * (403, `school_email_required`), and maps the database's own refusal
 * ({@link OFFICER_DB_MARKER}, the trigger in 20261210150000) to the same
 * answer. The trigger is the real boundary; the routes are the polite one.
 *
 * Pure and import-light on purpose: client components import the words and
 * {@link isOfficerEmailRefusal} from here, so no `next/server`, no Supabase.
 */

import { isSafeRelativePath } from "@/lib/auth/login-next";

/** The refusal code. The same one the publish gate uses, so every screen that knows it sends people to confirm. */
export const OFFICER_EMAIL_CODE = "school_email_required" as const;

/** The refusal status. */
export const OFFICER_EMAIL_STATUS = 403;

/** How the database's trigger starts its message (20261210150000_officer_school_email.sql). */
export const OFFICER_DB_MARKER = "[vibe:officer_needs_school_email]";

/** The page that confirms a school email (the emailed-code flow). No new flow. */
export const SCHOOL_EMAIL_PATH = "/auth/school-email";

/** The button next to the words, for the person who has to confirm. */
export const CONFIRM_BUTTON = "Confirm my school email";

/**
 * Every role above a plain member runs the club: `owner`, and `admin` (shown
 * as Officer). `mod` is gone since 20261021100000, but if a row ever carries
 * it, it is treated as running the club too: anything not `member` is.
 */
const OFFICER_ROLES: ReadonlySet<string> = new Set(["owner", "admin", "mod"]);

export function isOfficerRole(role: unknown): boolean {
  return typeof role === "string" && OFFICER_ROLES.has(role);
}

/** Only a real `true` from the emailed-code check counts. Join first (`open_access`) never does. */
export function isSchoolEmailConfirmed(row: { school_verified?: unknown } | null | undefined): boolean {
  return row?.school_verified === true;
}

/** For yourself: starting a club, a setup link, taking over a club. */
export function confirmToRunWords(): string {
  return "Confirm your school email to run a club. We'll send a code to your school email.";
}

/**
 * For someone else (the owner making a member an officer). Tells an officer
 * of THAT club only whether one of their own members has confirmed; never
 * shown anywhere else.
 */
export function needsConfirmWords(handle?: string | null): string {
  const clean = typeof handle === "string" ? handle.trim().replace(/^@+/, "") : "";
  if (clean && /^[A-Za-z0-9_.]{1,40}$/.test(clean)) {
    return `@${clean} needs to confirm their school email before they can be an officer.`;
  }
  return "They need to confirm their school email before they can be an officer.";
}

/** The confirm page, coming back to `next` after (only a safe relative path; anything else is dropped). */
export function confirmEmailHref(next?: string | null): string {
  if (!isSafeRelativePath(next)) return SCHOOL_EMAIL_PATH;
  return `${SCHOOL_EMAIL_PATH}?next=${encodeURIComponent(next)}`;
}

export type OfficerEmailRefusal = {
  ok: false;
  code: typeof OFFICER_EMAIL_CODE;
  error: string;
  /** Only when the person reading it is the one who has to confirm. */
  href?: string;
  link?: string;
};

/** The body for "you need to confirm", with the button's words and where it goes. */
export function selfRefusalBody(next?: string | null): OfficerEmailRefusal {
  return { ok: false, code: OFFICER_EMAIL_CODE, error: confirmToRunWords(), href: confirmEmailHref(next), link: CONFIRM_BUTTON };
}

/** The body for "they need to confirm": no link, only they can do it. */
export function otherRefusalBody(handle?: string | null): OfficerEmailRefusal {
  return { ok: false, code: OFFICER_EMAIL_CODE, error: needsConfirmWords(handle) };
}

/**
 * Whether a Supabase/PostgREST error is the trigger's refusal. Reads the
 * message (and details/hint, in case a wrapper moved it); P0001 alone is not
 * enough, other house triggers raise it too.
 */
export function isOfficerEmailDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return typeof err === "string" && err.includes(OFFICER_DB_MARKER);
  const e = err as { message?: unknown; details?: unknown; hint?: unknown };
  return [e.message, e.details, e.hint].some((part) => typeof part === "string" && part.includes(OFFICER_DB_MARKER));
}

/** For screens: was this answer the officer school-email refusal? */
export function isOfficerEmailRefusal(status: number, body: unknown): boolean {
  return status === OFFICER_EMAIL_STATUS && !!body && typeof body === "object" && (body as { code?: unknown }).code === OFFICER_EMAIL_CODE;
}

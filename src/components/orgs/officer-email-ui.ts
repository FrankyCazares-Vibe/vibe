/**
 * The screens' side of "running a club needs a confirmed school email" (D8;
 * Franky, Dec 6, 2026, built Dec 10): Start a club, a setup link, and the
 * owner's Make officer. The words, the code and the confirm page live in
 * `src/lib/orgs/officer-school-email.ts`; this file only decides what a
 * screen shows.
 *
 * The routes are the boundary (403 `school_email_required`, and the
 * database's trigger under them). The screens check up front only so that
 * nobody fills a whole form to be told no at the end.
 *
 * PURE ON PURPOSE: `officer-email-ui.test.ts` loads it under plain
 * `node --test`.
 */
import { OFFICER_EMAIL_CODE, confirmToRunWords, needsConfirmWords } from "@/lib/orgs/officer-school-email";

/**
 * The refusal before Dec 10: a 409 with this code (the routes no
 * longer send it). Still understood, so a route that answers the old way
 * shows the same words and button.
 */
const LEGACY_CODE = "school_email_unconfirmed";

/** Was this answer "a confirmed school email is needed to run a club"? */
export function officerEmailRefused(status: number, code: string | null | undefined): boolean {
  if (status === 403 && code === OFFICER_EMAIL_CODE) return true;
  return status === 409 && code === LEGACY_CODE;
}

/** A route's own sentence, when it sent one. */
function sentence(error: string | null | undefined): string | null {
  return typeof error === "string" && error.trim() ? error.trim() : null;
}

/** The words for the person who has to confirm (starting a club, a setup link). */
export function selfRefusalLine(error?: string | null): string {
  return sentence(error) ?? confirmToRunWords();
}

/**
 * The words for an owner who tried to make someone an officer. The route's
 * own sentence first (it names the member); never the general "Verify your
 * school email to post" line, which is about the owner's own email.
 */
export function otherRefusalLine(error: string | null | undefined, handle?: string | null): string {
  return sentence(error) ?? needsConfirmWords(handle);
}

/** What `GET /api/me/onboarding-state` said about the signed-in account's school email. */
export type ViewerSchoolEmail = "confirmed" | "unconfirmed" | "unknown";

/** Only a real true or false counts; a failed read, or anything else, is "unknown". */
export function viewerSchoolEmail(body: unknown): ViewerSchoolEmail {
  if (!body || typeof body !== "object") return "unknown";
  const v = (body as { school_verified?: unknown }).school_verified;
  if (v === true) return "confirmed";
  if (v === false) return "unconfirmed";
  return "unknown";
}

/**
 * What Start a club shows: the confirm prompt for an account the read says
 * is unconfirmed, the form otherwise (a failed or slow read gets the form;
 * the route still refuses), and nothing while the read is out.
 */
export function startClubBody(state: ViewerSchoolEmail | "checking"): "form" | "confirm" | "checking" {
  if (state === "checking") return "checking";
  return state === "unconfirmed" ? "confirm" : "form";
}

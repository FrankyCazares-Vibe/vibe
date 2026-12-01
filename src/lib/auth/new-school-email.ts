/**
 * The address rule for a NEW account and for NEW school proof (Nov 30, 2026:
 * sign-up is school email only). Pure: the form, the server and the tests all
 * read this file.
 *
 * ONE RULE, TWO PLACES. The database has the same rule, in
 * `auth_hooks.is_new_school_email` (20261130100000_school_email_only.sql):
 * the sign-up gate asks it, so a request that skips the form meets it too.
 * new-school-email.cases.json is the one table both are checked against.
 * Change the rule in both places and the table together.
 *
 * NOT `isSchoolEmail`. That one stays as it is, because it also answers
 * questions about addresses Vibe already has: the yearly school check-in and
 * what counts as a personal email. How restrictions are matched
 * (src/lib/moderation/identity.ts) doesn't change either. Nothing here is
 * asked about an address that is already verified, so no account that works
 * today stops working.
 *
 * It reads the address exactly as it was given: no trimming, no Unicode
 * lowercasing, plain ASCII only. Callers trim what a person typed.
 */

import type { SchoolSystem } from "../iu/campuses";
import {
  enabledSchoolSystems,
  schoolEmailDomains,
  schoolEmailDomainsLabel,
  schoolEmailRejection,
  type SchoolDomainOptions,
  type SchoolEmailRejection,
} from "./school-email-domains";

const MAX_LOCAL = 64;

/** Visible ASCII only: no spaces, controls or look-alike letters. */
const PLAIN_RE = /^[!-~]+$/;

/** Each system's usernames, as its IT pages describe them, at its own domain. */
const RULES: Readonly<Record<SchoolSystem, RegExp>> = Object.freeze({
  iu: /^[a-z][a-z0-9]{2,7}@iu\.edu$/,
  purdue: /^[a-z0-9]+(?:[._-][a-z0-9]+)*@purdue\.edu$/,
});

/** RFC 2142's mailbox names for roles, which belong to a job and not a person. */
export const ROLE_MAILBOXES: readonly string[] = Object.freeze([
  "abuse",
  "ftp",
  "hostmaster",
  "info",
  "marketing",
  "news",
  "noc",
  "postmaster",
  "sales",
  "security",
  "support",
  "usenet",
  "uucp",
  "webmaster",
  "www",
]);

/** RFC 2142, section 6: a list's own admin mailbox. */
const ROLE_SUFFIX = "-request";

/**
 * The system an address may newly join or prove, or null. The Purdue flag is
 * applied here; SCHOOL_EMAIL_DOMAINS is applied by {@link isNewSchoolEmail}.
 */
export function newSchoolEmailSystem(email: string, opts?: SchoolDomainOptions): SchoolSystem | null {
  if (!PLAIN_RE.test(email)) return null;
  // Plain ASCII by now, so this can't turn one letter into another.
  const lower = email.toLowerCase();
  const local = lower.slice(0, lower.indexOf("@"));
  if (local.length > MAX_LOCAL || ROLE_MAILBOXES.includes(local) || local.endsWith(ROLE_SUFFIX)) return null;
  return enabledSchoolSystems(opts).find((system) => RULES[system].test(lower)) ?? null;
}

/**
 * True when a new account, or new school proof, may use this address: the
 * rule above, on a domain the server allows right now. In a browser
 * SCHOOL_EMAIL_DOMAINS is never set, so there it is the rule alone; the
 * server decides.
 */
export function isNewSchoolEmail(email: string, opts?: SchoolDomainOptions): boolean {
  return (
    newSchoolEmailSystem(email, opts) !== null &&
    schoolEmailDomains(opts).includes(email.slice(email.indexOf("@") + 1).toLowerCase())
  );
}

/**
 * Why an address can't make a new account or prove a school, in the words a
 * student reads, or null when it can. A retired IU domain and an address
 * outside both schools keep the sentences `schoolEmailRejection` has always
 * used; anything else gets one sentence that says what to type.
 *
 * `email` is what the person typed, trimmed.
 */
export function newSchoolEmailRejection(
  email: string,
  opts?: SchoolDomainOptions & { context?: "request" | "verify" },
): SchoolEmailRejection | null {
  if (isNewSchoolEmail(email, opts)) return null;
  const known = schoolEmailRejection(email, opts);
  if (known) return known;
  const label = schoolEmailDomainsLabel(opts);
  return {
    code: "address_not_allowed",
    error:
      opts?.context === "verify"
        ? `Vibe can't use that version of the address. Request a new code with your own school email (${label}), exactly as your school gave it to you.`
        : `Use your own school email (${label}), exactly as your school gave it to you, with nothing added.`,
  };
}

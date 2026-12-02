/**
 * What the public pages promise about join first, verify later (Dec 1, 2026).
 * An account made with the quick sign-up (POST /api/auth/start) can use Vibe
 * before it verifies a school email. It signs in with its @username and a
 * random sign-in ID (src/lib/auth/signin-id.ts), and the school email typed
 * there is only a private note (public.typed_school_emails). Only an emailed
 * code verifies an account and gives the verified badge.
 *
 * The Privacy Policy (the text file and the page's TSX), the Community
 * Guidelines, Child Safety, Support and Delete your account pages, the ban
 * notice and the classic landing page say so, and none of them still says
 * that everyone has verified or that sign-up always needs a code. Each block
 * below also reads the code the words describe, so a change to either side
 * fails here until the other side follows.
 *
 * Run with:
 *   node --test src/lib/legal/join-first-policy.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import test from "node:test";

// Lets school-checkin.ts load here: "server-only" becomes an empty module and
// "@/..." points into src (the same hooks as school-checkin.test.ts).
type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("join-first-policy.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";

/** The page's copy: every TSX file the privacy page is built from. */
function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

/** The text between two markers (the end marker may be absent: to the end). */
function between(text: string, start: string, end: string | null, where: string): string {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `${where}: cannot find "${start}"`);
  const to = end === null ? text.length : text.indexOf(end, from + start.length);
  assert.ok(to > from, `${where}: cannot find "${end}" after "${start}"`);
  return plain(text.slice(from, to));
}

// Every public page this change rewrote, read as one line each.
const PUBLIC_PAGES: ReadonlyArray<readonly [string, () => string]> = [
  ["the policy text", () => readRoot(TEXT_FILE)],
  ["the policy page", pageCopy],
  ["Community Guidelines", () => readRoot("src/app/legal/community/page.tsx")],
  ["Child Safety", () => readRoot("src/app/legal/child-safety/page.tsx")],
  ["Support", () => readRoot("src/app/support/page.tsx")],
  ["Delete your account", () => readRoot("src/app/legal/delete-account/page.tsx")],
  ["Terms", () => readRoot("src/app/legal/terms/page.tsx")],
  ["the ban notice", () => readRoot("src/app/account/suspended/page.tsx")],
  ["the classic landing", () => readRoot("src/components/landing/home-landing.tsx")],
  ["the landing", () => readRoot("src/components/landing/system/system-landing.tsx")],
];

// Words that said every account had verified, or that sign-up always sends a
// code. Each one is false since the quick sign-up went live.
const OLD = [
  "Everyone who posts here verified a school email",
  "You need a verified school email to post",
  "to verify an IU or Purdue email address",
  "Without a verified school email",
  "followers with a verified school email",
  "Search finds verified accounts",
  "Not verified a school email yet?",
  "so a new account can't post",
  "You confirm your school email on the way in",
  "only people who have one can join",
  "from the address you signed up with",
  "write from the address you sign in with, so we can find it",
  "both email addresses",
  "Adding it does not change the email you use to sign in",
  "Sign-in is by email and password",
] as const;

test("no public page still says everyone verified, or that sign-up always sends a code", () => {
  for (const [name, read] of PUBLIC_PAGES) {
    const text = plain(read());
    for (const old of OLD) assert.ok(!text.includes(old), `${name} still says "${old}"`);
  }
});

// The new lines, by section. Phrases cross no link and no tag, so the same
// words can be found in the Markdown and in the TSX.
const SECTIONS: ReadonlyArray<{
  name: string;
  md: readonly [string, string | null];
  page: readonly [string, string, string | null];
  says: readonly string[];
}> = [
  {
    name: "the short version",
    md: ["\n## The short version", "\n## Start here"],
    page: ["page-short-version.tsx", "<LegalOL>", "</LegalOL>"],
    says: [
      "A club's followers, verified or not, can also read the posts its owner and officers put on its Board",
      "It does not prove the person is a student, is who they say, or is 18 or older.",
      "You can use Vibe before you verify, and an account that has not verified has no verified badge",
    ],
  },
  {
    name: "section 1",
    md: ["\n## 1. ", "\n## 2. "],
    page: ["sections-1-3.tsx", "<SectionH2 n={1} />", "<SectionH2 n={2} />"],
    says: ["including your email addresses, any school email typed at the quick sign-up, every message"],
  },
  {
    name: "section 2",
    md: ["\n## 2. ", "\n## 3. "],
    page: ["sections-1-3.tsx", "<SectionH2 n={2} />", "<SectionH2 n={3} />"],
    says: [
      "While sign-up is open to everyone, it asks for your IU or Purdue school email, then a username, a password and the checkbox.",
      "Your account is made right away, and we send no code.",
      "It does not verify you.",
      "This is how sign-up works while we let people in one group at a time (a wave).",
      "A link from our access code email and a club link use it too, even while sign-up is open.",
      "that you are 18 or older,",
      "Apart from the test accounts below, only that code verifies an account. Typing a school email at sign-up does not.",
      "An account made with the quick sign-up can use Vibe before it verifies a school email.",
      "Like a verified account, it can post, comment, message, join and follow clubs, read a club's Board as a follower and show up in search.",
      "It cannot open other people's résumés until it verifies",
      "An account made any other way verifies a school email before it can use Vibe.",
    ],
  },
  {
    name: "section 3a",
    md: ["\n### 3a. ", "\n### 3b. "],
    page: ["sections-1-3.tsx", '<SubH3 n="3a" />', '<SubH3 n="3b" />'],
    says: [
      "You can sign in with your @username, which is your public handle, and your password.",
      "An account made with the quick sign-up has no sign-in email.",
      "It looks like an email address, but it is not an inbox, so we cannot reach you through it.",
      "an account with a sign-in ID uses an email it has verified or added instead.",
      "We send a password reset only to the email your account signs in with, never to a school email typed at the quick sign-up.",
      "So an account with a sign-in ID cannot reset its password by email, even after it verifies a school email or adds a personal email.",
      "We keep it as a private note on your account. It is not verified, and it is not the school email above.",
      "When your account is made, we read your school (IU or Purdue) from it.",
      "We never use it to sign you in, reset a password, find an account or stop anyone else from using that address, and two people can type the same one.",
      "It stays until your account is deleted.",
    ],
  },
  {
    name: "section 5b",
    md: ["\n### 5b. ", "\n### 5c. "],
    page: ["sections-4-5-a.tsx", '<SubH3 n="5b" />', '<SubH3 n="5c" />'],
    says: ["Search finds accounts that finished setting up, verified or not, across both universities."],
  },
  {
    // Unchanged on purpose: opening a résumé still needs the check.
    name: "section 5c",
    md: ["\n### 5c. ", "\n### 5d. "],
    page: ["sections-4-5-a.tsx", '<SubH3 n="5c" />', '<SubH3 n="5d" />'],
    says: ["they are signed in with a verified school email;"],
  },
  {
    name: "section 9",
    md: ["\n## 9. ", "\n## 10. "],
    page: ["sections-9-10.tsx", "<SectionH2 n={9} />", "<SectionH2 n={10} />"],
    says: [
      "shows your sign-in and school emails, never a sign-in ID.",
      "your email addresses, any school email typed at the quick sign-up, your profile and your proof of agreement;",
    ],
  },
  {
    name: "section 10",
    md: ["\n## 10. ", "\n## 11. "],
    page: ["sections-9-10.tsx", "<SectionH2 n={10} />", null],
    says: [
      "Sign-in is by email or @username and a password",
      "but never at a school email that was only typed at the quick sign-up.",
    ],
  },
  {
    name: "section 12",
    md: ["\n## 12. ", "\n## 13. "],
    page: ["sections-11-15.tsx", "<SectionH2 n={12} />", "<SectionH2 n={13} />"],
    says: ["A verified school email does not prove age either."],
  },
  {
    name: "section 13",
    md: ["\n## 13. ", "\n## 14. "],
    page: ["sections-11-15.tsx", "<SectionH2 n={13} />", "<SectionH2 n={14} />"],
    says: ["With the quick sign-up there is no email to confirm then, so we record it once, when your account is made."],
  },
];

test("both copies of the Privacy Policy carry each new line, in its own section", () => {
  const md = readRoot(TEXT_FILE);
  for (const s of SECTIONS) {
    const text = between(md, s.md[0], s.md[1], TEXT_FILE);
    const [file, from, to] = s.page;
    const page = between(readRoot(PAGE_DIR + file), from, to, file);
    for (const phrase of s.says) {
      assert.ok(text.includes(phrase), `the text's ${s.name} is missing "${phrase}"`);
      assert.ok(page.includes(phrase), `the page's ${s.name} (${file}) is missing "${phrase}"`);
    }
  }
});

test("both copies say the same about the Board and the email row of the section 5 table", () => {
  for (const [name, copy] of [["text", plain(readRoot(TEXT_FILE))], ["page", plain(pageCopy())]] as const) {
    assert.ok(copy.includes("The club's members. Also its followers, verified or not, unless the club turned that off."), name);
    assert.ok(copy.includes("Its followers, verified or not, read the posts too, not the replies, shown as the club's."), name);
    assert.ok(
      copy.includes("Your sign-in email or sign-in ID, school email, personal email, and any school email typed at the quick sign-up"),
      name,
    );
    assert.ok(copy.includes("Not shown: any email address or sign-in ID, résumés,"), name);
  }
});

/** Every non-test source file under src, as [path, text]. */
function sourceFiles(dir = "src/"): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(new URL(dir, root))) {
    const path = `${dir}${entry}`;
    if (statSync(new URL(path, root)).isDirectory()) out.push(...sourceFiles(`${path}/`));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push([path, readRoot(path)]);
  }
  return out;
}

// 3a: "We never use it to sign you in, reset a password, find an account or
// stop anyone else from using that address ... No other user is shown it. It
// stays until your account is deleted." True while the app only ever writes
// the note, once, when the account is made, the API roles cannot read it, and
// only the account's own deletion removes it. Reading it anywhere, or deleting
// it sooner, changes what 3a must say: change both copies, then this test.
test("the typed school email is only written, kept private and deleted with the account", () => {
  const users = sourceFiles().filter(([, text]) => text.includes("typed_school_emails"));
  assert.deepEqual(
    users.map(([path]) => path),
    ["src/app/api/auth/start/route.ts"],
    "only the quick sign-up route may touch the note (3a)",
  );
  const start = plain(users[0][1]);
  const uses = start.match(/\.from\("typed_school_emails"\)\.\w+\(/g) ?? [];
  assert.deepEqual(uses, ['.from("typed_school_emails").insert('], "the route only inserts the note");

  const migrations = readdirSync(new URL("supabase/migrations/", root)).filter((f) =>
    readRoot(`supabase/migrations/${f}`).includes("typed_school_emails"),
  );
  assert.deepEqual(migrations, ["20261201100000_join_first.sql"], "no later database change reads or deletes the note");
  const sql = plain(readRoot("supabase/migrations/20261201100000_join_first.sql"));
  assert.match(sql, /user_id uuid primary key references public\.users\(id\) on delete cascade/);
  assert.match(sql, /revoke all on public\.typed_school_emails from public, anon, authenticated;/);
});

// 3a: the sign-in ID "is not an inbox". .invalid is a name the internet keeps
// for addresses that can never receive mail (RFC 2606).
test("a sign-in ID can never be an inbox", async () => {
  const path = "../auth/signin-id.ts";
  const { SIGNIN_ID_DOMAIN, isSigninId, shownSignInEmail } = (await import(path)) as typeof import("../auth/signin-id");
  assert.ok(SIGNIN_ID_DOMAIN.endsWith(".invalid"), SIGNIN_ID_DOMAIN);
  const id = `${"a1".repeat(16)}@${SIGNIN_ID_DOMAIN}`;
  assert.equal(isSigninId(id), true);
  assert.equal(shownSignInEmail(id), null, "Settings shows no sign-in ID (section 9)");
  const start = plain(readRoot("src/app/api/auth/start/route.ts"));
  assert.ok(start.includes("@${SIGNIN_ID_DOMAIN}`"), "the quick sign-up makes the account with a sign-in ID");
});

// 3a: "We send a password reset only to the email your account signs in with
// ... So an account with a sign-in ID cannot reset its password by email, even
// after it verifies a school email or adds a personal email." Support says the
// same. True while the reset route makes its link for the typed address only
// and never looks an account up by a confirmed email. When resets by a
// confirmed email ship, change 3a and Support first, then this test.
test("a reset goes only to the address an account signs in with", () => {
  const reset = plain(readRoot("src/app/api/auth/password-reset/route.ts"));
  assert.match(reset, /generateLink\(\{ type: "recovery", email, \}\)/);
  for (const other of ["signin-id-lookup", "findByConfirmedEmail", "typed_school_emails", "SIGNIN_ID_DOMAIN"]) {
    assert.ok(!reset.includes(other), `the reset route now uses ${other}: update 3a's Password bullet and Support`);
  }
  const support = plain(readRoot("src/app/support/page.tsx"));
  assert.ok(support.includes("If you joined without a code, we can't email you a reset link"));
});

// Section 9: "An account that signs in with a personal email or a sign-in ID is
// never checked." The rule itself, with a sign-in ID that has verified a
// school email two years ago and has no personal email.
test("the yearly school check-in never reaches an account with a sign-in ID", async () => {
  process.env.SCHOOL_EMAIL_VERIFY_SECRET ??= "test-secret-of-enough-length";
  const path = "../auth/school-checkin.ts";
  const { checkinStage } = (await import(path)) as typeof import("../auth/school-checkin");
  const now = new Date("2028-01-15T12:00:00Z");
  const old = new Date("2026-01-15T12:00:00Z").toISOString();
  const row = {
    email: `${"b2".repeat(16)}@signin.vibe.invalid`,
    school_verified: true,
    personal_email: null,
    created_at: old,
    school_confirmed_at: old,
    school_checkin_sent_at: null,
    school_grace_ends_at: null,
  };
  assert.equal(checkinStage(row, now), "exempt");
  assert.equal(checkinStage({ ...row, email: "maya.example@iu.edu" }, now), "due", "the same account signing in with a school email is checked");
});

// Section 2 and 5: who can do what. The quick sign-up turns on open_access;
// the Board, search and the people lists accept the check OR open_access;
// résumés still read the check alone (5c).
test("access follows the words: Board and search with or without the check, résumés with it", async () => {
  const start = plain(readRoot("src/app/api/auth/start/route.ts"));
  assert.match(start, /open_access: true/);
  const path = "../auth/open-access.ts";
  const { VIBE_ACCESS_FILTER, hasVibeAccess } = (await import(path)) as typeof import("../auth/open-access");
  assert.equal(hasVibeAccess({ open_access: true, school_verified: false }), true);
  assert.ok(VIBE_ACCESS_FILTER.includes("open_access.eq.true"));
  for (const route of ["src/app/api/search/route.ts", "src/app/api/users/search/route.ts"]) {
    assert.ok(readRoot(route).includes(".or(VIBE_ACCESS_FILTER)"), `${route} finds people with or without the check (5b)`);
  }
  const sql = plain(readRoot("supabase/migrations/20261201100000_join_first.sql"));
  assert.ok(sql.includes("'AND u.school_verified', 'AND (u.school_verified OR u.open_access)'"), "Board followers (5, 5e)");
  const resume = readRoot("src/app/api/resume/[...path]/route.ts");
  assert.ok(resume.includes("school_verified"), "résumés read the check (5c)");
  assert.ok(!/open_access|hasVibeAccess|VIBE_ACCESS_FILTER/.test(resume), "résumés changed: update 5c and section 2 first");
});

// Section 13: "With the quick sign-up there is no email to confirm then, so we
// record it once, when your account is made."
test("the quick sign-up records the agreement when it makes the account", () => {
  const start = plain(readRoot("src/app/api/auth/start/route.ts"));
  assert.match(start, /email_confirm: true/);
  assert.match(start, /\[TERMS_METADATA_KEYS\.version\]: TERMS_VERSION, \[TERMS_METADATA_KEYS\.age\]: true/);
});

test("the other public pages say what the check means, and keep report and emergency help", () => {
  const community = plain(readRoot("src/app/legal/community/page.tsx"));
  for (const phrase of [
    "Vibe is a campus app for people 18 or older.",
    "You can use it before you verify a school email, so not everyone who posts here has verified one.",
    "It doesn't prove who they are, that they're a student, or how old they are.",
    "tell us your @username and what we missed.",
    "How to report",
  ]) {
    assert.ok(community.includes(phrase), `Community Guidelines: ${phrase}`);
  }

  const child = plain(readRoot("src/app/legal/child-safety/page.tsx"));
  for (const phrase of [
    "require you to be 18 or older.",
    "you can post, comment, message and join clubs before you verify it.",
    "A verified school email, a checkbox or a badge does not prove anyone's age.",
    "How to report it",
    "If you think a minor is on Vibe",
    "If a child is in immediate danger",
    "911",
    "report.cybertip.org",
  ]) {
    assert.ok(child.includes(phrase), `Child Safety: ${phrase}`);
  }

  const del = plain(readRoot("src/app/legal/delete-account/page.tsx"));
  for (const phrase of [
    "You don't need a verified school email to delete your account.",
    "A school email you only typed at sign-up is not proof.",
    "Tell us your @username.",
  ]) {
    assert.ok(del.includes(phrase), `Delete your account: ${phrase}`);
  }

  const support = plain(readRoot("src/app/support/page.tsx"));
  assert.ok(support.includes("If it's about your account, tell us your @username."), "Support");

  const ban = plain(readRoot("src/app/account/suspended/page.tsx"));
  assert.ok(ban.includes("if you verified a school email here, it can't be verified on another account."), "ban notice");

  const classic = plain(readRoot("src/components/landing/home-landing.tsx"));
  assert.ok(classic.includes("No code to wait for"), "classic landing");
});

// The four pages above changed with this policy, so each shows the new day.
// Until the release, that is "<SHIP DAY>", and a production build stops on it
// (the same guard as the Privacy Policy's page.tsx).
test("the four rewritten pages share one date, and a production build refuses the placeholder", () => {
  const REAL_DAY =
    /^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/;
  const src = plain(readRoot("src/app/legal/pages-date.ts"));
  const day = /export const LEGAL_PAGES_DATE = "([^"]+)";/.exec(src)?.[1];
  assert.ok(day === "<SHIP DAY>" || (day !== undefined && REAL_DAY.test(day)), `LEGAL_PAGES_DATE "${day}" is not a date`);
  assert.match(src, /if \(process\.env\.VERCEL_ENV === "production" && !REAL_DAY\.test\(LEGAL_PAGES_DATE\)\) \{ throw new Error\(/);
  assert.equal(REAL_DAY.test("<SHIP DAY>"), false);
  for (const page of [
    "src/app/legal/community/page.tsx",
    "src/app/legal/child-safety/page.tsx",
    "src/app/legal/delete-account/page.tsx",
    "src/app/support/page.tsx",
  ]) {
    const text = readRoot(page);
    assert.ok(text.includes("effectiveDate={LEGAL_PAGES_DATE}"), `${page} shows the shared date`);
    assert.ok(/import \{ LEGAL_PAGES_DATE \} from "(?:\.\.\/pages-date|@\/app\/legal\/pages-date)";/.test(text), page);
  }
});

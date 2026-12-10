/**
 * What the public pages promise about join first, verify later (Dec 1, 2026).
 * An account made with the quick sign-up (POST /api/auth/start) can use Vibe
 * before it verifies a school email. It signs in with its @username and a
 * random sign-in ID (src/lib/auth/signin-id.ts), and the school email typed
 * there is only a private note (public.typed_school_emails). Only an emailed
 * code verifies an account and gives it the green "School email confirmed"
 * ring (src/lib/profile/badge-marks.ts). Since Dec 2 the sign-up page draws
 * only the quick start, for access codes and club links too, and a password
 * reset can reach an account with a sign-in ID through an email it confirmed.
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
  // Words from before the sign-up page drew only the quick start, and before
  // a reset could reach an account with a sign-in ID.
  "There are two ways to sign up.",
  "Sign-up with a code.",
  "This is how sign-up works while we let people in one group at a time (a wave).",
  "even after it verifies a school email or adds a personal email",
  "If you joined without a code, we can't email you a reset link",
  "If you joined with a code",
  "any school email you typed when you joined without a code",
  "verified badge",
  // A typed address never blocks a reset; only an account that signs in with
  // the email does. And a confirmed email signs in only an account with a
  // sign-in ID, so Support doesn't promise it to every account.
  "only when no other account holds the same email",
  "Log in with your @username, or with an email you've confirmed on Vibe",
  // Careers off (Dec 9, 2026): no profile button takes a résumé off now.
  "When you take a résumé file off your profile, we try to delete it.",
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
      "You can use Vibe before you verify. Only a verified account shows the green ring that says \"School email confirmed\"",
      // D8 (Dec 10, 2026).
      "To start a club, or to be made a club's owner or officer, you verify first.",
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
      "The sign-up page, which this policy calls the quick sign-up, asks for your IU or Purdue school email, then a username, a password and the checkbox.",
      // Dec 10, 2026 (Franky): the code goes out at sign-up.
      "Your account is made right away, and we email a code to that school email at once.",
      "If you fix the address there, the code goes to the fixed one.",
      "It does not verify you.",
      "While we let people in one group at a time (a wave), sign-up first asks for an access code",
      "Your new account uses the code or the link, never the school email you typed.",
      "Before this version of the policy, sign-up could work another way.",
      "that you are 18 or older,",
      "Apart from the test accounts below, only that code verifies an account. Typing a school email at sign-up does not.",
      "An account made with the quick sign-up can use Vibe before it verifies a school email.",
      "Like a verified account, it can post, comment, message, join and follow clubs, read a club's Board as a follower and show up in search.",
      // Careers off (Dec 9, 2026, src/lib/profile/career-off.ts).
      "Résumés are switched off for now, so no account can open one, verified or not",
      "To start a club, or to be made a club's owner or officer, it verifies first.",
      "An account made any other way verifies a school email before it can use Vibe.",
      "The limits on new accounts and on message requests are the same for every account, verified or not",
    ],
  },
  {
    name: "section 3a",
    md: ["\n### 3a. ", "\n### 3b. "],
    page: ["sections-1-3.tsx", '<SubH3 n="3a" />', '<SubH3 n="3b" />'],
    says: [
      "You can sign in with your @username, which is your public handle, and your password.",
      "An account made with the quick sign-up has no sign-in email.",
      "It looks like an email address, but it is not an inbox, so we cannot reach you through it, and we never send email to it.",
      "an account with a sign-in ID uses an email it has verified or added instead.",
      "A password reset goes to the email your account signs in with.",
      "An account with a sign-in ID has no inbox of its own, so its reset goes to a school email it has verified or a personal email it has added, and the email names its @username.",
      "That works only when no other account signs in with that email.",
      "A reset never goes to a sign-in ID, or to a school email that was only typed at the quick sign-up.",
      "So until an account with a sign-in ID verifies a school email or adds a personal email, it cannot reset its password by email.",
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
    // Careers off (Dec 9, 2026): no one opens a résumé today. The rule for
    // when they come back is unchanged on purpose, and still needs the check.
    name: "section 5c",
    md: ["\n### 5c. ", "\n### 5d. "],
    page: ["sections-4-5-a.tsx", '<SubH3 n="5c" />', '<SubH3 n="5d" />'],
    says: [
      "Résumés are switched off for now. We keep your files and any bars you drew on them, but no one can open them, you included.",
      "If we turn them back on, another person will be able to open your résumé only if all four of these are true:",
      "they are signed in with a verified school email;",
    ],
  },
  {
    // D8 (Dec 10, 2026): the database refuses an unverified owner or officer.
    name: "section 5f",
    md: ["\n### 5f. ", "\n### 5g. "],
    page: ["sections-4-5-c.tsx", '<SubH3 n="5f" />', '<SubH3 n="5g" />'],
    says: [
      "Only the owner makes a member an officer, or takes that back.",
      "Only an account that has verified a school email can be made a club's owner or officer",
    ],
  },
  {
    // Careers off (Dec 9, 2026): the résumé controls are hidden, so section 8
    // sends a student who wants a file gone to the help address instead.
    name: "section 8 (deleting one thing)",
    md: ["\n## 8. ", "\n## 9. "],
    page: ["sections-6-8-delete.tsx", "<strong>Deleting one thing.</strong>", "<strong>What Vibe does not delete yet"],
    says: [
      "Résumés are switched off for now, so your profile has no button to take one off",
      "To have a résumé file deleted, write to",
      "from your sign-in email, and we try to delete it.",
    ],
  },
  {
    name: "section 9",
    md: ["\n## 9. ", "\n## 10. "],
    page: ["sections-9-10.tsx", "<SectionH2 n={9} />", "<SectionH2 n={10} />"],
    says: [
      // Careers off (Dec 9, 2026).
      "hide two parts of it: your bio and your Clubs section.",
      "and résumés are switched off for now and not shown to anyone",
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
    // D8 (Dec 10, 2026): a setup link makes its owner only after the check.
    name: "section 11 (a club setup link)",
    md: ["**A club setup link.**", "**A club's members' link.**"],
    page: ["sections-11-15-waitlist.tsx", "<strong>A club setup link.</strong>", "<strong>A club&apos;s members&apos; link.</strong>"],
    says: [
      "taps \"Make me the owner\" to become the owner of the new club.",
      "An account that has not verified a school email is asked to verify it first",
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
    assert.ok(copy.includes("Its followers, verified or not, read the posts too, not the replies."), name);
    // Dec 7, 2026: a Board post shows as the club's to everyone but its writer, members included.
    assert.ok(copy.includes("each post is shown as the club's, not as the person who wrote it, to everyone but its writer"), name);
    assert.ok(
      copy.includes("Your sign-in email or sign-in ID, school email, personal email, and any school email typed at the quick sign-up"),
      name,
    );
    assert.ok(copy.includes("Not shown: any email address or sign-in ID, résumés,"), name);
    // Careers off (Dec 9, 2026): 5a and 3b say the career parts are kept, not shown.
    assert.ok(copy.includes('Experience, skills and "Working on" are switched off for now: we keep them, but they are not shown to anyone, you included.'), name);
    assert.ok(copy.includes('your experience, skills and "Working on". These are switched off for now: we keep them, but they are not shown to anyone'), name);
    assert.ok(!copy.includes("hide six parts"), name);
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
// only the account's own deletion removes it. A later database file may name
// the table in one place only: its pre-flight check that the join-first file
// is applied (to_regclass), which reads no row. Reading it anywhere, or
// deleting it sooner, changes what 3a must say: change both copies, then this
// test.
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

  const migrations = readdirSync(new URL("supabase/migrations/", root))
    .filter((f) => f.endsWith(".sql"))
    .filter((f) => readRoot(`supabase/migrations/${f}`).includes("typed_school_emails"));
  assert.equal(migrations[0], "20261201100000_join_first.sql", "the join-first file makes the note");
  const sql = plain(readRoot("supabase/migrations/20261201100000_join_first.sql"));
  assert.match(sql, /user_id uuid primary key references public\.users\(id\) on delete cascade/);
  assert.match(sql, /revoke all on public\.typed_school_emails from public, anon, authenticated;/);
  for (const later of migrations.slice(1)) {
    const text = readRoot(`supabase/migrations/${later}`);
    const all = text.match(/typed_school_emails/g) ?? [];
    const checks = text.match(/to_regclass\('public\.typed_school_emails'\) is null/g) ?? [];
    assert.ok(all.length > 0 && all.length === checks.length, `${later} does more with the note than check it exists: update 3a`);
  }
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

// 3a: "A password reset goes to the email your account signs in with. An
// account with a sign-in ID has no inbox of its own, so its reset goes to a
// school email it has verified or a personal email it has added, and the email
// names its @username. That works only when no other account signs in with
// that email. A reset never goes to a sign-in ID, or to a school email that was
// only typed at the quick sign-up." Section 4 adds that such an account is never
// sent the sign-in note, and Support says how to ask. The lookup is run here
// on a stand-in database, so this follows what it does, not how it is spelled.

type LookupRow = {
  id: string;
  email: string | null;
  handle?: string | null;
  school_email?: string | null;
  school_verified?: boolean;
  personal_email?: string | null;
  personal_email_verified_at?: string | null;
};

/** A stand-in for the service client: exact-match reads on `users` only, and a note of every table asked for. */
function standInAdmin(rows: LookupRow[], tables: string[]) {
  return {
    from(table: string) {
      tables.push(table);
      const keep: Array<(r: LookupRow) => boolean> = [];
      const result = (n: number) => ({ data: rows.filter((r) => keep.every((k) => k(r))).slice(0, n), error: null });
      const q = {
        select: () => q,
        eq(col: keyof LookupRow, value: unknown) {
          keep.push((r) => r[col] === value);
          return q;
        },
        not(col: keyof LookupRow, op: string, value: unknown) {
          assert.equal(op, "is");
          assert.equal(value, null);
          keep.push((r) => r[col] !== null && r[col] !== undefined);
          return q;
        },
        limit: (n: number) => Promise.resolve(result(n)),
        maybeSingle: () => Promise.resolve({ data: result(1).data[0] ?? null, error: null }),
      };
      return q;
    },
    // Does another account sign in with this email (20261202130000)? Each row's email is the one it signs in with.
    rpc(name: string, args: { p_address: string; p_account: string }) {
      assert.equal(name, "other_account_signs_in_with");
      return Promise.resolve({ data: rows.some((r) => r.email === args.p_address && r.id !== args.p_account), error: null });
    },
  };
}

test("a reset finds an account with a sign-in ID only by an email it confirmed, and only when no one else holds it", async () => {
  const path = "../auth/signin-id-lookup.ts";
  const { findByConfirmedEmail, usernameOf } = (await import(path)) as typeof import("../auth/signin-id-lookup");
  const id = (n: string) => `${n.repeat(16)}@signin.vibe.invalid`;
  const find = async (rows: LookupRow[], typed: string) => {
    const tables: string[] = [];
    const admin = standInAdmin(rows, tables) as unknown as Parameters<typeof findByConfirmedEmail>[0];
    const found = await findByConfirmedEmail(admin, typed);
    assert.ok(tables.every((t) => t === "users"), `the lookup read ${tables.join(", ")}: only users may be read (3a)`);
    return found;
  };
  const school = { id: "u-school", email: id("a1"), school_email: "kmaya@iu.edu", school_verified: true };
  assert.deepEqual(await find([school], " KMaya@IU.edu "), { id: "u-school", email: id("a1"), address: "kmaya@iu.edu" });
  // Only typed, never confirmed: nothing is found.
  assert.equal(await find([{ ...school, school_verified: false }], "kmaya@iu.edu"), null);
  const personal = { id: "u-personal", email: id("b2"), personal_email: "kmaya@example.com", personal_email_verified_at: "2026-12-01T00:00:00Z" };
  assert.equal((await find([personal], "kmaya@example.com"))?.id, "u-personal");
  assert.equal(await find([{ ...personal, personal_email_verified_at: null }], "kmaya@example.com"), null);
  // An account that signs in with an email keeps the usual reset: not found here.
  assert.equal(await find([{ ...school, email: "kmaya@iu.edu" }], "kmaya@iu.edu"), null);
  // Two accounts hold the same email: no reset goes by this path.
  assert.equal(await find([school, { id: "u-other", email: "other@example.com", personal_email: "kmaya@iu.edu", personal_email_verified_at: "2026-12-01T00:00:00Z" }], "kmaya@iu.edu"), null);
  // The reset email names the @username.
  const named = standInAdmin([{ id: "u-school", email: id("a1"), handle: "kmaya_23" }], []) as unknown as Parameters<typeof usernameOf>[0];
  assert.equal(await usernameOf(named, "u-school"), "kmaya_23");
});

// 3a, Personal email: "On an account with a sign-in ID and no verified school
// email, removing it leaves no way to reset the password by email." Removing
// it in Settings clears the address and its confirmation together, and the
// reset only looks at confirmed addresses.
test("removing the only confirmed email of an account with a sign-in ID leaves no reset by email", async () => {
  const route = plain(readRoot("src/app/api/me/personal-email/route.ts"));
  const remove = route.slice(route.indexOf("export async function DELETE("));
  assert.ok(
    remove.includes(".update({ personal_email: null, personal_email_verified_at: null })"),
    "Settings' Remove clears the personal email and its confirmation (3a)",
  );
  const path = "../auth/signin-id-lookup.ts";
  const { findByConfirmedEmail } = (await import(path)) as typeof import("../auth/signin-id-lookup");
  const find = (rows: LookupRow[], typed: string) =>
    findByConfirmedEmail(standInAdmin(rows, []) as unknown as Parameters<typeof findByConfirmedEmail>[0], typed);
  const account = {
    id: "u-quick",
    email: `${"e5".repeat(16)}@signin.vibe.invalid`,
    school_email: "kmaya@iu.edu",
    school_verified: false,
    personal_email: "kmaya@example.com",
    personal_email_verified_at: "2026-12-01T00:00:00Z",
  };
  assert.equal((await find([account], "kmaya@example.com"))?.id, "u-quick", "before: the reset reaches the personal email");
  const removed = { ...account, personal_email: null, personal_email_verified_at: null };
  for (const typed of ["kmaya@example.com", "kmaya@iu.edu"]) {
    assert.equal(await find([removed], typed), null, `after: no reset reaches ${typed}`);
  }
  // With a verified school email left, that one still gets the reset.
  assert.equal((await find([{ ...removed, school_verified: true }], "kmaya@iu.edu"))?.id, "u-quick");
});

test("the reset route sends nothing to a sign-in ID, and the reset for one goes to the email that found it", async () => {
  const reset = plain(readRoot("src/app/api/auth/password-reset/route.ts"));
  const after = reset.slice(reset.indexOf("after(async () => {"));
  // A typed sign-in ID stops before anything is looked up or sent.
  assert.ok(after.indexOf("if (atSigninIdDomain(email)) return;") >= 0, "a typed sign-in ID gets nothing");
  assert.ok(after.indexOf("if (atSigninIdDomain(email)) return;") < after.indexOf("findByConfirmedEmail("));
  // The confirmed email is asked first, and its reset goes to that inbox.
  assert.ok(after.indexOf("findByConfirmedEmail(admin, email)") < after.indexOf('generateLink({ type: "recovery", email, })'));
  assert.match(reset, /await sendPasswordResetEmail\(account\.address, resetPageUrl\(hashedToken\), account\.id, await usernameOf\(admin, account\.id\)\);/);
  assert.ok(!reset.includes("typed_school_emails"), "the reset route never reads the typed note (3a)");
  // Every send stops at a sign-in ID, whoever calls it.
  const guardPath = "../email/recipient-guard.ts";
  const { namesSigninId } = (await import(guardPath)) as typeof import("../email/recipient-guard");
  assert.equal(namesSigninId(`${"c3".repeat(16)}@signin.vibe.invalid`), true);
  assert.equal(namesSigninId(["kmaya@iu.edu", ` Name <${"c3".repeat(16)}@SIGNIN.vibe.invalid.> `]), true);
  assert.equal(namesSigninId("kmaya@iu.edu"), false);
  for (const sender of ["src/lib/email/send-log-core.ts", "src/lib/email/resend-fetch.ts"]) {
    assert.ok(readRoot(sender).includes("namesSigninId("), `${sender} asks the guard first`);
  }
  // Section 4: no sign-in note names a sign-in ID.
  const hintPath = "../auth/signin-hint.ts";
  const { maskSignInEmail } = (await import(hintPath)) as typeof import("../auth/signin-hint");
  assert.equal(maskSignInEmail(`${"d4".repeat(16)}@signin.vibe.invalid`), null);

  const support = plain(readRoot("src/app/support/page.tsx"));
  // Support's log-in line is the login page's own (src/app/auth/login/page.tsx).
  const login = plain(readRoot("src/app/auth/login/page.tsx")).replace(/<\/?strong>/g, "");
  assert.ok(login.includes("Log in with your @username or your email."), "the login page's lead line changed: update Support");
  // Support's second sentence is the hint under the login page's first box.
  assert.ok(
    login.includes("Joined with a username? Use it, or an email you've confirmed in Settings."),
    "the login page's hint under the first box changed: update Support",
  );
  for (const old of [
    "Log in with your @username and your password. If your account signs in with an email, you can use that instead.",
  ]) {
    assert.ok(!support.includes(old), `Support still says "${old}"`);
  }
  for (const phrase of [
    // The @username signs in every account. An account that joined with a
    // username also signs in with an email it confirmed; an older account
    // signs in with its own email (3a).
    "Log in with your @username or your email. Joined with a username? Use it, or an email you've confirmed in Settings.",
    "and type the email you sign in with, or one you've confirmed on Vibe.",
    // A confirmed email that doesn't sign in gets the note in section 4.
    "We'll email you a link to set a new one, or tell you which email to use.",
    "If you joined with a username and haven't confirmed an email yet, we can't email you a reset link",
  ]) {
    assert.ok(support.includes(phrase), `Support: ${phrase}`);
  }
  const copies = [plain(readRoot(TEXT_FILE)), plain(pageCopy())];
  for (const copy of copies) {
    assert.ok(copy.includes("An account with a sign-in ID is never sent it: its reset goes to that email instead"), "section 4");
  }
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
// résumés still read the check alone (5c), behind the careers-off 404.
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
  // Careers off: the route refuses everyone before it reads anything, as 5c
  // and section 2 now say. Turning careers back on changes those words first.
  const off = plain(readRoot("src/lib/profile/career-off.ts"));
  assert.ok(off.includes("export const CAREERS_OFF: boolean = true;"), "careers back on: update 2, 3b, 5a, 5c, the section 5 table and 9 first");
  const get = resume.indexOf("export async function GET(");
  const refuse = resume.indexOf("if (CAREERS_OFF) {", get);
  assert.ok(get > 0 && refuse > get && refuse < resume.indexOf("await ctx.params", get), "the careers-off 404 comes first");
});

// Section 2, D8 (Franky, Dec 6, 2026; built Dec 10): "To start a club, or to
// be made a club's owner or officer, it verifies first." 5f and the setup
// link in section 11 say the same. Only the emailed-code check counts, never
// join first (open_access). The database refuses the grant itself (the
// trigger in 20261210150000, which the founders' tools obey too), and the
// three ways in refuse first with 403 and the code the screens know, and turn
// the trigger's refusal into the same answer. Only the caller's own email
// gets the button to confirm it.
test("owners and officers verify first: starting a club, a setup link and being made an officer", async () => {
  const path = "../orgs/officer-school-email.ts";
  const rule = (await import(path)) as typeof import("../orgs/officer-school-email");
  assert.equal(rule.isSchoolEmailConfirmed({ school_verified: true, open_access: true } as { school_verified: unknown }), true);
  assert.equal(rule.isSchoolEmailConfirmed({ school_verified: false, open_access: true } as { school_verified: unknown }), false, "join first is not enough");
  assert.equal(rule.isSchoolEmailConfirmed(null), false);
  assert.equal(rule.isSchoolEmailConfirmed({ school_verified: "true" }), false, "only a real true");
  // "owner or officer": the owner and every officer. A plain member is not
  // gated, so joining, following, RSVPs and check-ins stay join first.
  assert.equal(rule.isOfficerRole("owner"), true);
  assert.equal(rule.isOfficerRole("admin"), true, "an officer is an admin row");
  assert.equal(rule.isOfficerRole("member"), false, "joining a club needs no check");

  const self = rule.selfRefusalBody("/campus");
  assert.equal(self.code, "school_email_required");
  assert.equal(self.error, "Confirm your school email to run a club. We'll send a code to your school email.");
  assert.equal(self.link, "Confirm my school email");
  assert.match(self.href ?? "", /^\/auth\/school-email/);
  const other = rule.otherRefusalBody("maya_example");
  assert.equal(other.href, undefined, "the owner can't confirm someone else's email");
  assert.equal(other.error, "@maya_example needs to confirm their school email before they can be an officer.");
  assert.equal(rule.OFFICER_EMAIL_STATUS, 403);

  // The database is the boundary: a trigger on org_members, with the marker
  // the routes look for.
  const migration = plain(readRoot("supabase/migrations/20261210150000_officer_school_email.sql"));
  assert.ok(migration.includes(rule.OFFICER_DB_MARKER), "the trigger raises the marker the routes read");
  assert.match(migration, /before insert or update of role\b[^;]{0,60}? on public\.org_members/i);
  assert.match(migration, /school_verified/);

  const routes = {
    start: plain(readRoot("src/app/api/orgs/route.ts")),
    setup: plain(readRoot("src/app/api/club-links/redeem/route.ts")),
    officer: plain(readRoot("src/app/api/orgs/[slug]/members/[userId]/route.ts")),
  };
  const body = { start: "selfRefusalBody()", setup: "selfRefusalBody()", officer: "otherRefusalBody(" } as const;
  for (const [name, src] of Object.entries(routes)) {
    const k = name as keyof typeof body;
    assert.ok(src.includes('from "@/lib/orgs/officer-school-email"'), `${name} uses the shared words and check`);
    assert.ok(src.includes("school_verified"), `${name} reads the check before it writes`);
    // Twice: once before the write, once for the database's own refusal.
    const answers = src.split(`${body[k]}`).length - 1;
    assert.ok(answers >= 2 && src.includes("{ status: OFFICER_EMAIL_STATUS }"), `${name} refuses first and turns the database's refusal into the same answer`);
    assert.ok(!src.includes("schoolConfirmRefusal("), `${name} no longer answers with the old 409`);
  }
  assert.ok(routes.start.includes("isOfficerEmailDbError") && routes.officer.includes("isOfficerEmailDbError"), "the two direct writes read the trigger's marker");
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

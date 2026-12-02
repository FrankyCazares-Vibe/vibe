/**
 * The Privacy Policy describes what the first email confirmation does to an
 * account (the pre-registration fix: supabase/migrations/
 * 20261022100000_password_needed_column.sql and
 * 20261022110000_first_confirm_drops_password.sql). At the first confirmation
 * the database removes a password, the starter name and the Terms tick chosen
 * before the inbox was proven, notes the time in users.password_needed_at,
 * and the tick is recorded again with the source 'confirm'. The policy lives
 * twice, as the text file and as the page's TSX, and the two must say the
 * same thing: the change ships with its policy lines the same day (any
 * change to what Vibe collects or shows changes the policy the same day).
 * Section 4's list of emails (Supabase's Reset password, Magic link and
 * Change email address notices) is pinned in
 * src/lib/auth/notice-templates.test.ts instead: those lines go with the
 * dashboard templates, not with the database change.
 *
 * Run with:
 *   node --test src/lib/legal/first-confirm-policy.test.ts
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");
// Line breaks in the TSX and the text file fall mid-sentence; fold them away.
const oneLine = (s: string) => s.replace(/\s+/g, " ");

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";
const MIGRATION_A = "supabase/migrations/20261022100000_password_needed_column.sql";
const MIGRATION_B = "supabase/migrations/20261022110000_first_confirm_drops_password.sql";
// A real effective date, with the month names check/checks.mjs and page.tsx's
// production guard use.
const REAL_DAY =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}$/;

/** The page's copy: every TSX file the privacy page is built from. */
function pageCopy(): string {
  return readdirSync(new URL(PAGE_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .sort()
    .map((f) => readRoot(PAGE_DIR + f))
    .join("\n");
}

// Apostrophe-free on purpose: the TSX writes ' as &apos; and the text file
// writes it plainly, so a phrase with one could never match both. No phrase
// crosses a link either (the TSX wraps "section N" in <Sec> and "Terms" in
// <PageLink>).
// Each path, as built: the sign-up page draws only the quick start now, so
// the emailed sign-up code belongs to accounts made the older way. The Log in
// code box sets the password typed there again right after the code; every
// other confirmation meets the "Choose your password" screen; and both then
// meet /auth/terms, which asks for the tick again (Log in records none).
// Nov 30, 2026: that older sign-up was school email only, so typing its code
// is always both steps. Accounts that sign in another way keep a school step.
const SECTION_2 = [
  "It asked for your school email and a password, and we emailed a code to that email.",
  "Typing it confirms the account and verifies the school email in one step, and the account signs in with that email.",
  "they verify a school email in a step of its own, with its own code.",
  "The password that works is the one chosen by the person who types the code, so confirming removes any password set for your address before then.",
  "If you type the code at Log in, where you just typed your password, Vibe sets that password again at once.",
  "If you confirm anywhere else, Vibe asks you to choose a password.",
  "Vibe also asks you to check the box again.",
  "You then set up a profile.",
] as const;
// password_needed_at is cleared only by accept-terms once a password exists.
const SECTION_3A = [
  "When confirming your email removes a password, we note the time until you have chosen one and accepted the Terms.",
] as const;
// terms_acceptances.source: signup, confirm, interstitial (in that order here).
const SECTION_13 = [
  "and we record it again once you confirm your email, because only then do we know the box was checked by the person who reads that inbox",
  "and whether you accepted at sign-up, after confirming your email or on a later screen.",
] as const;
// The words these lines replaced.
const OLD = [
  "in one step, and you then set up a profile",
  "a password set for your address before you confirmed it stops working",
  "If your account is confirmed before it has a password",
  "and which screen you accepted on",
  // Words from before sign-up was school email only.
  "Sign-up asks for your school email, a password",
  "another one you can open right away",
  "If it is another email, typing the code",
  "addresses that can sign up without an access code",
  // Words from before the sign-up page drew only the quick start.
  "Sign-up asks for your IU or Purdue school email, a password and the checkbox.",
  "(the sign-up page or Log in)",
  "Unless you confirm on the sign-up page",
] as const;

/** The text between two markers, folded onto one line. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: cannot find "${start}" then "${end}"`);
  return oneLine(text.slice(from, to));
}

const COPIES: ReadonlyArray<readonly [string, () => string]> = [
  [TEXT_FILE, () => readRoot(TEXT_FILE)],
  [`${PAGE_DIR}*.tsx`, pageCopy],
];

for (const [name, read] of COPIES) {
  test(`${name} carries every first-confirmation line`, () => {
    const text = oneLine(read());
    for (const phrase of [...SECTION_2, ...SECTION_3A, ...SECTION_13]) {
      assert.ok(text.includes(phrase), `${name} is missing "${phrase}"`);
    }
  });

  test(`${name}: the old sign-up wording is gone`, () => {
    const text = oneLine(read());
    for (const old of OLD) assert.ok(!text.includes(old), `${name} still says "${old}"`);
  });
}

test("the text file puts each line in its own section", () => {
  const md = readRoot(TEXT_FILE);
  const s2 = between(md, "\n## 2. ", "\n## 3. ", TEXT_FILE);
  const s3a = between(md, "\n### 3a. ", "\n### 3b. ", TEXT_FILE);
  const s13 = between(md, "\n## 13. ", "\n## 14. ", TEXT_FILE);
  for (const p of SECTION_2) assert.ok(s2.includes(p), `section 2 is missing "${p}"`);
  for (const p of SECTION_3A) assert.ok(s3a.includes(p), `section 3a is missing "${p}"`);
  for (const p of SECTION_13) assert.ok(s13.includes(p), `section 13 is missing "${p}"`);
  // The 3a line belongs to the Password bullet, not another one.
  const bullet = /^- \*\*Password\.\*\*.*$/m.exec(md)?.[0] ?? "";
  assert.ok(bullet.includes(SECTION_3A[0]), "the Password bullet does not carry the 3a line");
});

test("the page puts each line in its own section", () => {
  const s1to3 = readRoot(`${PAGE_DIR}sections-1-3.tsx`);
  const s11to15 = readRoot(`${PAGE_DIR}sections-11-15.tsx`);
  const s2 = between(s1to3, "<SectionH2 n={2} />", "<SectionH2 n={3} />", "sections-1-3.tsx");
  const s3a = between(s1to3, '<SubH3 n="3a" />', '<SubH3 n="3b" />', "sections-1-3.tsx");
  const s13 = between(s11to15, "<SectionH2 n={13} />", "<SectionH2 n={14} />", "sections-11-15.tsx");
  for (const p of SECTION_2) assert.ok(s2.includes(p), `section 2 is missing "${p}"`);
  for (const p of SECTION_3A) assert.ok(s3a.includes(p), `section 3a is missing "${p}"`);
  for (const p of SECTION_13) assert.ok(s13.includes(p), `section 13 is missing "${p}"`);
  const bullet = /<strong>Password\.<\/strong>[^<]*<\/li>/.exec(s3a)?.[0] ?? "";
  assert.ok(bullet.includes(SECTION_3A[0]), "the Password bullet does not carry the 3a line");
});

test("the lines match what the two migrations store", () => {
  // 3a's "we note the time": the one new column, a time and nothing else.
  const a = oneLine(readRoot(MIGRATION_A));
  assert.match(a, /alter table public\.users add column password_needed_at timestamptz;/);
  // 13's "we record it again ... after confirming your email": the new source.
  assert.match(a, /check \(source in \('signup', 'interstitial', 'confirm'\)\)/);
  // The starter name goes back to the policy's own default ("Member", 3a).
  const b = oneLine(readRoot(MIGRATION_B));
  assert.match(b, /set password_needed_at = now\(\), name = 'Member',/);
  assert.ok(oneLine(readRoot(TEXT_FILE)).includes("starts with the name \"Member\""));
});

test("the page and the text file carry the same effective date", () => {
  // Until the production database change ships both read <SHIP DAY>; on that
  // day (the day Migration B goes live) the real date goes in both places.
  const page = /const EFFECTIVE_DATE = "([^"]+)";/.exec(readRoot(`${PAGE_DIR}page.tsx`))?.[1];
  const text = /^Effective (.+)$/m.exec(readRoot(TEXT_FILE))?.[1]?.trim();
  assert.ok(page, "page.tsx has no EFFECTIVE_DATE");
  assert.equal(text, page);
  assert.ok(page === "<SHIP DAY>" || REAL_DAY.test(page), `EFFECTIVE_DATE "${page}" is not a date`);
});

// The new address rule (new-school-email.ts) and who can be on the allowlist
// (signup_allowlist's reasons: review, founder, manual). Phrases with no
// apostrophe and no link, as above.
test("the policy says what the address rule does, and no more, in both copies", () => {
  for (const [name, copy] of [["text", oneLine(readRoot(TEXT_FILE))], ["page", oneLine(pageCopy())]] as const) {
    for (const phrase of [
      "For a new address, we also check the part before the @. It has to be in the form each school uses for its usernames.",
      "We also refuse some shared addresses, such as info@.",
    ]) {
      assert.ok(copy.includes(phrase), `${name}: ${phrase}`);
    }
    // It isn't every shared address, and older verified ones aren't checked again.
    assert.ok(!copy.includes("so we refuse added tags and shared addresses"), name);
  }
});

// 3a's Personal email bullet, whole. The yearly check-in is skipped while the
// address is there (school-checkin.ts) and can come back once it's removed, so
// the bullet says "while". It never changes the sign-in email. On an account
// with a sign-in ID it is one more way to sign in (POST
// /api/auth/username-login) and a place a reset can go (findByConfirmedEmail in
// signin-id-lookup.ts, used by the password reset route), and the bullet says
// only that, so it doesn't say or suggest it keeps the account. Removing it
// from such an account with no verified school email leaves no reset by email
// (join-first-policy.test.ts runs that). The section it points at is looked up,
// not typed here: the checker only compares the copies, so a wrong number in
// both would pass it.
test("section 3a says what a personal email changes, and promises nothing more, in both copies", () => {
  const md = readRoot(TEXT_FILE);
  const checkin = md.indexOf("\n**The yearly school check-in.** ");
  assert.ok(checkin > 0, "the text explains the yearly check-in");
  const section = [...md.slice(0, checkin).matchAll(/^## (\d+)\. /gm)].at(-1)?.[1];
  const s9to10 = readRoot(`${PAGE_DIR}sections-9-10.tsx`);
  const before = s9to10.slice(0, s9to10.indexOf("<strong>The yearly school check-in.</strong>"));
  assert.equal([...before.matchAll(/<SectionH2 n=\{(\d+)\} \/>/g)].at(-1)?.[1], section, "the same section on the page");
  const PERSONAL =
    "Personal email. Optional. After sign-up you can add a personal email. " +
    `While it is on your account, we skip the yearly school check-in (section ${section}). ` +
    "Adding it does not change your sign-in email. " +
    "On an account with a sign-in ID, it becomes one more way to sign in, and a password reset can go to it (above). " +
    "We email it a code first, and store it once you type the code. " +
    "It is shown to you in Settings, where you can remove it. " +
    "On an account with a sign-in ID and no verified school email, removing it leaves no way to reset the password by email. " +
    "No other user is shown it.";
  const s3a = between(readRoot(`${PAGE_DIR}sections-1-3.tsx`), '<SubH3 n="3a" />', '<SubH3 n="3b" />', "sections-1-3.tsx");
  const text = /^- (\*\*Personal email\.\*\*.*)$/m.exec(md)?.[1] ?? "";
  const page = /<strong>Personal email\.<\/strong>.*?(?=<\/li>)/.exec(s3a)?.[0] ?? "";
  assert.equal(text.replaceAll("**", ""), PERSONAL, "text");
  assert.equal(oneLine(page.replace(/<[^>]+>/g, "")).trim(), PERSONAL, "page");
  assert.ok(page.includes(`<Sec to="${section}">section ${section}</Sec>`), `the page links section ${section}`);
  for (const [name, copy] of [["text", oneLine(md)], ["page", oneLine(pageCopy())]] as const) {
    assert.doesNotMatch(copy, /stays yours|keeps? your account/i, name);
  }
});

// Section 9's half of 3a's "while". Signing in with a personal email or a
// sign-in ID always skips the check-in (school-checkin.ts reads only an account
// whose sign-in email is a school email). One added later can be removed, and
// then the check-in can come back (school-checkin.test.ts checks both).
test("section 9 says the check-in is skipped only while an added personal email is there, in both copies", () => {
  const SAYS =
    "An account that signs in with a personal email or a sign-in ID is never checked. " +
    "One with a personal email added isn't checked while that email is on it.";
  const text = /\n(\*\*The yearly school check-in\.\*\* .*)\n/.exec(readRoot(TEXT_FILE))?.[1] ?? "";
  const page = /<strong>The yearly school check-in\.<\/strong>.*?(?=<\/LegalP>)/.exec(oneLine(readRoot(`${PAGE_DIR}sections-9-10.tsx`)))?.[0] ?? "";
  assert.ok(text.endsWith(SAYS), "text");
  assert.ok(page.replaceAll("&apos;", "'").trim().endsWith(SAYS), "page");
  for (const [name, copy] of [["text", oneLine(readRoot(TEXT_FILE))], ["page", oneLine(pageCopy())]] as const) {
    assert.doesNotMatch(copy, /or has added one, is never checked/, name);
  }
});

test("everywhere that says who is on the allowlist says the same", () => {
  const WHO = "review and team accounts, and any exception a founder approves";
  for (const [name, copy, times] of [
    ["the policy text", oneLine(readRoot(TEXT_FILE)), 2],
    ["the policy page", oneLine(pageCopy()), 2],
    ["the delete-account page", oneLine(readRoot("src/app/legal/delete-account/page.tsx")), 1],
    ["ARCHITECTURE.md", oneLine(readRoot("ARCHITECTURE.md")), 2],
  ] as const) {
    assert.equal(copy.split(WHO).length - 1, times, name);
    assert.doesNotMatch(copy, /for review and team accounts|\(review and team accounts\)/, name);
  }
});

// Section 2's "Accounts made the older way": no page draws the code form now
// (the sign-up page and the club link page draw the quick start), and Log in
// still takes a code and sets the password typed there again. If a page draws
// the old form again, section 2 must describe it as a way to sign up today.
test("only accounts made the older way meet the emailed sign-up code", () => {
  for (const page of ["src/app/auth/signup/page.tsx", "src/app/c/[code]/page.tsx"]) {
    const src = readRoot(page);
    assert.match(src, /import \{ QuickStart \} from "[^"]*quick-start";/, page);
    assert.ok(!/from "[^"]*signup-form"/.test(src), `${page} draws the old form again: rewrite section 2`);
  }
  const login = oneLine(readRoot("src/app/auth/login/page.tsx"));
  assert.ok(login.includes("<ConfirmCodeForm"), "Log in takes the code");
  assert.ok(login.includes("auth.updateUser({ password: pw })"), "Log in sets the typed password again");
});

/**
 * What the Privacy Policy promises about "What are you into?" and club kinds
 * (Dec 10, 2026), in both copies: the page's TSX and the text file.
 *
 * - 3b lists the private answers: what you are here for and the kinds of
 *   clubs you picked (users.looking_for, users.interest_kinds);
 * - 4 says For you and suggestions use your clubs, follows, campus, major and
 *   the kinds you picked, and that only you see "fits a kind you picked";
 * - 5a says a club's one or two kinds are public, and the answers are not;
 * - 5g lists the answers as only yours;
 * - 10's "one more gap" names both places a taken school email is told:
 *   the "verify your campus" step and the last step of setting up;
 * - 2 says verifying happens at the last step of setting up, skippable, or
 *   later in Settings (the onboarding school email step), not "open Settings
 *   later";
 * - the date at the top is the policy's latest day (December 21, 2026 since
 *   it covers friends going, attendance per member and club post views) in
 *   both copies.
 *
 * Each block also reads the code the words describe where it exists, so a
 * change to either side fails here until the other follows.
 *
 * Run with:
 *   node --test src/lib/legal/interests-policy.test.ts
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

const PRIVACY_DIR = "src/app/legal/privacy/";
const tsx = plain(
  readdirSync(new URL(PRIVACY_DIR, root))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => read(PRIVACY_DIR + f))
    .join("\n"),
);
const md = plain(read("handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md"));
const COPIES: [string, string][] = [
  ["page", tsx],
  ["text", md],
];

test("the date at the top is December 21, 2026 in both copies", () => {
  assert.match(read(PRIVACY_DIR + "page.tsx"), /const EFFECTIVE_DATE = "December 21, 2026";/);
  assert.equal(read("handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md").split("\n")[2], "Effective December 21, 2026");
});

test("3b and 5g list the 'What are you into?' answers as private", () => {
  for (const [name, text] of COPIES) {
    assert.ok(
      text.includes(
        'your answers to "What are you into?", asked when you set up or on your campus page: what you are here for, and the kinds of clubs you picked (such as Sports & fitness). Only you can see them (section 5g), and you can change them in Settings.',
      ),
      `${name}: 3b`,
    );
    assert.ok(
      text.includes(
        'your redaction bars, your list of hidden profile parts and your "What are you into?" answers (what you are here for and the kinds of clubs you picked).',
      ),
      `${name}: 5g`,
    );
    assert.ok(!/"What are you here for\?" answers/.test(text), `${name}: the old 3b line is gone`);
  }
});

test("4 says For you and suggestions use the kinds you picked, and only you see the reason", () => {
  for (const [name, text] of COPIES) {
    assert.ok(
      text.includes(
        "That includes For you and the people, clubs and events we suggest to you. These are based on your clubs, who and what you follow, your campus, your major and the kinds of clubs you picked. A suggestion can say it fits a kind you picked. Only you see that.",
      ),
      name,
    );
    assert.ok(!text.includes("based on who you follow, your campus and your major"), `${name}: old line gone`);
  }
});

test("5a: a club's kinds are public, a person's answers are not", () => {
  for (const [name, text] of COPIES) {
    assert.ok(text.includes("Club pages: name, the one or two kinds the club picked (such as Greek life), description,"), name);
    assert.ok(text.includes('Not shown: any email address or sign-in ID, résumés, your "What are you into?" answers,'), name);
  }
});

test("2: verifying is the last step of setting up, skippable, or later in Settings", () => {
  for (const [name, text] of COPIES) {
    assert.ok(
      text.includes(
        "To verify, type that code at the last step of setting up, or type your school email there and we email a code to it. You can skip that step and verify later in Settings.",
      ),
      name,
    );
    // Dec 10, 2026 (Franky): the code goes out at sign-up, so "we send no code" is gone.
    assert.ok(!text.includes("we send no code"), `${name}: sign-up sends the code now`);
    assert.ok(!text.includes("To verify, open Settings later"), `${name}: old line gone`);
  }
});

test("10's one more gap names both places that say a school email is taken", () => {
  for (const [name, text] of COPIES) {
    assert.ok(
      text.includes(
        'A signed-in person who types a school email at sign-up (where we email the code once the account is made), at the "verify your campus" step, or at the last step of setting up, is told if that address is already on another account.',
      ),
      name,
    );
    assert.ok(!text.includes('"verify your campus" step is told if'), `${name}: old line gone`);
  }
  // The onboarding step uses the same sender, so it can show that 409.
  const step = read("src/components/mobile/onboarding/StepSchoolEmail.tsx");
  assert.match(step, /\/api\/auth\/school-email\/request/);
});

test("the examples the policy names are real kinds, and a club picks one or two", () => {
  const kinds = read("src/lib/profile/club-kinds.ts");
  assert.match(kinds, /"sports-fitness": "Sports & fitness"/);
  assert.match(kinds, /"greek-life": "Greek life"/);
  assert.match(kinds, /export const CLUB_KINDS_MIN = 1;/);
  assert.match(kinds, /export const CLUB_KINDS_MAX = 2;/);
});

test("the answers stay owner-only in code: the column is revoked and other people's profiles never read it", () => {
  const mig = "supabase/migrations/20261210100000_interests_and_campuses.sql";
  assert.ok(existsSync(new URL(mig, root)), "the wave's migration exists");
  const sql = read(mig).toLowerCase();
  assert.match(sql, /^revoke select \(interest_kinds\)[^;]*from[^;]*\bauthenticated\b[^;]*;/m);
  // Someone else's profile (GET /api/users/[handle]/bootstrap) never selects it.
  assert.ok(!read("src/app/api/users/[handle]/bootstrap/route.ts").includes("interest_kinds"));
  // The card and the Settings row tell the owner so.
  const view = read("src/components/campus/finish-profile-view.ts");
  assert.match(view, /sheetNote: "Only you can see your picks/);
  assert.match(view, /settingsHint: "Only you can see this/);
});

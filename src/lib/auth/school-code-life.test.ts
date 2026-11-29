/**
 * How long a school-email code works (school-code-life.ts), Nov 28, 2026:
 * a code that lands hours late still verifies, and the words every page and
 * the email say match the number the server uses.
 *
 * The sign-up code is different (Nov 29, 2026): Supabase makes a new one on
 * every resend and the old one stops working. The last tests pin what the
 * pages say about that, and about Junk, read as text.
 *
 * Run with:
 *   node --test src/lib/auth/school-code-life.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("school-code-life.test.ts needs Node >= 22.15 (module.registerHooks)");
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

process.env.SCHOOL_EMAIL_VERIFY_SECRET = "test-secret-of-enough-length";
const lifePath = "./school-code-life.ts";
const { SCHOOL_CODE_LIFE_WORDS, SCHOOL_CODE_WINDOW_SEC } = (await import(lifePath)) as typeof import("./school-code-life");
const tokenPath = "./school-email-token.ts";
const token = (await import(tokenPath)) as typeof import("./school-email-token");

const USER = "00000000-0000-4000-8000-000000000001";
const EMAIL = "student@iu.edu";
// The first second of a window, so "sent at" is the worst case: the code is
// guaranteed exactly one window, no more.
const SENT = Math.ceil(1_800_000_000 / SCHOOL_CODE_WINDOW_SEC) * SCHOOL_CODE_WINDOW_SEC + SCHOOL_CODE_WINDOW_SEC - 1;

test("the code lives 6 hours, and the words say so", () => {
  assert.equal(SCHOOL_CODE_WINDOW_SEC, 6 * 60 * 60);
  assert.equal(SCHOOL_CODE_LIFE_WORDS, `${SCHOOL_CODE_WINDOW_SEC / 3600} hours`);
  // The server's own export is the same number, not a second copy.
  assert.equal(token.SCHOOL_CODE_WINDOW_SEC, SCHOOL_CODE_WINDOW_SEC);
});

test("a code sent at the last second of a window still works 31 minutes and 5 h 59 min later", () => {
  const code = token.schoolEmailCode(USER, EMAIL, SENT);
  assert.ok(token.verifySchoolEmailCode(USER, EMAIL, code, SENT));
  // The old 30-minute window would have refused this one (Franky's ~30 min).
  assert.ok(token.verifySchoolEmailCode(USER, EMAIL, code, SENT + 31 * 60));
  assert.ok(token.verifySchoolEmailCode(USER, EMAIL, code, SENT + 5 * 3600 + 59 * 60));
});

test("and stops once two windows have passed", () => {
  const code = token.schoolEmailCode(USER, EMAIL, SENT);
  assert.equal(token.verifySchoolEmailCode(USER, EMAIL, code, SENT + 1 + SCHOOL_CODE_WINDOW_SEC), false);
});

test("a resend never cancels the first email's code", () => {
  const first = token.schoolEmailCode(USER, EMAIL, SENT);
  const resendAt = SENT + 2 * 3600;
  const second = token.schoolEmailCode(USER, EMAIL, resendAt);
  assert.ok(token.verifySchoolEmailCode(USER, EMAIL, first, resendAt));
  assert.ok(token.verifySchoolEmailCode(USER, EMAIL, second, resendAt));
});

test("the code is still bound to the account and the address", () => {
  const code = token.schoolEmailCode(USER, EMAIL, SENT);
  assert.equal(token.verifySchoolEmailCode("00000000-0000-4000-8000-000000000002", EMAIL, code, SENT), false);
  assert.equal(token.verifySchoolEmailCode(USER, "other@iu.edu", code, SENT), false);
});

test("no page or email still promises 30 minutes for the school code", () => {
  for (const file of [
    "app/auth/school-email/page.tsx",
    "app/api/auth/school-email/confirm-code/route.ts",
    "lib/email/resend-transactional.ts",
  ]) {
    const src = readFileSync(new URL(file, SRC_ROOT), "utf8");
    const school = file.endsWith("resend-transactional.ts")
      ? src.slice(src.indexOf("export async function sendSchoolVerificationEmail"), src.indexOf("export async function sendPersonalEmailCodeEmail"))
      : src;
    assert.doesNotMatch(school, /30 minutes/, `${file} still says 30 minutes`);
    assert.match(school, /SCHOOL_CODE_LIFE_WORDS/, `${file} says the life from school-code-life.ts`);
  }
});

/** A source file, with line breaks folded so a sentence split over lines still matches. */
const page = (file: string) => readFileSync(new URL(file, SRC_ROOT), "utf8").replace(/\s+/g, " ");
const SIGNUP = "app/auth/signup/signup-form.tsx";
const SCHOOL_STEP = "app/auth/school-email/page.tsx";

test("the Junk advice is Safe senders, and nothing says Not junk fixes the next email", () => {
  const copy = page("lib/auth/email-link-errors.ts");
  assert.ok(
    copy.includes('"Found it in Junk? Choose “Not junk”, and add hello@connectvibe.app to your Safe senders so the next one skips Junk."'),
  );
  // Two places on the school step (a browser and an iPhone app), one on sign-up.
  assert.equal(page(SIGNUP).split("{FOUND_IN_JUNK_TIP}").length - 1, 1);
  assert.equal(page(SCHOOL_STEP).split("{FOUND_IN_JUNK_TIP}").length - 1, 2);
  for (const file of [SIGNUP, SCHOOL_STEP]) {
    assert.doesNotMatch(page(file), /lands in your Inbox/, `${file} promises the Inbox`);
    assert.match(page(file), /Outlook&apos;s Other tab/, `${file} names the Other tab`);
  }
});

test("a rejected sign-up code says only the newest works before it points at a resend", () => {
  const form = page("components/auth/ConfirmCodeForm.tsx");
  const rejected = /const CODE_DIDNT_WORK = "([^"]+)";/.exec(form)?.[1] ?? "";
  const newest = rejected.indexOf("If you asked for a new code, only the newest email's code works.");
  assert.ok(newest > 0, rejected);
  assert.ok(rejected.indexOf("send a new email below") > newest, "the resend comes after it");
});

test("a school address is never told to send again first, and sees what a resend costs", () => {
  const signup = page(SIGNUP);
  const note = signup.slice(signup.indexOf("<strong>Nothing yet?</strong>"), signup.indexOf("<ResendConfirmation"));
  // Two school answers (with and without "Use another email"), then everyone else.
  const [canSwitch, cannotSwitch, everyoneElse] = note.split(/\) : (?:isSchoolEmail\(pending\.email\) \? )?\(/);
  assert.match(canSwitch, /!club && !codeTied && isSchoolEmail\(pending\.email\)/);
  for (const school of [canSwitch, cannotSwitch]) {
    assert.match(school, /School inboxes can hold email/);
    assert.doesNotMatch(school, /send (?:a|another) new|send (?:it )?again/i);
  }
  assert.match(everyoneElse, /Look in Junk or Spam\. .*Send a new email below\./);
  // The line sits above the button, shown before the tap, not only after it.
  const resend = page("components/auth/ResendConfirmation.tsx");
  const cost = resend.indexOf("Give the last email time first. A new one cancels its code.");
  assert.ok(resend.lastIndexOf("{isSchoolEmail(hideEmailField ? seedEmail : email) ? (", cost) > 0);
  assert.ok(cost > 0 && cost < resend.indexOf('className="vibe-auth-secondary"'), "above the button");
  assert.ok(resend.includes("Only the newest email works."), "and after a send");
});

/**
 * The words on Log in and Forgot password (join first, verify later). An
 * account made at the quick sign-up signs in with its @username, or with an
 * email it has CONFIRMED; the school email typed there signs in to nothing
 * and gets no reset. So neither page sends anyone back to "the email you
 * signed up with", and a wrong-password line never calls a real address
 * wrong when the trouble is that it isn't confirmed. Forgot password answers
 * the same for every address.
 *
 * Run with:
 *   node --test src/lib/auth/login-words.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const SRC = new URL("../../", import.meta.url);
const page = (file: string) => readFileSync(new URL(file, SRC), "utf8").replace(/\s+/g, " ").replaceAll("&apos;", "'");
const login = page("app/auth/login/page.tsx");
const forgot = page("app/auth/forgot-password/page.tsx");
const copySpecifier = "./password-reset-copy.ts";
const { FORGOT_COPY } = (await import(copySpecifier)) as typeof import("./password-reset-copy");

test("Log in asks for the @username or a confirmed email, never the one someone signed up with", () => {
  assert.match(login, /Sign in with your <strong>@username<\/strong>, or an email you've confirmed on Vibe\./);
  assert.doesNotMatch(login, /email you signed up with/);
  assert.match(login, /Sign in to finish verifying your school email\. Use your @username, or an email you've confirmed on Vibe\./);
  assert.match(login, /<strong>Campus email verified\.<\/strong> Sign in with your @username, or an email you(?:&apos;|')ve confirmed on Vibe\./);
});

test("a wrong password, or a school email nobody confirmed, is told what signs in", () => {
  const line = /const WRONG_CREDENTIALS = "([^"]+)";/.exec(login)?.[1] ?? "";
  assert.equal(line, "That didn't match. Use your @username, or an email you've confirmed on Vibe, and check your password.");
  assert.doesNotMatch(line, /email and password don't match|signed up with/);
});

test("when the server can't check the email (too many tries, or trouble), Log in says that, not 'didn't match'", () => {
  assert.match(login, /if \(byEmail\.status === 429\) notChecked = TOO_MANY_TRIES; else if \(byEmail\.status !== 401\) notChecked = byEmail\.error;/);
  assert.match(login, /setError\(notChecked \?\? signInErrorMessage\(signErr, human\)\);/);
});

test("Forgot password promises a reset only for a confirmed email, and its answer is the same for every address", () => {
  for (const line of Object.values(FORGOT_COPY)) assert.doesNotMatch(line, /signed up with|verified student/i);
  assert.equal(FORGOT_COPY.sub, "We'll send a link to an email you've confirmed on Vibe.");
  assert.equal(
    FORGOT_COPY.noEmailYet,
    "Joined with your school email but never confirmed it in Settings? We can't send a reset there. Write to help@connectvibe.app and we'll help.",
  );
  // The page's own words come from FORGOT_COPY, and its answer names no account.
  assert.doesNotMatch(forgot, /email you signed up with/);
  assert.match(forgot, /If a Vibe account uses \{sentTo\}, an email is on its way\./);
  assert.doesNotMatch(login, /verified student/i);
});

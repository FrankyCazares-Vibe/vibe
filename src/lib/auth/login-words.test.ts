/**
 * The words on Log in, Forgot password and the school-email check page
 * (join first, verify later). They must be true for every account:
 *   - an older account logs in with its sign-in email or its @username; a
 *     school or personal email it confirmed does NOT log it in;
 *   - an account made at the quick sign-up logs in with its @username or an
 *     email it CONFIRMED; the school email typed there logs in to nothing.
 * So the pages lead with the @username, which works for everyone, and never
 * promise that any confirmed email logs in, nor send anyone back to "the
 * email you signed up with". Log in's hint names the email someone confirmed
 * in Settings, and its "didn't match" line depends only on what was typed. Forgot password promises a way back in only for
 * the email someone logs in with or one they confirmed, and its answer is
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
const verifySchool = page("app/auth/verify-school/page.tsx");
const route = page("app/api/auth/username-login/route.ts");
const client = page("lib/auth/username-login-client.ts");
const copySpecifier = "./password-reset-copy.ts";
const { FORGOT_COPY } = (await import(copySpecifier)) as typeof import("./password-reset-copy");

/** Words that promise a confirmed email logs someone in, or point at the sign-up email. */
const UNTRUE = /an email you've confirmed on Vibe|email you signed up with|sign-up email|verified student/i;

test("Log in leads with the @username, and never promises a confirmed email logs in", () => {
  assert.match(login, /Log in with your <strong>@username<\/strong> or your email\./);
  assert.match(login, /placeholder="@username or email"/);
  assert.doesNotMatch(login, /you@iu\.edu/);
  assert.match(login, /aria-describedby="login-id-note"/);
  assert.match(login, /<p id="login-id-note" className="vibe-auth-consent-note"> Joined with a username\? Use it, or an email you've confirmed in Settings\. <\/p>/);
  assert.match(login, /<strong>Campus email verified\.<\/strong> Log in to keep going\./);
  assert.match(login, /Log in to finish verifying your school email\./);
  assert.doesNotMatch(login, UNTRUE);
});

test("the 'didn't match' line depends only on what was typed: an email or a username", async () => {
  const clientSpecifier = "./username-login-client.ts";
  const { noMatchLine, NO_MATCH_EMAIL, NO_MATCH_USERNAME } = (await import(clientSpecifier)) as typeof import("./username-login-client");
  assert.equal(NO_MATCH_EMAIL, "That didn't match. Try your @username, or check your password.");
  assert.equal(NO_MATCH_USERNAME, "That didn't match. Check your username and password.");
  for (const typed of ["mrod@iu.edu", " MRod@IU.edu ", "older@example.com"]) assert.equal(noMatchLine(typed), NO_MATCH_EMAIL, typed);
  for (const typed of ["maya_rod", "@maya_rod", "@maya.rod", "maya", ""]) assert.equal(noMatchLine(typed), NO_MATCH_USERNAME, typed);
  // Log in and the server both use it, and nothing else says "didn't match".
  assert.match(login, /if \(err\.code === "invalid_credentials"\) return noMatchLine\(typed\);/);
  assert.match(route, /refuse\(401, "no_match", noMatchLine\(identifier\)\)/);
  assert.match(client, /if \(res\.status === 401\) return \{ ok: false, status: 401, error: noMatchLine\(identifier\) \};/);
  for (const text of [login, route]) assert.doesNotMatch(text, /"That didn't match/);
  assert.doesNotMatch(route, UNTRUE);
});

test("when the server can't check the email (a limit, or trouble), Log in says that, not 'didn't match'", () => {
  assert.match(login, /if \(byEmail\.status !== 401\) notChecked = byEmail\.error;/);
  assert.match(login, /setError\(notChecked \?\? signInErrorMessage\(signErr, human, address\)\);/);
});

test("Forgot password promises a way back in only for the email you log in with or one you confirmed", () => {
  assert.equal(
    FORGOT_COPY.sub,
    "Type the email you log in with, or one you've confirmed in Settings. If it's on a Vibe account, we'll email you a way back in.",
  );
  assert.equal(
    FORGOT_COPY.noEmailYet,
    "Joined with a username and never confirmed an email? We can't email you. Write to help@connectvibe.app.",
  );
  for (const line of Object.values(FORGOT_COPY)) assert.doesNotMatch(line, UNTRUE);
  // The page's own words come from FORGOT_COPY, and its answer is one line
  // for every address: it names no account and says nothing was found.
  assert.doesNotMatch(forgot, /email you signed up with/);
  assert.match(forgot, /If a Vibe account uses \{sentTo\}, an email is on its way\./);
  assert.equal(forgot.match(/setSentTo\(address\)/g)?.length, 1);
});

test("the school-email check page sends people to log in with their @username, not a sign-up email", () => {
  assert.match(verifySchool, /use your\{" "\} <strong>@username and password<\/strong>/);
  assert.doesNotMatch(verifySchool, UNTRUE);
});

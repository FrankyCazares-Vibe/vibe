/**
 * A sign-up email Supabase couldn't send (Dec 1, 2026). It threw that try's
 * code away, but the email can still arrive. So the page says the code won't
 * work, and never says so when it might: after a lost connection, Supabase
 * may have finished.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { AuthApiError, AuthRetryableFetchError, AuthUnknownError, isAuthRetryableFetchError } from "@supabase/supabase-js";

const { isNotSentError, RESEND_NOT_SENT, SIGN_UP_NOT_SENT } = (await import(
  new URL("./email-link-errors.ts", import.meta.url).href
)) as typeof import("./email-link-errors");

/** A source file, with line breaks folded so a sentence split over lines still matches. */
const page = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\s+/g, " ");
const SIGNUP = page("app/auth/signup/signup-form.tsx");
const RESEND = page("components/auth/ResendConfirmation.tsx");

test("only Supabase's three 'couldn't send it' errors count, and never a lost connection", () => {
  // As the real Auth server (v2.196.0) and its browser library give them.
  for (const [status, code] of [
    [500, "unexpected_failure"],
    [422, "hook_timeout"],
    [422, "hook_timeout_after_retry"],
  ] as const) {
    assert.equal(isNotSentError(new AuthApiError("anything", status, code).code), true, code);
  }
  for (const lost of [new AuthRetryableFetchError("Failed to fetch", 0), new AuthRetryableFetchError("{}", 504)]) {
    assert.ok(isAuthRetryableFetchError(lost));
    assert.equal(isNotSentError(lost.code), false, `a lost connection (${lost.status})`);
  }
  for (const code of [
    new AuthUnknownError("not JSON", null).code,
    "over_email_send_rate_limit",
    "over_request_rate_limit",
    "captcha_failed",
    "validation_failed",
    "email_address_invalid",
    "user_already_exists",
    "request_timeout",
    "conflict",
    "UNEXPECTED_FAILURE",
    "toString",
    "",
    null,
    undefined,
  ]) {
    assert.equal(isNotSentError(code), false, String(code));
  }
});

test("the sign-up form says to sign up again, after every error that has its own words", () => {
  assert.equal(
    SIGN_UP_NOT_SENT,
    "We couldn't finish signing you up. Sign up again in a minute. If a code from this try arrives, it won't work.",
  );
  const from = SIGNUP.indexOf("function signUpErrorMessage(");
  const words = SIGNUP.slice(from, SIGNUP.indexOf("function openLegalInApp(", from));
  const at = (text: string) => {
    assert.equal(words.split(text).length - 1, 1, text);
    return words.indexOf(text);
  };
  const ours = at("if (isNotSentError(err.code)) return SIGN_UP_NOT_SENT; return SOMETHING_WENT_WRONG; }");
  for (const first of [
    "if (refusal) return gateRefusalCopy(refusal);",
    "if (isAuthRetryableFetchError(err)) return OFFLINE;",
    "if (isCaptchaError(err)) return captchaErrorMessage(human);",
    'if (err.code === "over_email_send_rate_limit") return EMAIL_CAP;',
  ]) {
    assert.ok(at(first) < ours, first);
  }
  // Something thrown isn't an answer from Supabase, so it may have finished.
  assert.match(SIGNUP, /\} catch \{ \/\/ Thrown[^}]*setError\(SOMETHING_WENT_WRONG\); \}/);
});

test("after a failed send, the form still links to an earlier code, and never says signing up again cancels one", () => {
  // An account that was already waiting keeps its code, and this is the app's
  // only link to where it's typed. It asks only people who saw that screen,
  // so it can't send someone whose tries all failed to a dead code.
  assert.match(
    SIGNUP,
    /\{codeIsDead \? \( <p className="vibe-auth-tip"[^>]*> <strong>Did an earlier try say &ldquo;Check your email&rdquo;\?<\/strong>\{" "\} <Link href=\{EMAIL_CONFIRM_PAGE_PATH\}[^>]*> Type its code here <\/Link>\{" "\} first\. If it doesn&apos;t work, sign up again\. <\/p> \) : \( <p className="vibe-auth-tip"[^>]*> <strong>Already have an 8-digit code\?<\/strong>/,
  );
  assert.match(SIGNUP, /Check your email<span className="vibe-auth-dot">/, "the words it asks about");
  assert.match(SIGNUP, /const \[codeIsDead, setCodeIsDead\] = useState\(false\);/);
  assert.match(
    SIGNUP,
    /const message = signUpErrorMessage\(signErr, human\); if \(message === SIGN_UP_NOT_SENT\) setCodeIsDead\(true\); setError\(message\); return;/,
  );
  // The usual line comes back only with a try that sends a code (or that
  // Supabase says sent one a moment ago). After any other error it would
  // lead to the dead code.
  assert.match(SIGNUP, /function waitForCode\([^)]*\) \{ const since = Date\.now\(\); setCodeIsDead\(false\);/);
  assert.equal(SIGNUP.split("setCodeIsDead(").length - 1, 2);
  assert.equal(SIGNUP.split("codeIsDead").length - 1, 2);
});

test("a failed resend says to skip that email, and a lost connection keeps the plain line", () => {
  // The screens and the email itself say only the newest code works.
  assert.equal(
    RESEND_NOT_SENT,
    "Couldn't send a new code. If an email from this try still arrives, skip it, even though it's the newest. An earlier code may still work, or try again in a minute.",
  );
  assert.match(RESEND, /else setError\(isNotSentError\(sendErr\.code\) \? RESEND_NOT_SENT : SEND_FAILED\);/);
  assert.match(RESEND, /const SEND_FAILED = "Couldn't send right now\. Try again in a minute\.";/);
  assert.match(RESEND, /\} catch \{ setError\(SEND_FAILED\); \}/);
  assert.equal(RESEND.split("RESEND_NOT_SENT").length - 1, 2, "the import and the one use");
});

test("after a resend, where there may be no account, it says when to sign up again", () => {
  // Supabase says yes and sends nothing when no account is waiting. Junk and
  // time come first, because signing up again cancels a code that's only late.
  assert.ok(
    RESEND.includes(
      'Only the newest email works. {fixedEmail ? null : " Nothing after a while, even in Junk? There may be no account yet, so sign up again."}',
    ),
  );
  // The two screens that know there's an account waiting don't say it. "Enter
  // your code" and the link pages don't know, so they must.
  assert.match(SIGNUP, /<ResendConfirmation [^/]*fixedEmail /);
  assert.match(page("app/auth/login/page.tsx"), /initialEmail=\{unconfirmedEmail\} fixedEmail /);
  assert.doesNotMatch(page("components/auth/EmailLinkProblem.tsx"), /fixedEmail/);
});

test("each resend starts clean, and only one that worked counts as a newer email", () => {
  assert.match(RESEND, /setError\(null\); setSentTo\(null\); setRateLimited\(false\);/);
  assert.match(RESEND, /return; \} rememberPendingSignup\(target\); noteResend\(target\);/);
  assert.equal(RESEND.split("noteResend(").length - 1, 1);
});

test("the form works again after every try, and the cookie notice never covers its error", () => {
  // A human-check token works once, so both get a new check after every try.
  assert.match(SIGNUP, /\} finally \{ submitting\.current = false; setLoading\(false\);[^}]*humanBox\.current\?\.reset\(\); \}/);
  assert.match(RESEND, /\} finally \{ setSending\(false\);[^}]*humanBox\.current\?\.reset\(\); \}/);
  // Both errors have the class the notice steps aside for.
  assert.match(SIGNUP, /\{error \? <p role="alert" className="vibe-auth-error">\{error\}<\/p> : null\}/);
  assert.match(RESEND, /<p role="alert" className="vibe-auth-error"> \{error\} <\/p>/);
  assert.match(page("lib/legal/cookie-notice.ts"), /COOKIE_NOTICE_KEEP_CLEAR = "[^"]*\.vibe-auth-error,/);
});

/**
 * How long a school-email code works (school-code-life.ts), Nov 28, 2026:
 * a code that lands hours late still verifies, and the words every page and
 * the email say match the number the server uses.
 *
 * The sign-up code is different (Nov 29, 2026): Supabase makes a new one on
 * every resend and the old one stops working. The last tests pin, as text,
 * what the pages say about that and about late mail, that each message is
 * true about its own try, and the way back for a late code (Nov 30).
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
const { SCHOOL_CODE_LIFE_WORDS, SCHOOL_CODE_WINDOW_SEC, offersCodeBox } = (await import(lifePath)) as typeof import("./school-code-life");
const linkPath = "./email-link-errors.ts";
const { EMAIL_LINK_COPY, ENTER_CODE_COPY, classifyEmailLinkProblem, codeErrorMessage, isBadEmailError } =
  (await import(linkPath)) as typeof import("./email-link-errors");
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
  // A 30-minute window would refuse this one.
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
const RESEND = "components/auth/ResendConfirmation.tsx";

test("late mail: both pages say a late code still works, and neither promises the next email", () => {
  // Where to look is "Check Junk first" (junk-help.test.ts).
  // After a resend an older sign-up code is dead, so this is always true.
  assert.match(page(SIGNUP), /Only the newest email&apos;s code works, for an hour after we sent it\./);
  assert.doesNotMatch(page(SIGNUP), /a late one can still work/);
  assert.match(page(SCHOOL_STEP), /The code works for at least \{SCHOOL_CODE_LIFE_WORDS\}, and sending again never cancels the first email, so a late one still works\./);
  for (const file of [SIGNUP, SCHOOL_STEP, RESEND, "lib/auth/email-link-errors.ts", "lib/auth/junk-help.ts"]) {
    assert.doesNotMatch(page(file), /lands in your Inbox|Safe senders|hold (?:email|mail) from new apps/i, file);
  }
});

test("a rejected sign-up code says only the newest works before it points at a resend", () => {
  const rejected = codeErrorMessage("link_used_or_expired", { code: "otp_expired" }, false);
  const newest = rejected.indexOf("If you asked for a new code, only the newest email's code works.");
  assert.ok(newest > 0, rejected);
  assert.ok(rejected.indexOf("send a new email below") > newest, "the resend comes after it");
});

test("nobody waiting is told to send again first, and they see what a resend costs", () => {
  const signup = page(SIGNUP);
  const note = signup.slice(signup.indexOf("<strong>Nothing yet?</strong>"), signup.indexOf("<ResendConfirmation"));
  assert.match(note, /Only the newest email&apos;s code works/);
  assert.doesNotMatch(note, /send (?:a|another) new|send (?:it )?again|personal/i);
  // The line sits above the button, shown before the tap, not only after it.
  const resend = page(RESEND);
  const cost = resend.indexOf("Still waiting? Check Junk first, and give the last email time. A new code cancels the old one.");
  assert.ok(resend.lastIndexOf("{isSchoolEmail(hideEmailField ? seedEmail : email) ? (", cost) > 0);
  assert.ok(cost > 0 && cost < resend.indexOf('className="vibe-auth-secondary"'), "above the button");
  assert.ok(resend.includes("Only the newest email works."), "and after a send");
  // Sign-up codes only. A school-step code is never cancelled by sending
  // again, so that page neither uses this resend nor says it is.
  const school = page(SCHOOL_STEP);
  assert.doesNotMatch(school, /ResendConfirmation|cancels the old|only the newest/i);
  assert.match(school, /sending again never cancels/);
});

test("signing up again within a minute says this try sent nothing, never 'We sent'", () => {
  const signup = page(SIGNUP);
  const limited = signup.slice(signup.indexOf('signErr.code === "over_email_send_rate_limit"'), signup.indexOf("if (data.session)"));
  assert.match(limited, /waitForCode\(address, Math\.max\(1, retryAfter\), false\); return;/);
  assert.match(signup, /\) : waitingFor\(pending\) === "sent" \? \( <> We sent an 8-digit code to/);
  assert.match(signup, /<strong>No new email was sent this time\.<\/strong> Use the 8-digit code we sent to/);
  assert.equal(signup.split("We just sent").length - 1, 0);
  assert.equal(page(RESEND).split("We just sent one. You can").length - 1, 0);
});

test("after sign-up there is no 'Change' beside the resend; the way back keeps what they typed", () => {
  assert.match(page(SIGNUP), /<ResendConfirmation initialEmail=\{pending\.email\} autoStartCooldownSec=\{pending\.cooldownSec\} fixedEmail junkHelp=\{false\} onSent=/);
  assert.match(page(RESEND), /\{fixedEmail \? null : \(/);
  const signup = page(SIGNUP);
  const from = signup.indexOf("function onFixAddress() {");
  const back = signup.slice(from, signup.indexOf("if (pending) {", from));
  assert.match(back, /setFocusEmail\(\(n\) => n \+ 1\);/);
  // After a reload the form is empty, and the address is the one thing to put back.
  assert.match(back, /if \(pending && !email\.trim\(\)\) setEmail\(pending\.email\);/);
  assert.equal(back.split("setEmail(").length - 1, 1);
  assert.doesNotMatch(back, /setPassword\(|setAgreed\(|setAccessCode\(/);
});

test("a resend and a code check always use the same address", () => {
  // Log in: the code box checks the address the sign-in was for, so the
  // resend under it can't be pointed at another one.
  const login = page("app/auth/login/page.tsx");
  const block = login.slice(login.indexOf("{unconfirmedEmail ? ("), login.indexOf("{callbackFailed && !signedIn ? ("));
  assert.match(block, /<ConfirmCodeForm initialEmail=\{unconfirmedEmail\} askEmail=\{false\}/);
  assert.match(block, /<ResendConfirmation initialEmail=\{unconfirmedEmail\} fixedEmail junkHelp=\{false\} \/>/);
  // "Need a new confirmation email?" has no code box, and its address may need changing.
  assert.match(login, /<ResendConfirmation initialEmail=\{resendEmail\} \/>/);
  assert.equal(login.split("fixedEmail").length - 1, 1);
  // "Enter your code" and the link pages: one field, one value, both actions.
  const shared = page("components/auth/EmailLinkProblem.tsx");
  const recovery = shared.slice(shared.indexOf("export function ConfirmRecovery("), shared.indexOf("export function EnterCodeCard("));
  assert.match(recovery, /const \[typed, setTyped\] = useState<string \| null>\(null\);/);
  assert.match(recovery, /const email = typed \?\? remembered \?\? "";/);
  assert.match(recovery, /value=\{email\} onChange=\{\(e\) => \{ setTyped\(e\.target\.value\);/);
  assert.match(recovery, /<ConfirmCodeForm initialEmail=\{email\} hideEmailField screen="confirm" \/>/);
  assert.match(recovery, /<ResendConfirmation initialEmail=\{email\} hideEmailField /);
  assert.deepEqual(
    [recovery.split("<input").length, recovery.split("<ConfirmCodeForm").length, recovery.split("<ResendConfirmation").length],
    [2, 2, 2],
    "one email box, one code box, one resend",
  );
});

test("a badly formed address says to check the email, whichever way it's refused", () => {
  // As real Auth answers: /verify, then /resend.
  for (const [code, message] of [
    ["validation_failed", "Invalid email format"],
    ["validation_failed", "Unable to validate email address: invalid format"],
    ["email_address_invalid", "Email address is invalid"],
  ] as const) {
    assert.equal(isBadEmailError(code, message), true, message);
    const problem = classifyEmailLinkProblem({
      hasCode: false, hasToken: true, hasSession: false, errorCode: code, errorDescription: message, status: 422,
    });
    for (const editable of [true, false]) {
      assert.equal(codeErrorMessage(problem, { code, message }, editable), "That email address doesn't look right. Check it for typos.");
    }
  }
  // Another validation problem isn't the address's fault.
  assert.equal(isBadEmailError("validation_failed", "Verify requires a token"), false);
  assert.equal(isBadEmailError("unexpected_failure", "email"), false);
  assert.equal(codeErrorMessage("unknown", { code: "unexpected_failure" }, true), "Something went wrong. Try again in a minute.");
  const resend = page(RESEND);
  const failed = resend.slice(resend.indexOf("if (sendErr) {"), resend.indexOf("rememberPendingSignup(target);"));
  assert.match(failed, /else if \(isBadEmailError\(sendErr\.code, sendErr\.message\)\) \{ if \(!hideEmailField && !fixedEmail\) setEditing\(true\); setError\(BAD_EMAIL\); \} else setError\(isNotSentError\(sendErr\.code\) \? RESEND_NOT_SENT : SEND_FAILED\);/);
});

test("a failed code says to check the email too, only where it can be edited", () => {
  const editable = codeErrorMessage("link_used_or_expired", { code: "otp_expired" }, true);
  assert.match(editable, /^That code didn't work\. Check the email address too\. The code may be mistyped/);
  assert.doesNotMatch(codeErrorMessage("link_used_or_expired", { code: "otp_expired" }, false), /email address too/);
  const form = page("components/auth/ConfirmCodeForm.tsx");
  assert.match(form, /const emailEditable = askForEmail \|\| hideEmailField === true;/);
  assert.match(form, /codeErrorMessage\(problem, verifyErr, emailEditable\)/);
});

test("too many tries in the code box never mentions a link or promises the code still works", () => {
  // As real Auth answers a network over its limit.
  const problem = classifyEmailLinkProblem({
    hasCode: false, hasToken: true, hasSession: false, errorCode: "over_request_rate_limit", status: 429,
  });
  const line = codeErrorMessage(problem, { code: "over_request_rate_limit" }, true);
  assert.equal(line, "Too many tries from this network. Wait a few minutes, then try your code again.");
  assert.doesNotMatch(line, /link|keeps? working|still works/i);
  // The old link pages do have a link, and keep their own line.
  assert.match(EMAIL_LINK_COPY.too_many_tries.body, /Your link keeps working/);
});

test("Log in points at the newest email, not the one from sign-up", () => {
  const login = page("app/auth/login/page.tsx");
  assert.match(login, /const NOT_CONFIRMED = "Confirm your email first: type the 8-digit code from the newest email we sent you\.";/);
  assert.doesNotMatch(login, /when you signed up, or ask|personal email/);
  assert.match(login, /<strong>Campus email verified\.<\/strong> Sign in with your @username, or an email you(?:&apos;|')ve confirmed on Vibe\./);
});

test("club links ask for a school email, and a setup link says what to do after a wrong address", () => {
  const parts = page("app/c/club-link-parts.tsx");
  assert.match(parts, /Sign up with your <strong>school email<\/strong>\. Then you can join \{name\}\./);
  assert.doesNotMatch(parts, /ending in|\.edu/, "not any .edu address: sign-up refuses other schools");
  const signup = page(SIGNUP);
  assert.match(
    signup,
    /Finish with <strong>\{pending\.email\}<\/strong>\. If this link was already used with another address, ask Vibe for a new one\./,
  );
  assert.doesNotMatch(signup, /to set up the club/, "another address may already hold the link's one place");
});

test("'Enter your code' says it's for sign-up codes, which are the only ones it takes", () => {
  assert.match(ENTER_CODE_COPY.body, /^Type the 8-digit code from your sign-up email\. Only the newest email's code works, for an hour after we sent it\./);
});

test("after ANY failed send the school step offers the code box, only to someone with a code", () => {
  const step = page(SCHOOL_STEP);
  const send = step.slice(step.indexOf("async function requestEmail("), step.indexOf("function onSubmit("));
  assert.match(send, /const offerCode = \(status: number\) => \{ if \(!fromPanel && offersCodeBox\(status\)\) setCodeFor\(address\); \};/);
  // Signed out, server or email service, limit, other refusals, no connection.
  assert.deepEqual(send.match(/offerCode\(([^)]*)\);/g), [
    "offerCode(res.status);",
    "offerCode(res.status >= 500 ? res.status : 0);",
    "offerCode(res.status);",
    "offerCode(res.status);",
    "offerCode(0);",
  ]);
  const failures = send.slice(0, send.indexOf("const sent = typeof data.sentTo"));
  assert.doesNotMatch(failures, /setSentTo|setHaveCode/, "no failure opens the code box by itself");
  assert.match(step, /I already have a code for \{codeFor\}/);
  const have = step.slice(step.indexOf("function onHaveCode("), step.indexOf("function onResend("));
  assert.match(have, /setSendFailure\(null\);/, "or the box would say the send failed");
  assert.doesNotMatch(have, /fetch\(|requestEmail\(/, "it sends nothing");
  // Not when the address itself was refused: no code can work for that.
  assert.deepEqual([0, 200, 401, 408, 429, 500, 502, 503, 504].filter((s) => !offersCodeBox(s)), []);
  assert.deepEqual([400, 403, 409].filter(offersCodeBox), []);
  assert.match(step, /Type the code you already have for <strong>\{sentTo\}<\/strong>\. This doesn&apos;t send a new email\./);
});

test("a late code has a way back: sign-up points at /auth/confirm, which is a code page with no link", () => {
  assert.match(page(SIGNUP), /<strong>Already have an 8-digit code\?<\/strong>\{" "\} <Link href=\{EMAIL_CONFIRM_PAGE_PATH\}/);
  const confirm = page("app/auth/confirm/page.tsx");
  const none = confirm.indexOf('if (searchParams.size === 0) return { kind: "enter_code" };');
  assert.ok(none > 0 && none < confirm.indexOf('problem: "incomplete_link"'), "an empty address is never 'This link is incomplete'");
  assert.match(confirm, /<EnterCodeCard email=\{pendingEmail\} \/>/);
  assert.match(page("lib/auth/email-link-errors.ts"), /title: "Enter your code\."/);
  // What this browser remembers is an address, never a password.
  assert.doesNotMatch(page("lib/auth/pending-signup.ts"), /password/i);
});

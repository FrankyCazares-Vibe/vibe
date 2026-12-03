/**
 * What the personal-email form and the yearly check-in may show from their
 * routes (personal-email-lines.ts), and what they say a personal email does:
 *
 *  - a school address, your own sign-in email, a bad address and a wrong code
 *    each show the route's own sentence, and nothing else a server says does;
 *  - a refused send says it sent nothing and the wait that's really left;
 *  - the check-in route's own copies are the same sentences;
 *  - under the code box everyone sees the same help line, whether or not a
 *    code was sent;
 *  - the words say what it does for this kind of account: sign-in and
 *    password resets stay on a school or other sign-in email, and an account
 *    with a sign-in ID can log in with it and get resets there. They never
 *    promise to keep the account (the lines themselves are checked in
 *    src/components/settings/personal-email-row.test.ts);
 *  - on a phone the form has the whole row, and its button can wrap.
 *
 * The component is TSX, which node can't load, so it's read as text.
 * The limits themselves are in rate-limit-keys.test.ts.
 *
 * Run with:
 *   node --test src/lib/auth/personal-email-lines.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// A specifier in a variable, so the type checker leaves the `.ts` path alone.
const linesPath = "./personal-email-lines.ts";
const { CHECKIN_LINES, LIMIT_LINES, PERSONAL_EMAIL_LINES, WAIT_LINES, knownLine } =
  (await import(linesPath)) as typeof import("./personal-email-lines");

const SRC = new URL("../../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, SRC), "utf8").replace(/\s+/g, " ");
const ROUTE = read("app/api/me/personal-email/route.ts");
const CHECKIN = read("app/api/me/school-checkin/route.ts");
const FORM = read("components/settings/PersonalEmail.tsx");
/** The form without its comments: only what a student could read. */
const SHOWN = readFileSync(new URL("components/settings/PersonalEmail.tsx", SRC), "utf8")
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, " ")
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/(^|\s)\/\/[^\n]*/g, " ")
  .replace(/\s+/g, " ");

test("the useful 400s are shown: a school address, your sign-in email, a bad address, a wrong code", () => {
  for (const [line, what] of [
    [PERSONAL_EMAIL_LINES.schoolEmail, /^That's a school email\./],
    [PERSONAL_EMAIL_LINES.sameAsSignIn, /already the email you sign in with/],
    [PERSONAL_EMAIL_LINES.invalidEmail, /doesn't look like an email address/],
    [PERSONAL_EMAIL_LINES.codeInvalid, /^That code didn't match\./],
    [CHECKIN_LINES.codeInvalid, /^That code didn't match\./],
  ] as const) {
    assert.match(line, what);
    assert.equal(knownLine({ status: 400, error: line }), line);
  }
  for (const line of [...Object.values(PERSONAL_EMAIL_LINES), ...Object.values(CHECKIN_LINES)]) {
    assert.equal(knownLine({ status: 400, error: line }), line);
    assert.doesNotMatch(line, /account (?:exists|is taken)|another account|graduat/i);
  }
});

test("a limit's own sentence is shown, with the wait it gives", () => {
  for (const wait of ["a minute", "2 minutes", "9 minutes", "10 minutes", "59 minutes", "60 minutes"]) {
    for (const line of Object.values(WAIT_LINES)) assert.equal(knownLine({ status: 429, error: line(wait) }), line(wait));
  }
  for (const line of Object.values(LIMIT_LINES)) assert.equal(knownLine({ status: 429, error: line }), line);
  assert.match(WAIT_LINES.send("a minute"), /^No new email was sent\./);
  assert.match(WAIT_LINES.sendNetwork("a minute"), /^No new email was sent\./);
});

test("nothing else a server says is ever shown", () => {
  const raw = [
    "Invalid JSON",
    "Unauthorized",
    "Request failed",
    "duplicate key value violates unique constraint",
    "<script>alert(1)</script>",
    "That address can't be added. Try another one.",
    "",
    null,
  ];
  for (const error of raw) {
    for (const status of [0, 400, 401, 403, 409, 422, 429, 500, 502, 503]) {
      assert.equal(knownLine({ status, error }), null, `${status} ${error}`);
    }
  }
  // One of our sentences, but not exactly, or at the wrong status.
  for (const [status, error] of [
    [400, `${PERSONAL_EMAIL_LINES.codeInvalid} `],
    [400, `${PERSONAL_EMAIL_LINES.codeInvalid} demo@example.test`],
    [400, WAIT_LINES.send("a minute")],
    [429, PERSONAL_EMAIL_LINES.codeInvalid],
    [500, PERSONAL_EMAIL_LINES.codeInvalid],
    [429, WAIT_LINES.send("0 minutes")],
    [429, WAIT_LINES.send("1 minutes")],
    [429, WAIT_LINES.send("61 minutes")],
    [429, WAIT_LINES.send("demo@example.test")],
    [429, `${WAIT_LINES.send("a minute")} Extra.`],
  ] as const) {
    assert.equal(knownLine({ status, error }), null, `${status} ${error}`);
  }
  // Every failure in the form goes through it, and none shows `error` itself.
  assert.match(FORM, /return knownLine\(r\) \?\? r\.message;/);
  assert.equal(FORM.split("setError(failureLine(r))").length - 1, 4);
  assert.doesNotMatch(FORM, /setError\(r\.|\{r\.error\}|r\.error \?\?/);
});

test("the routes answer with exactly these sentences", () => {
  // The personal-email route uses them by name, so it can't say anything else.
  for (const name of Object.keys(PERSONAL_EMAIL_LINES)) assert.ok(ROUTE.includes(`PERSONAL_EMAIL_LINES.${name}`), name);
  assert.doesNotMatch(ROUTE, /fail\(400, "[a-z_]+", "/, "no 400 with its own words");
  assert.match(ROUTE, /denied\(perUser, WAIT_LINES\.send\(waitLeft\(perUser\.retryAfterSec\)\), SEND_DOWN\)/);
  assert.match(ROUTE, /denied\(perNet, WAIT_LINES\.sendNetwork\(waitLeft\(perNet\.retryAfterSec\)\), SEND_DOWN\)/);
  // A wrong code's lockout still says to ask for a new one: these last 30 minutes.
  assert.equal(WAIT_LINES.tries("9 minutes"), "Too many tries. Wait 9 minutes, then ask for a new code.");
  // The check-in route's own copies.
  for (const line of [...Object.values(CHECKIN_LINES), ...Object.values(LIMIT_LINES)]) {
    assert.ok(CHECKIN.includes(JSON.stringify(line)), line);
  }
  assert.ok(CHECKIN.includes("`" + WAIT_LINES.checkinTries("${waitLeft(perUser.retryAfterSec)}") + "`"));
});

test("under the code box everyone sees the same help line", () => {
  const help = /Nothing after a few minutes\? Check the address for typos, or email\{" "\} <a href="mailto:help@connectvibe\.app"[^>]*> help@connectvibe\.app <\/a> \./;
  assert.match(FORM, help);
  assert.equal(FORM.split("Nothing after a few minutes?").length - 1, 1);
  // In the code step, above "Use a different address", with no condition of its own.
  const step = FORM.slice(FORM.indexOf("{sentTo ? ( <>"), FORM.indexOf("Use a different address"));
  assert.match(step, help);
  assert.doesNotMatch(step, /taken|r\.data|sent ===/);
  // The answer is the same whether or not a code was sent.
  assert.equal(ROUTE.split("return json({ ok: true, sent: true });").length - 1, 1);
});

test("the words say what a personal email does for each kind of account", () => {
  assert.match(FORM, /const SIGN_IN_SCHOOL = "You'll still sign in and reset your password with your school email\.";/);
  // An account that signs in with another email is never told it's the school one.
  assert.match(FORM, /const SIGN_IN_SAME = "You'll still sign in and reset your password with the email you use now\.";/);
  // An account with a sign-in ID has no email it uses now: a confirmed one logs in and gets resets.
  assert.match(FORM, /const SIGNIN_ID_ADD = "Add one so you can log in with it and get password resets there\.";/);
  assert.match(FORM, /const SIGNIN_ID_ADDED = "Confirmed\. You can log in with it, and password resets go here\.";/);
  assert.match(FORM, /if \(account\.signinId\) return `\$\{added \? SIGNIN_ID_ADDED : SIGNIN_ID_ADD\} \$\{ONLY_YOU\}`;/);
  const row = FORM.slice(FORM.indexOf("export function PersonalEmailRow("), FORM.indexOf("const DISMISS_KEY"));
  assert.equal(row.split("{personalEmailRowLine(state, ").length - 1, 2, "before and after one is added");
  assert.doesNotMatch(row, /\{SIGN_IN_|\{SIGNIN_ID_/);
  // The two Campus cards are only for accounts that sign in with a school email.
  const cards = FORM.slice(FORM.indexOf("export function PersonalEmailPrompt("));
  assert.equal(cards.split("{SIGN_IN_SCHOOL}").length - 1, 2);
  assert.match(ROUTE, /const schoolSignIn = !!user\.email && isSchoolAddress\(user\.email\);/);
  assert.match(ROUTE, /suggested: !personal && schoolSignIn, school_sign_in: schoolSignIn, signin_id: isSigninId\(user\.email\),/);
  // Nothing says it keeps the account, works for signing in, or recovers it.
  // "Keep your account" is only the check-in's countdown title, where adding
  // one (or typing the code) really does stop the deletion.
  assert.equal(SHOWN.split(/keeps? your account/i).length - 1, 1);
  assert.match(SHOWN, /\{counting \? "Keep your account" : "Still have your school email\?"\}/);
  assert.doesNotMatch(SHOWN, /graduat|account yours|after your school inbox|recover|log ?in with your personal/i);
  assert.doesNotMatch(Object.values(PERSONAL_EMAIL_LINES).join(" "), /graduat|keep/i);
});

test("on a phone the form has the whole row, and its button can go under the field", () => {
  const row = FORM.slice(FORM.indexOf("export function PersonalEmailRow("), FORM.indexOf("const DISMISS_KEY"));
  assert.match(row, /const wholeRow: React\.CSSProperties = isMobile \? \{ gridColumn: "1 \/ -1" \} : \{\};/);
  assert.equal(row.split("...wholeRow").length - 1, 2, "the label and the value");
  assert.match(FORM, /const fieldRow: React\.CSSProperties = \{ display: "flex", flexWrap: "wrap", gap: 8 \};/);
  assert.match(FORM, /const rowInput: React\.CSSProperties = \{ \.\.\.input, flex: "1 1 200px", width: "auto", minWidth: 0 \};/);
  assert.equal(FORM.split("style={fieldRow}").length - 1, 3, "the address, its code and the check-in's code");
  // Large text can make a field or a button taller.
  assert.doesNotMatch(FORM, /[^a-zA-Z]height: 40/);
});

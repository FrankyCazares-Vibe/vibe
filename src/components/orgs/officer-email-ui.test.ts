/**
 * The screens' side of D8 (officer-email-ui.ts): which answers mean "a
 * confirmed school email is needed to run a club", the words each screen
 * shows, and what Start a club shows for each read of the account.
 *
 * Run with:
 *   node --test src/components/orgs/officer-email-ui.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

const uiSpec = "./officer-email-ui.ts";
const UI = (await import(uiSpec)) as typeof import("./officer-email-ui");
const wordsSpec = "../../lib/orgs/officer-school-email.ts";
const W = (await import(wordsSpec)) as typeof import("../../lib/orgs/officer-school-email");

test("the routes' 403 is the refusal, and the old 409 still is", () => {
  assert.equal(UI.officerEmailRefused(W.OFFICER_EMAIL_STATUS, W.OFFICER_EMAIL_CODE), true);
  assert.equal(UI.officerEmailRefused(403, "school_email_required"), true);
  assert.equal(UI.officerEmailRefused(409, "school_email_unconfirmed"), true);
  // Anything else is not: the code only counts with its own status.
  assert.equal(UI.officerEmailRefused(409, "school_email_required"), false);
  assert.equal(UI.officerEmailRefused(403, "school_email_unconfirmed"), false);
  assert.equal(UI.officerEmailRefused(403, "officers_only"), false);
  assert.equal(UI.officerEmailRefused(403, null), false);
  assert.equal(UI.officerEmailRefused(500, W.OFFICER_EMAIL_CODE), false);
});

test("the refusal bodies the routes send are recognised", () => {
  const self = W.selfRefusalBody("/campus");
  const other = W.otherRefusalBody("sample_member");
  assert.equal(UI.officerEmailRefused(W.OFFICER_EMAIL_STATUS, self.code), true);
  assert.equal(UI.officerEmailRefused(W.OFFICER_EMAIL_STATUS, other.code), true);
});

test("yourself: the route's sentence, else the shared words", () => {
  assert.equal(UI.selfRefusalLine("Confirm first."), "Confirm first.");
  assert.equal(UI.selfRefusalLine(null), W.confirmToRunWords());
  assert.equal(UI.selfRefusalLine("   "), W.confirmToRunWords());
  assert.equal(UI.selfRefusalLine(undefined), "Confirm your school email to run a club. We'll send a code to your school email.");
});

test("someone else: the route's sentence, else their @handle, never the post gate's line", () => {
  const routeLine = W.needsConfirmWords("sample_member");
  assert.equal(UI.otherRefusalLine(routeLine, "sample_member"), "@sample_member needs to confirm their school email before they can be an officer.");
  assert.equal(UI.otherRefusalLine(null, "sample_member"), "@sample_member needs to confirm their school email before they can be an officer.");
  assert.equal(UI.otherRefusalLine(null, null), "They need to confirm their school email before they can be an officer.");
  assert.doesNotMatch(UI.otherRefusalLine(null, "sample_member"), /to post/);
});

test("the account read: only a real true or false counts", () => {
  assert.equal(UI.viewerSchoolEmail({ school_verified: true }), "confirmed");
  assert.equal(UI.viewerSchoolEmail({ school_verified: false, open_access: true }), "unconfirmed");
  assert.equal(UI.viewerSchoolEmail({ school_verified: "true" }), "unknown");
  assert.equal(UI.viewerSchoolEmail({}), "unknown");
  assert.equal(UI.viewerSchoolEmail(null), "unknown");
  assert.equal(UI.viewerSchoolEmail("nope"), "unknown");
});

test("Start a club: the prompt only for an account the read says is unconfirmed", () => {
  assert.equal(UI.startClubBody("unconfirmed"), "confirm");
  assert.equal(UI.startClubBody("confirmed"), "form");
  // A failed or slow read gets the form; the route still refuses.
  assert.equal(UI.startClubBody("unknown"), "form");
  assert.equal(UI.startClubBody("checking"), "checking");
});

test("the confirm button comes back to Start a club, on a safe path only", () => {
  assert.equal(W.confirmEmailHref("/campus?tab=orgs&start=1"), "/auth/school-email?next=%2Fcampus%3Ftab%3Dorgs%26start%3D1");
  assert.equal(W.confirmEmailHref("//elsewhere.example"), "/auth/school-email");
  assert.equal(W.confirmEmailHref("https://elsewhere.example/x"), "/auth/school-email");
});

// The screens use the shared words and the button, and never the banned ones.
const BANNED = /\b(orgs?|organizations?|create|publish|attendees|verified org)\b/i;
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("Start a club: checks up front, and the button replaces Start the club", () => {
  const src = read("./StartClubForm.tsx");
  assert.match(src, /const schoolEmail = useViewerSchoolEmail\(\);/);
  assert.match(src, /body === "confirm" \? \(\s*<p[^>]*>\{confirmToRunWords\(\)\}<\/p>/);
  assert.match(src, /askConfirm \? \(\s*<a href=\{confirmHref\} onClick=\{goConfirm\} className=\{vbButton\(\{ variant: "primary", block: true \}\)\}>\s*\{CONFIRM_BUTTON\}/);
  assert.match(src, /const confirmHref = confirmEmailHref\("\/campus\?tab=orgs&start=1"\);/);
  assert.match(src, /officerEmailRefused\(res\.status,/);
});

test("the setup link pages check on the server; a members' link never does", () => {
  const page = read("../../app/c/[code]/page.tsx");
  assert.match(page, /const confirmFirst = link\.kind === "setup" \? await setupConfirmFirst\(user\.id, path\) : undefined;/);
  const welcome = read("../../app/c/welcome/page.tsx");
  assert.match(welcome, /const confirmFirst = setup \? await setupConfirmFirst\(userId, "\/c\/welcome"\) : undefined;/);
  const helper = read("../../app/c/confirm-first.ts");
  assert.match(helper, /\.select\("school_verified"\)/);
  assert.match(helper, /return isSchoolEmailConfirmed\(data\) \? undefined : \{ next \};/);
  const action = read("../../app/c/club-link-action.tsx");
  assert.match(action, /\{CONFIRM_BUTTON\}/);
  assert.match(action, /if \(officerEmailRefused\(r\.status, r\.code\)\) \{/);
  // A "Not me" (in flight or failed) never takes the confirm prompt away.
  assert.match(action, /if \(!decline\) setConfirmHref\(null\);/);
  assert.doesNotMatch(action, /^\s*setConfirmHref\(null\);/m);
});

test("the owner's Make officer says the refusal next to the choice, not in a toast", () => {
  const screen = read("./tools/MembersScreen.tsx");
  assert.match(screen, /if \(officerEmailRefused\(r\.status, r\.code\)\) \{\s*if \(from\) setOfficerLine\(\{ sheet: from, line: otherRefusalLine\(r\.error, m\.handle\) \}\);\s*return true;/);
  const steps = read("../../app/orgs/[handle]/setup/StepPanels.tsx");
  assert.match(steps, /if \(officerEmailRefused\(r\.status, r\.code\)\) setRefusal\(\{ userId, line: otherRefusalLine\(r\.error, m\.handle\) \}\);/);
});

test("no banned word in the words these screens show", () => {
  for (const line of [W.confirmToRunWords(), W.needsConfirmWords("sample_member"), W.needsConfirmWords(null), W.CONFIRM_BUTTON]) {
    assert.doesNotMatch(line, BANNED, line);
    assert.doesNotMatch(line, /!/, line);
  }
});

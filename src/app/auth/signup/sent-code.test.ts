/**
 * The moment after the quick start makes the account (sent-code.ts): what
 * each answer of POST /api/auth/school-email/request comes to, and its words.
 * Made-up addresses only.
 *
 * Run with:
 *   node --test src/app/auth/signup/sent-code.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { SentCodeOutcome } from "./sent-code";

// sent-code.ts imports nothing, so node loads it as it is.
const { readSentCodeAnswer, sameAddress, SENT_CODE_ACTIONS, sentCodeCopy, sentCodeLeavesRecord } = (await import(
  "./sent-code.ts" as string
)) as typeof import("./sent-code");

const TO = "abc1234@iu.edu";

test("a send the server took is 'sent', to the address it names", () => {
  const sent = readSentCodeAnswer(TO, 200, { ok: true, sentTo: "abc1234@iu.edu" });
  assert.deepEqual(sent, { kind: "sent", to: TO });
  // The server's canonical form wins over what was typed.
  assert.deepEqual(readSentCodeAnswer("ABC1234@IU.EDU ", 200, { ok: true, sentTo: TO }), { kind: "sent", to: TO });
  assert.deepEqual(readSentCodeAnswer(TO, 200, { ok: true }), { kind: "sent", to: TO });
  assert.equal(sentCodeLeavesRecord(sent), true);
});

test("each refusal and failure has its own kind, and none leaves a record", () => {
  const cases: Array<[number | null, Parameters<typeof readSentCodeAnswer>[2], SentCodeOutcome["kind"]]> = [
    [null, null, "failed"],
    [409, { ok: false, code: "school_email_taken", error: "That school email is already linked to another account." }, "taken"],
    [429, { ok: false, error: "No new email was sent. You can try again in 47 minutes." }, "limited"],
    [429, null, "limited"],
    [400, { ok: false, code: "not_school", error: "Use your school email (@iu.edu)." }, "refused"],
    [403, { ok: false, code: "school_email_restricted", error: "This school email can't be used on Vibe." }, "refused"],
    [403, { ok: false, code: "terms_required", error: "Accept the Terms to continue" }, "failed"],
    [503, { ok: false, code: "send_failed", error: "We couldn't send the email right now. Try again in a minute." }, "failed"],
    [500, { ok: false, error: "Could not verify email availability." }, "failed"],
    [401, { ok: false, error: "Unauthorized" }, "failed"],
    [200, { ok: false }, "failed"],
    [200, null, "failed"],
  ];
  for (const [status, body, kind] of cases) {
    const outcome = readSentCodeAnswer(TO, status, body);
    assert.equal(outcome.kind, kind, `${status} ${JSON.stringify(body)}`);
    assert.equal(outcome.to, TO);
    assert.equal(sentCodeLeavesRecord(outcome), false, `${status} leaves no record`);
  }
  assert.equal(readSentCodeAnswer(TO, 200, { ok: true, alreadyVerified: true }).kind, "confirmed");
  assert.equal(sentCodeLeavesRecord({ kind: "confirmed", to: TO }), false);
});

test("a limit keeps the server's wait, without repeating that nothing was sent", () => {
  const o = readSentCodeAnswer(TO, 429, { ok: false, error: "No new email was sent. You can try again in 47 minutes." });
  assert.deepEqual(o, { kind: "limited", to: TO, line: "You can try again in 47 minutes." });
  const net = readSentCodeAnswer(TO, 429, {
    error: "No new email was sent. There have been a lot of tries from this network. Try again in 5 minutes.",
  });
  assert.equal(net.kind === "limited" && net.line, "There have been a lot of tries from this network. Try again in 5 minutes.");
  assert.equal(readSentCodeAnswer(TO, 429, { error: 3 }).kind === "limited", true);
  const none = readSentCodeAnswer(TO, 429, null);
  assert.equal(none.kind === "limited" && none.line, "Too many tries for now.");
});

test("the words: the address is acknowledged, the next step is named, and Continue is never a dead end", () => {
  const sent = sentCodeCopy({ kind: "sent", to: TO });
  assert.deepEqual(sent, { headline: "You're in", lead: "We sent a code to", line: "You'll type it at the end of setup." });

  const taken = sentCodeCopy({ kind: "taken", to: TO });
  assert.equal(taken.lead, "No code went to");
  assert.match(taken.line, /^That school email is already confirmed on another account\. Keep going:/);

  const limited = sentCodeCopy({ kind: "limited", to: TO, line: "You can try again in 47 minutes." });
  assert.equal(limited.line, "You can try again in 47 minutes. Keep going: you can send it at the end of setup.");

  const refused = sentCodeCopy({ kind: "refused", to: TO, line: "Use your school email (@iu.edu)." });
  assert.match(refused.line, /^Use your school email \(@iu\.edu\)\. Keep going: at the end of setup you can use a different one/);

  assert.equal(
    sentCodeCopy({ kind: "failed", to: TO, offline: true }).line,
    "We couldn't reach Vibe. Keep going: you can send it at the end of setup.",
  );
  assert.equal(
    sentCodeCopy({ kind: "failed", to: TO, offline: false }).line,
    "The email didn't go out. Keep going: you can send it at the end of setup.",
  );
  assert.equal(sentCodeCopy({ kind: "confirmed", to: TO }).lead, "Already confirmed:");
  assert.equal(SENT_CODE_ACTIONS.continue, "Continue");
  assert.equal(SENT_CODE_ACTIONS.fix, "Wrong email? Fix it");
});

test("no outcome says how fast the email comes, and no banned word shows", () => {
  const all: SentCodeOutcome[] = [
    { kind: "sent", to: TO },
    { kind: "confirmed", to: TO },
    { kind: "taken", to: TO },
    { kind: "limited", to: TO, line: "You can try again in a minute." },
    { kind: "refused", to: TO, line: "Use your school email (@iu.edu)." },
    { kind: "failed", to: TO, offline: true },
    { kind: "failed", to: TO, offline: false },
  ];
  const words = [...all.map((o) => Object.values(sentCodeCopy(o)).join(" ")), ...Object.values(SENT_CODE_ACTIONS)];
  for (const w of words) {
    assert.doesNotMatch(w, /second|instant|right away|any moment|shortly|soon|few minutes to arrive/i, w);
    assert.doesNotMatch(w, /\borgs?\b|organization|\bcreate\b|publish|attendees/i, w);
  }
});

test("Fix it with the same address sends nothing", () => {
  assert.equal(sameAddress(" ABC1234@iu.edu ", TO), true);
  assert.equal(sameAddress("abc1235@iu.edu", TO), false);
});

test("the quick start sends through the existing route and hands off with the newest address", () => {
  const quick = readFileSync(new URL("./quick-start.tsx", import.meta.url), "utf8");
  // One sender: the school email route, never a new one.
  assert.match(quick, /fetch\("\/api\/auth\/school-email\/request",/);
  assert.match(quick, /JSON\.stringify\(\{ schoolEmail: address \}\)/);
  // The record is the outcome's address (the server's, or the corrected one), and a send that didn't go clears it.
  assert.match(quick, /recordSignupSchoolEmailSend\(userId, outcome\.to\)/);
  assert.match(quick, /clearSchoolEmailWait\(userId\)/);
  assert.ok(quick.indexOf("sentCodeLeavesRecord(outcome)") > 0, "only a send the server took leaves a record");
  // The address never goes in a URL.
  assert.doesNotMatch(quick, /\/onboarding\?|searchParams\.set\([^)]*email/i);
});

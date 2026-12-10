/**
 * The school email step's tab record (school-email-wait.ts): what survives a
 * reload while the student looks in Junk, and only for the account that
 * asked, inside the code's window.
 *
 * Run with:
 *   node --test src/components/mobile/onboarding/school-email-wait.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

const waitPath = "./school-email-wait.ts";
const w = (await import(waitPath)) as typeof import("./school-email-wait");
const purdePath = "../../../lib/onboarding/purdue-wait.ts";
const { PURDUE_WAIT_KEY } = (await import(purdePath)) as typeof import("../../../lib/onboarding/purdue-wait");

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const ME = "user-1";
const T0 = 1_800_000_000_000;

test("its own key, never the Purdue panel's", () => {
  assert.notEqual(w.SCHOOL_EMAIL_WAIT_KEY, PURDUE_WAIT_KEY);
  assert.equal(w.SCHOOL_EMAIL_WAIT_MAX_AGE_MS, 6 * 60 * 60 * 1000);
});

test("a send is kept, and the digits typed after it", () => {
  const s = memory();
  w.startSchoolEmailWait(ME, "a@iu.edu", false, s, T0);
  w.keepSchoolEmailCode(ME, "1234", s, T0 + 1000);
  assert.deepEqual(w.readSchoolEmailWait(ME, s, T0 + 2000), {
    userId: ME,
    email: "a@iu.edu",
    code: "1234",
    at: T0,
    haveCode: false,
    fromSignup: false,
    stepOpened: false,
  });
});

test("a record from before Dec 10 (no sign-up fields) reads as the step's own", () => {
  const old = JSON.stringify({ userId: ME, email: "abc1234@iu.edu", code: "12", at: T0, haveCode: false });
  const r = w.parseSchoolEmailWait(old, ME, T0 + 1);
  assert.equal(r?.fromSignup, false);
  assert.equal(r?.stepOpened, false);
  assert.equal(w.schoolEmailAsksForCode(r), false, "typing, as before");
  assert.equal(w.schoolEmailWaitReachedStep(r), true, "a reload still comes back to the step");
});

test("someone else's, a stale or a damaged record reads as nothing", () => {
  const s = memory();
  w.startSchoolEmailWait(ME, "a@iu.edu", false, s, T0);
  assert.equal(w.readSchoolEmailWait("user-2", s, T0), null);
  assert.equal(w.readSchoolEmailWait(ME, s, T0 + w.SCHOOL_EMAIL_WAIT_MAX_AGE_MS), null);
  assert.equal(w.readSchoolEmailWait(ME, s, T0 - 1), null, "a send in the future");
  assert.equal(w.parseSchoolEmailWait("{", ME, T0), null);
  assert.equal(w.parseSchoolEmailWait(JSON.stringify({ userId: ME, email: "nope", at: T0 }), ME, T0), null);
  const bad = w.parseSchoolEmailWait(JSON.stringify({ userId: ME, email: "a@iu.edu", at: T0, code: "12ab" }), ME, T0);
  assert.equal(bad?.code, "", "digits only");
});

test("no account (replay) keeps and clears nothing", () => {
  const s = memory();
  w.startSchoolEmailWait(undefined, "a@iu.edu", false, s, T0);
  assert.equal(s.map.size, 0);
  w.startSchoolEmailWait(ME, "a@iu.edu", false, s, T0);
  w.clearSchoolEmailWait(undefined, s);
  assert.equal(s.map.size, 1);
  w.clearSchoolEmailWait(ME, s);
  assert.equal(s.map.size, 0);
});

test("typing never makes a record on its own", () => {
  const s = memory();
  w.keepSchoolEmailCode(ME, "12", s, T0);
  assert.equal(s.map.size, 0);
});

test("blocked storage never throws", () => {
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(w.readSchoolEmailWait(ME, broken, T0), null);
  w.startSchoolEmailWait(ME, "a@iu.edu", false, broken, T0);
  w.clearSchoolEmailWait(ME, broken);
  assert.equal(w.readSchoolEmailWait(ME, null, T0), null);
});

test("Send a new code waits a minute from the send, and not after 'I already have a code'", () => {
  assert.equal(w.resendSecondsLeft(null, T0), 0);
  assert.equal(w.resendSecondsLeft(T0, T0), 60);
  assert.equal(w.resendSecondsLeft(T0, T0 + 59_001), 1);
  assert.equal(w.resendSecondsLeft(T0, T0 + 60_000), 0);
  assert.equal(w.resendSecondsLeft(T0, T0, true), 0);
});

test("Skip for now: after a code went out, and after any send came back, even refused", () => {
  assert.equal(w.schoolEmailSkipShown(false, false), false, "nothing tried yet: the step asks first");
  assert.equal(w.schoolEmailSkipShown(true, false), true, "a code went out (or I already have a code)");
  assert.equal(w.schoolEmailSkipShown(false, true), true, "taken, not allowed, or the send failed");
  assert.equal(w.schoolEmailSkipShown(true, true), true);
});

// ── Sent at sign-up (Franky, Dec 10 2026) ─────────────────────────────────

test("sign-up's hand-off: the corrected address is the one on record", () => {
  const s = memory();
  w.recordSignupSchoolEmailSend(ME, "abc1243@iu.edu", T0, s);
  // "Wrong email? Fix it" re-sends: the newest address wins, digits start over.
  w.recordSignupSchoolEmailSend(ME, "abc1234@iu.edu", T0 + 5000, s);
  assert.deepEqual(w.readSchoolEmailWait(ME, s, T0 + 6000), {
    userId: ME,
    email: "abc1234@iu.edu",
    code: "",
    at: T0 + 5000,
    haveCode: false,
    fromSignup: true,
    stepOpened: false,
  });
  assert.equal(s.map.size, 1, "one record, one key");
  // The resend clock counts from sign-up's send.
  assert.equal(w.resendSecondsLeft(T0 + 5000, T0 + 6000), 59);
});

test("sign-up's hand-off: no account, no record; the address never leaves the tab's own key", () => {
  const s = memory();
  w.recordSignupSchoolEmailSend(undefined, "abc1234@iu.edu", T0, s);
  w.recordSignupSchoolEmailSend(null, "abc1234@iu.edu", T0, s);
  assert.equal(s.map.size, 0);
  w.recordSignupSchoolEmailSend(ME, "abc1234@iu.edu", T0, s);
  assert.deepEqual([...s.map.keys()], [w.SCHOOL_EMAIL_WAIT_KEY]);
  assert.equal(w.readSchoolEmailWait("user-2", s, T0), null, "another account on this tab gets nothing");
});

test("the last step: 'did you get your code?' from a sign-up record, typing without one", () => {
  const s = memory();
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0)), false, "nothing on record: typing");
  w.recordSignupSchoolEmailSend(ME, "abc1234@iu.edu", T0, s);
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0)), true, "sent at sign-up: asking");
  // Too old (past the code's window): typing again.
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0 + w.SCHOOL_EMAIL_WAIT_MAX_AGE_MS)), false);
  // The step's own send, and "I already have a code": typing, as before.
  w.startSchoolEmailWait(ME, "abc1234@iu.edu", false, s, T0);
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0)), false);
  w.startSchoolEmailWait(ME, "abc1234@iu.edu", true, s, T0);
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0)), false);
  // "Send a new code" while asking keeps asking, and counts as the step reached.
  w.startSchoolEmailWait(ME, "abc1234@iu.edu", false, s, T0, true);
  const again = w.readSchoolEmailWait(ME, s, T0);
  assert.equal(w.schoolEmailAsksForCode(again), true);
  assert.equal(again?.stepOpened, true);
  // "Use a different email" clears it: typing.
  w.clearSchoolEmailWait(ME, s);
  assert.equal(w.schoolEmailAsksForCode(w.readSchoolEmailWait(ME, s, T0)), false);
});

test("a reload: sign-up's record alone never skips Follow clubs and People", () => {
  const s = memory();
  assert.equal(w.schoolEmailWaitReachedStep(null), false);
  w.recordSignupSchoolEmailSend(ME, "abc1234@iu.edu", T0, s);
  assert.equal(w.schoolEmailWaitReachedStep(w.readSchoolEmailWait(ME, s, T0)), false, "step 8 not opened yet");
  w.keepSchoolEmailCode(ME, "1234", s, T0);
  w.markSchoolEmailStepOpened(ME, s, T0 + 1000);
  const r = w.readSchoolEmailWait(ME, s, T0 + 2000);
  assert.equal(w.schoolEmailWaitReachedStep(r), true, "opened: a reload comes back to it");
  assert.equal(r?.code, "1234", "the digits stay");
  assert.equal(r?.at, T0, "the send time stays");
  assert.equal(w.schoolEmailAsksForCode(r), true, "still asking");
  // The step's own send was always 'reached'.
  w.startSchoolEmailWait(ME, "abc1234@iu.edu", false, s, T0);
  assert.equal(w.schoolEmailWaitReachedStep(w.readSchoolEmailWait(ME, s, T0)), true);
});

test("marking the step opened never makes a record", () => {
  const s = memory();
  w.markSchoolEmailStepOpened(ME, s, T0);
  w.markSchoolEmailStepOpened(undefined, s, T0);
  assert.equal(s.map.size, 0);
});

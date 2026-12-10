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
  });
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

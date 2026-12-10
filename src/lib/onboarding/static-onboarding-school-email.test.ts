/**
 * The desktop onboarding's last step (`public/html/onboarding.html`, step 8)
 * against the phone's record (src/components/mobile/onboarding/
 * school-email-wait.ts), for Franky's Dec 10 ask: sign-up sends the school
 * code at once, and the last step opens already waiting for it ("did you get
 * your code?"), never asking for the address again. With nothing on record it
 * asks for the address, as before.
 *
 * Two layers:
 *  - the page's ONB-PURE-MIRROR copies of the record's rules answer as the TS
 *    does, case for case (same key, same window, same parse);
 *  - the page's step 8 script runs here on a tiny fake DOM, opened from a
 *    record the TS wrote (sign-up's hand-off), so the two platforms share one
 *    record for real.
 *
 * Run with:
 *   node --test src/lib/onboarding/static-onboarding-school-email.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const waitTs = (await import(
  new URL("../../components/mobile/onboarding/school-email-wait.ts", import.meta.url).href
)) as typeof import("../../components/mobile/onboarding/school-email-wait");
const copyTs = (await import(
  new URL("../../components/mobile/onboarding/onb-copy.ts", import.meta.url).href
)) as typeof import("../../components/mobile/onboarding/onb-copy");

const PAGE = readFileSync(new URL("../../../public/html/onboarding.html", import.meta.url), "utf8");
const BLOCK = PAGE.slice(
  PAGE.indexOf("/* ONB-PURE-MIRROR:START */") + "/* ONB-PURE-MIRROR:START */".length,
  PAGE.indexOf("/* ONB-PURE-MIRROR:END */"),
);
const STEP8_JS = PAGE.slice(PAGE.indexOf("// ── Step 8: the school email"), PAGE.indexOf("// ── Finish and Skip"));
const FRESH_EMAIL = PAGE.slice(PAGE.indexOf("function freshEmail() {"), PAGE.indexOf("\n}\n", PAGE.indexOf("function freshEmail() {")) + 3);

type Wait = ReturnType<typeof waitTs.parseSchoolEmailWait>;
const mirror = new Function(
  `${BLOCK}\nreturn { SCHOOL_EMAIL_WAIT_KEY, SCHOOL_EMAIL_WAIT_MAX_AGE_MS, SCHOOL_EMAIL_RESEND_SEC, parseSchoolEmailWait, schoolEmailAsksForCode, resendSecondsLeft };`,
)() as {
  SCHOOL_EMAIL_WAIT_KEY: string;
  SCHOOL_EMAIL_WAIT_MAX_AGE_MS: number;
  SCHOOL_EMAIL_RESEND_SEC: number;
  parseSchoolEmailWait(raw: string | null, userId: string | null, now: number): Wait;
  schoolEmailAsksForCode(r: Wait): boolean;
  resendSecondsLeft(sentAt: number | null, now: number, haveCode?: boolean): number;
};

const USER = "user-1";
const NOW = 1_800_000_000_000;
// Made-up addresses only (the repo is public).
const TYPO = "abc1243@iu.edu";
const FIXED = "abc1234@iu.edu";

test("the record's rules: the page's mirror answers as school-email-wait.ts does", () => {
  assert.equal(mirror.SCHOOL_EMAIL_WAIT_KEY, waitTs.SCHOOL_EMAIL_WAIT_KEY);
  assert.equal(mirror.SCHOOL_EMAIL_WAIT_MAX_AGE_MS, waitTs.SCHOOL_EMAIL_WAIT_MAX_AGE_MS);
  assert.equal(mirror.SCHOOL_EMAIL_RESEND_SEC, waitTs.SCHOOL_EMAIL_RESEND_SEC);
  const base = { userId: USER, email: FIXED, code: "", at: NOW - 1000, haveCode: false };
  const raws: (string | null)[] = [
    null,
    "",
    "not json",
    "null",
    "[]",
    JSON.stringify(base), // a record from before Dec 10: no fromSignup, no stepOpened
    JSON.stringify({ ...base, fromSignup: true, stepOpened: false }),
    JSON.stringify({ ...base, fromSignup: true, stepOpened: true }),
    JSON.stringify({ ...base, fromSignup: "yes" }),
    JSON.stringify({ ...base, haveCode: true, fromSignup: true }),
    JSON.stringify({ ...base, code: "1234" }),
    JSON.stringify({ ...base, code: "12ab" }),
    JSON.stringify({ ...base, userId: "someone-else" }),
    JSON.stringify({ ...base, email: "no-at-sign" }),
    JSON.stringify({ ...base, email: `${"a".repeat(250)}@iu.edu` }),
    JSON.stringify({ ...base, at: NOW + 5 }),
    JSON.stringify({ ...base, at: NOW - waitTs.SCHOOL_EMAIL_WAIT_MAX_AGE_MS }),
    JSON.stringify({ ...base, at: "yesterday" }),
  ];
  for (const raw of raws) {
    for (const user of [USER, null]) {
      const page = mirror.parseSchoolEmailWait(raw, user, NOW);
      assert.deepEqual(page, waitTs.parseSchoolEmailWait(raw, user, NOW), `${raw} / ${user}`);
      assert.equal(mirror.schoolEmailAsksForCode(page), waitTs.schoolEmailAsksForCode(page), String(raw));
    }
  }
  for (const [sentAt, haveCode] of [[null, false], [NOW, false], [NOW - 30_000, false], [NOW - 61_000, false], [NOW, true]] as const) {
    assert.equal(mirror.resendSecondsLeft(sentAt, NOW, haveCode), waitTs.resendSecondsLeft(sentAt, NOW, haveCode));
  }
});

// ── A tiny fake DOM and the step 8 script ───────────────────────────────────

class El {
  hidden = false;
  textContent = "";
  value = "";
  disabled = false;
  placeholder = "";
  attrs: Record<string, string> = {};
  next: El | null = null;
  focused = false;
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  get nextElementSibling() { return this.next; }
  after(el: El) { this.next = el; }
  focus() {
    this.focused = true;
  }
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
type Storage = ReturnType<typeof memoryStorage>;

type Step8 = {
  onb: { email: Record<string, unknown>; emailRestored: boolean; step: number };
  $(id: string): El;
  restoreEmailWait(): void;
  renderEmail(): void;
  emailSend(): Promise<void>;
  emailUseOther(): void;
  finished: () => number;
  sent: () => unknown[];
};

function openStep8(storage: Storage, opts: { replay?: boolean; sendReply?: unknown } = {}): Step8 {
  const els = new Map<string, El>();
  const $ = (id: string): El => {
    if (!els.has(id)) els.set(id, new El(id));
    return els.get(id)!;
  };
  // The markup's order: the Junk help sits right after the "have a code" note.
  $("onbEmailHaveNote").after($("junk"));
  let finishes = 0;
  const requests: unknown[] = [];
  const win = {
    vibeRequest: async (url: string, init: { json: unknown }) => {
      requests.push({ url, body: init.json });
      return opts.sendReply ?? { ok: true, data: { sentTo: (init.json as { schoolEmail: string }).schoolEmail } };
    },
    vibeToast: () => {},
  };
  const run = new Function(
    "$", "sessionStorage", "window", "IS_REPLAY", "ONB_USER_ID", "finish", "replayLeave", "renderLogo", "renderBusy",
    "setInterval", "clearInterval",
    `${BLOCK}
${FRESH_EMAIL}
function offersCodeBox(status) { return status !== 400 && status !== 403 && status !== 409; }
const onb = { step: PHONE_STEPS.schoolEmail, system: 'iu', schoolConfirmed: false, email: freshEmail(), emailRestored: false };
function isBusy() { return onb.email.sending || onb.email.verifying; }
${STEP8_JS}
return { onb, restoreEmailWait, renderEmail, emailSend, emailUseOther };`,
  );
  const api = run(
    $, storage, win, opts.replay === true, USER, () => { finishes++; }, () => {}, () => {}, () => {},
    () => 0, () => {},
  );
  return { ...api, $, finished: () => finishes, sent: () => requests };
}

/** Step 8 opens, as showStep does. */
function show(storage: Storage, opts?: Parameters<typeof openStep8>[1]) {
  const s = openStep8(storage, opts);
  s.restoreEmailWait();
  s.renderEmail();
  return s;
}

const copy = copyTs.ONB_COPY.schoolEmail;

test("a code sent at sign-up: the last step asks 'did you get your code?' with the corrected address", () => {
  const storage = memoryStorage();
  // Sign-up sent to a typo, then "Wrong email? Fix it" re-sent to the right one.
  waitTs.recordSignupSchoolEmailSend(USER, TYPO, Date.now() - 120_000, storage);
  waitTs.recordSignupSchoolEmailSend(USER, FIXED, Date.now() - 90_000, storage);
  const s = show(storage);
  assert.equal(s.$("onbEmailTitle").textContent, copy.askTitle);
  assert.equal(s.$("onbEmailSub").textContent, copy.askSub);
  assert.equal(s.$("onbEmailSentTo").hidden, false);
  assert.equal(s.$("onbEmailSentToAddr").textContent, FIXED, "the corrected address, exactly");
  assert.equal(s.$("onbEmailAsk").hidden, true, "no field asking for the address again");
  assert.equal(s.$("onbEmailCodeRow").hidden, false, "the code box is there");
  assert.equal(s.$("onbEmailSent").hidden, true);
  assert.equal(s.$("onbEmailSkipRow").hidden, false);
  assert.equal(s.$("onbEmailSkip").textContent, copy.askContinue);
  assert.equal(s.$("onbEmailResend").hidden, false);
  assert.equal(s.$("onbEmailResend").disabled, false, "90 s after the send, a new code can go");
  // The Junk help sits under the code box (after the message line), as on the phone.
  assert.equal(s.$("onbEmailMsg").nextElementSibling, s.$("junk"));
  // The page marks the record opened, as the phone does.
  const kept = waitTs.readSchoolEmailWait(USER, storage);
  assert.equal(kept?.stepOpened, true);
  assert.equal(waitTs.schoolEmailWaitReachedStep(kept), true);
  // Nothing was sent by opening the step.
  assert.deepEqual(s.sent(), []);
});

test("nothing on record: the last step asks for the address, as before, with no way out yet", () => {
  const s = show(memoryStorage());
  assert.equal(s.$("onbEmailTitle").textContent, copy.title);
  assert.equal(s.$("onbEmailSub").textContent, copy.sub);
  assert.equal(s.$("onbEmailSentTo").hidden, true);
  assert.equal(s.$("onbEmailAsk").hidden, false);
  assert.equal(s.$("onbEmailInput").value, "", "nothing filled in");
  assert.equal(s.$("onbEmailCodeRow").hidden, true);
  assert.equal(s.$("onbEmailSkipRow").hidden, true);
  // Typing: the Junk help stays above the code box.
  assert.equal(s.$("onbEmailHaveNote").nextElementSibling, s.$("junk"));
});

test("a record from the step's own send (a reload): the code box, not 'did you get your code?'", () => {
  const storage = memoryStorage();
  waitTs.startSchoolEmailWait(USER, FIXED, false, storage);
  const s = show(storage);
  assert.equal(s.$("onbEmailTitle").textContent, copy.title);
  assert.equal(s.$("onbEmailCodeRow").hidden, false);
  assert.equal(s.$("onbEmailSentTo").hidden, true);
  assert.equal(s.$("onbEmailSkip").textContent, copy.skip);
});

test("someone else's record, or replay: the step asks for the address", () => {
  const storage = memoryStorage();
  waitTs.recordSignupSchoolEmailSend("someone-else", FIXED, Date.now(), storage);
  assert.equal(show(storage).$("onbEmailAsk").hidden, false);
  const mine = memoryStorage();
  waitTs.recordSignupSchoolEmailSend(USER, FIXED, Date.now(), mine);
  assert.equal(show(mine, { replay: true }).$("onbEmailAsk").hidden, false);
});

test("'Use a different email' opens the field with that address, ends asking, and drops the record", () => {
  const storage = memoryStorage();
  waitTs.recordSignupSchoolEmailSend(USER, TYPO, Date.now() - 1000, storage);
  const s = show(storage);
  s.emailUseOther();
  assert.equal(s.$("onbEmailInput").value, TYPO, "prefilled, a typo is one edit away");
  assert.equal(s.$("onbEmailAsk").hidden, false);
  assert.equal(s.$("onbEmailTitle").textContent, copy.title);
  assert.equal(waitTs.readSchoolEmailWait(USER, storage), null);
  // A send had already come back (at sign-up), so the way out stays (R6).
  assert.equal(s.$("onbEmailSkipRow").hidden, false);
  assert.equal(s.$("onbEmailSkip").textContent, copy.skipNoCode);
});

test("'Send a new code' while asking: same address, still asking, the record kept as sign-up's", async () => {
  const storage = memoryStorage();
  waitTs.recordSignupSchoolEmailSend(USER, FIXED, Date.now() - 120_000, storage);
  const s = show(storage);
  await s.emailSend();
  assert.deepEqual(s.sent(), [{ url: "/api/auth/school-email/request", body: { schoolEmail: FIXED } }]);
  assert.equal(s.$("onbEmailTitle").textContent, copy.askTitle);
  const kept = waitTs.readSchoolEmailWait(USER, storage);
  assert.equal(kept?.email, FIXED);
  assert.equal(waitTs.schoolEmailAsksForCode(kept), true);
  assert.equal(s.$("onbEmailResend").disabled, true, "the 60 s rule starts again");
});

test("'Haven't got it? Continue' finishes like Skip, and the page's own sends keep the record", async () => {
  const storage = memoryStorage();
  const s = show(storage);
  s.$("onbEmailInput").value = FIXED;
  await s.emailSend();
  const kept = waitTs.readSchoolEmailWait(USER, storage);
  assert.equal(kept?.email, FIXED);
  assert.equal(kept?.fromSignup, false, "a send from the step is not sign-up's");
  // The button's click handler is leaveAfterEmail on both labels.
  assert.match(PAGE, /\$\('onbEmailSkip'\)\.addEventListener\('click', \(\) => \{ if \(!isBusy\(\)\) leaveAfterEmail\(\); \}\);/);
});

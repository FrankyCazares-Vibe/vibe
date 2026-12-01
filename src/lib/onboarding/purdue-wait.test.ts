/**
 * Profile setup's Purdue step while it waits for a code (purdue-wait.ts):
 *
 *  - the phone's TypeScript and the desktop page's hand copy
 *    (`public/html/onboarding.html`, PURDUE-WAIT:START to END) answer the same
 *    on every case here. The block is cut out of the page and run as it is;
 *  - the record is the account's own, lasts 6 hours from the send however much
 *    is typed, and holds nothing but the address, the digits and those facts;
 *  - replay never reads, writes or clears it;
 *  - both panels use it: it starts after a send, keeps each digit, comes back
 *    with the panel, and goes when the code works or with "Never mind";
 *  - both say the same words.
 *
 * Read as text: the component is TSX, which node can't load.
 *
 * Run with:
 *   node --test src/lib/onboarding/purdue-wait.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const waitPath = "./purdue-wait.ts";
const copyPath = "../../components/mobile/onboarding/onb-copy.ts";
const lifePath = "../auth/school-code-life.ts";
type Wait = typeof import("./purdue-wait");
const phone = (await import(waitPath)) as Wait;
const { ONB_COPY } = (await import(copyPath)) as typeof import("../../components/mobile/onboarding/onb-copy");
const { SCHOOL_CODE_WINDOW_SEC } = (await import(lifePath)) as typeof import("../auth/school-code-life");

const SRC = new URL("../../", import.meta.url);
const PAGE = readFileSync(new URL("../public/html/onboarding.html", SRC), "utf8");
const STEP = readFileSync(new URL("components/mobile/onboarding/StepCampus.tsx", SRC), "utf8");

const START = "/* PURDUE-WAIT:START */";
const END = "/* PURDUE-WAIT:END */";
assert.equal(PAGE.split(START).length, 2, "one start marker");
assert.equal(PAGE.split(END).length, 2, "one end marker");
const BLOCK = PAGE.slice(PAGE.indexOf(START) + START.length, PAGE.indexOf(END));
const NAMES = [
  "PURDUE_EMAIL_RE",
  "PURDUE_WAIT_KEY",
  "PURDUE_WAIT_MAX_AGE_MS",
  "parsePurdueWait",
  "readPurdueWait",
  "startPurdueWait",
  "keepPurdueCode",
  "clearPurdueWait",
] as const;
const desktop = new Function(`"use strict";${BLOCK}\nreturn { ${NAMES.join(", ")} };`)() as Wait;
const BOTH: [string, Wait][] = [
  ["phone", phone],
  ["desktop", desktop],
];

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const HOUR = 60 * 60 * 1000;

const realNow = Date.now;
function withStore(run: (store: Map<string, string>) => void, broken = false): void {
  const store = new Map<string, string>();
  const refuse = () => {
    throw new Error("storage blocked");
  };
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: broken
      ? { getItem: refuse, setItem: refuse, removeItem: refuse }
      : {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
          removeItem: (k: string) => void store.delete(k),
        },
  });
  try {
    run(store);
  } finally {
    Date.now = realNow;
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
}

test("both copies have the same key, rule and age, and the age is one window of the code", () => {
  assert.equal(desktop.PURDUE_WAIT_KEY, phone.PURDUE_WAIT_KEY);
  assert.equal(String(desktop.PURDUE_EMAIL_RE), String(phone.PURDUE_EMAIL_RE));
  assert.equal(desktop.PURDUE_WAIT_MAX_AGE_MS, phone.PURDUE_WAIT_MAX_AGE_MS);
  assert.equal(phone.PURDUE_WAIT_MAX_AGE_MS, SCHOOL_CODE_WINDOW_SEC * 1000);
  // The page has no second, different rule for a Purdue address.
  assert.equal(PAGE.split("const PURDUE_EMAIL_RE").length, 2);
  assert.doesNotMatch(STEP, /const PURDUE_EMAIL_RE/);
});

test("both copies read every record the same way", () => {
  const now = 1_800_000_000_000;
  const good = { userId: ME, email: "demo@purdue.edu", code: "1234", at: now - HOUR };
  const cases: [string, string | null, string | null | undefined, unknown][] = [
    ["a good one", JSON.stringify(good), ME, good],
    ["sent this moment", JSON.stringify({ ...good, at: now }), ME, { ...good, at: now }],
    ["just inside 6 hours", JSON.stringify({ ...good, at: now - 6 * HOUR + 1 }), ME, { ...good, at: now - 6 * HOUR + 1 }],
    ["6 hours old", JSON.stringify({ ...good, at: now - 6 * HOUR }), ME, null],
    ["from the future", JSON.stringify({ ...good, at: now + 1 }), ME, null],
    ["no time", JSON.stringify({ ...good, at: undefined }), ME, null],
    ["a time that isn't a number", JSON.stringify({ ...good, at: String(now) }), ME, null],
    ["a null time", JSON.stringify({ ...good, at: null }), ME, null],
    ["another account's", JSON.stringify(good), OTHER, null],
    ["no account", JSON.stringify({ ...good, userId: undefined }), ME, null],
    ["replay", JSON.stringify(good), null, null],
    ["no id yet", JSON.stringify(good), undefined, null],
    ["an IU address", JSON.stringify({ ...good, email: "demo@iu.edu" }), ME, null],
    ["a look-alike", JSON.stringify({ ...good, email: "demo@purdue.edu.example.test" }), ME, null],
    ["an address too long to be one", JSON.stringify({ ...good, email: `${"a".repeat(250)}@purdue.edu` }), ME, null],
    ["no address", JSON.stringify({ ...good, email: 7 }), ME, null],
    ["too many digits", JSON.stringify({ ...good, code: "123456789" }), ME, { ...good, code: "" }],
    ["letters for digits", JSON.stringify({ ...good, code: "12ab" }), ME, { ...good, code: "" }],
    ["no digits", JSON.stringify({ ...good, code: undefined }), ME, { ...good, code: "" }],
    ["more than it should hold", JSON.stringify({ ...good, password: "x" }), ME, good],
    ["nothing", null, ME, null],
    ["empty", "", ME, null],
    ["not JSON", "{", ME, null],
    ["null", "null", ME, null],
    ["a word", '"demo"', ME, null],
    ["a list", "[]", ME, null],
  ];
  for (const [name, raw, userId, want] of cases) {
    for (const [which, w] of BOTH) assert.deepEqual(w.parsePurdueWait(raw, userId, now), want, `${which}: ${name}`);
  }
});

test("it starts empty at the send, keeps the digits, and typing never makes it last longer", () => {
  for (const [which, w] of BOTH) {
    withStore((store) => {
      const t0 = 1_800_000_000_000;
      Date.now = () => t0;
      w.startPurdueWait(ME, "demo@purdue.edu");
      Date.now = () => t0 + 5 * HOUR;
      w.keepPurdueCode(ME, "1234");
      const raw = store.get(w.PURDUE_WAIT_KEY) ?? "";
      assert.deepEqual(JSON.parse(raw), { userId: ME, email: "demo@purdue.edu", code: "1234", at: t0 }, which);
      assert.deepEqual(w.readPurdueWait(ME), { userId: ME, email: "demo@purdue.edu", code: "1234", at: t0 }, which);
      assert.equal(w.readPurdueWait(OTHER), null, `${which}: another account`);
      Date.now = () => t0 + 6 * HOUR;
      assert.equal(w.readPurdueWait(ME), null, `${which}: 6 hours after the send`);
      w.keepPurdueCode(ME, "5678");
      assert.equal(store.get(w.PURDUE_WAIT_KEY), raw, `${which}: an old one isn't brought back`);
      // A new code starts again with no digits.
      w.startPurdueWait(ME, "new@purdue.edu");
      assert.deepEqual(w.readPurdueWait(ME), { userId: ME, email: "new@purdue.edu", code: "", at: t0 + 6 * HOUR }, which);
      w.clearPurdueWait(ME);
      assert.equal(store.size, 0, `${which}: cleared`);
      // Typing on its own never makes a record.
      w.keepPurdueCode(ME, "12");
      assert.equal(store.size, 0, which);
    });
  }
});

test("replay, or no account, never reads, writes or clears anything", () => {
  for (const [which, w] of BOTH) {
    withStore((store) => {
      for (const nobody of [null, undefined, ""]) {
        w.startPurdueWait(nobody, "demo@purdue.edu");
        w.keepPurdueCode(nobody, "12");
        assert.equal(store.size, 0, which);
      }
      w.startPurdueWait(ME, "demo@purdue.edu");
      w.keepPurdueCode(ME, "12");
      const raw = store.get(w.PURDUE_WAIT_KEY);
      for (const nobody of [null, undefined, ""]) {
        assert.equal(w.readPurdueWait(nobody), null, which);
        w.keepPurdueCode(nobody, "99");
        w.clearPurdueWait(nobody);
      }
      assert.equal(store.get(w.PURDUE_WAIT_KEY), raw, `${which}: a real one is left alone`);
    });
  }
});

test("missing or blocked storage keeps nothing and never throws", () => {
  const all = (w: Wait, which: string) => {
    w.startPurdueWait(ME, "demo@purdue.edu");
    w.keepPurdueCode(ME, "12");
    assert.equal(w.readPurdueWait(ME), null, which);
    w.clearPurdueWait(ME);
  };
  for (const [which, w] of BOTH) {
    all(w, `${which}: none`);
    withStore(() => all(w, `${which}: blocked`), true);
  }
});

/** The text between two marks, in order. */
function between(src: string, from: string, to: string): string {
  const a = src.indexOf(from);
  assert.ok(a >= 0, from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(b > a, to);
  return src.slice(a, b);
}

test("the phone's panel uses it: back on mount, started by a send, and cleared when done", () => {
  const panel = STEP.slice(STEP.indexOf("function PurdueSwitch("));
  assert.match(STEP, /userId=\{replay \? undefined : p\.userId\}/);
  assert.match(readFileSync(new URL("components/mobile/OnboardingMobile.tsx", SRC), "utf8"), /<StepCampus\s+userId=\{userId\}/);
  assert.match(panel, /const \[kept\] = useState\(\(\) => readPurdueWait\(userId\)\);/);
  assert.match(panel, /setOpen\] = useState\(kept !== null\)/);
  assert.match(panel, /setEmail\] = useState\(kept\?\.email \?\? ""\)/);
  assert.match(panel, /setCode\] = useState\(kept\?\.code \?\? ""\)/);
  assert.match(panel, /setSent\] = useState\(kept !== null\)/);
  assert.match(between(panel, "const close =", "};"), /^const close = \(\) => \{\s+clearPurdueWait\(userId\);/);
  assert.match(between(panel, "const reread =", "const send ="), /^const reread = async \(\) => \{\s+clearPurdueWait\(userId\);/);
  // Started only once the send worked, with the address it went to.
  const send = between(panel, "const send =", "const verify =");
  assert.ok(send.indexOf("if (!r.ok)") < send.indexOf("startPurdueWait(userId, schoolEmail);"));
  assert.equal(panel.split("startPurdueWait(").length, 2);
  assert.match(panel, /setCode\(digits\);\s+keepPurdueCode\(userId, digits\);/);
});

test("the desktop page's panel uses it the same way", () => {
  const js = PAGE.slice(PAGE.indexOf(END));
  assert.match(js, /const PURDUE_WAIT_USER = IS_REPLAY \? null : ONB_USER_ID;/);
  const render = between(js, "function renderPurdue()", "function hidePurdue()");
  // Another campus hides it; Indianapolis, or a reload, brings it back.
  assert.match(render, /&& !onb\.purdue\.verifying\) hidePurdue\(\);\s+if \(show && !onb\.purdue\.open\) restorePurdue\(\);/);
  assert.doesNotMatch(render, /closePurdue|clearPurdueWait/);
  assert.doesNotMatch(between(js, "function hidePurdue()", "function restorePurdue()"), /clearPurdueWait/);
  const restore = between(js, "function restorePurdue()", "function closePurdue()");
  assert.match(restore, /const kept = readPurdueWait\(PURDUE_WAIT_USER\);\s+if \(!kept\) return;/);
  assert.match(restore, /open: true, sent: true/);
  assert.match(restore, /\$\('onbPurdueEmail'\)\.value = kept\.email;\s+\$\('onbPurdueCode'\)\.value = kept\.code;/);
  assert.match(js, /function closePurdue\(\) \{\s+clearPurdueWait\(PURDUE_WAIT_USER\);\s+hidePurdue\(\);\s+\}/);
  assert.match(js, /async function rereadCampuses\(\) \{\s+clearPurdueWait\(PURDUE_WAIT_USER\);/);
  const send = between(js, "async function purdueSend()", "async function purdueVerify()");
  assert.ok(send.indexOf("if (!r.ok)") < send.indexOf("startPurdueWait(PURDUE_WAIT_USER, schoolEmail);"));
  assert.equal(js.split("startPurdueWait(").length, 2);
  assert.match(js, /\.slice\(0, 8\);\s+keepPurdueCode\(PURDUE_WAIT_USER, e\.target\.value\);/);
});

test("both panels say the same words, and they fit 'Check Junk first'", () => {
  for (const [key, words] of Object.entries(ONB_COPY.campus)) {
    assert.ok(PAGE.includes(`\n    ${key}: ${JSON.stringify(words)},\n`), `the page's campus.${key}`);
  }
  assert.equal(ONB_COPY.campus.switchSent, "Check your Purdue email for the code.");
  // Nothing on either panel says a new code cancels the last one: these don't.
  const pagePanel = between(PAGE, 'id="onbPurdueSwitch"', 'id="onbPurdueCancel"');
  const phonePanel = STEP.slice(STEP.indexOf("function PurdueSwitch("));
  for (const panel of [pagePanel, phonePanel, Object.values(ONB_COPY.campus).join("\n")]) {
    assert.doesNotMatch(panel, /\bcancels\b|only the newest|school inbox/i);
  }
});

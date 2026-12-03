/**
 * What a screen that waits for a code keeps while someone is in their inbox
 * (waiting-code.ts), on a stand-in sessionStorage:
 *
 *  - the address, the digits and the screen's own facts come back;
 *  - nothing else is ever written, whatever is passed in: no password, no
 *    access code, no club link's code;
 *  - digits never move to another address or another screen;
 *  - it ends after an hour, when the code works, and on the way back;
 *  - damaged, future or foreign records are ignored, and blocked storage
 *    never throws;
 *  - and the pages use it: the waiting screens come back, and the Privacy
 *    Policy says so.
 *
 * Run with:
 *   node --test src/lib/auth/waiting-code.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { beforeEach, test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("waiting-code.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

class FakeStorage {
  readonly items = new Map<string, string>();
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, v);
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
}
let tab = new FakeStorage();
let browser = new FakeStorage();
const globals = globalThis as Record<string, unknown>;
const setStorage = (name: "sessionStorage" | "localStorage", value: () => unknown) =>
  Object.defineProperty(globals, name, { configurable: true, get: value });

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const waitingPath = "./waiting-code.ts";
const pendingPath = "./pending-signup.ts";
const w = (await import(waitingPath)) as typeof import("./waiting-code");
const { clearPendingSignup, rememberPendingSignup } = (await import(pendingPath)) as typeof import("./pending-signup");

const SRC = new URL("../../", import.meta.url);
const page = (file: string) => readFileSync(new URL(file, SRC), "utf8").replace(/\s+/g, " ");
const realNow = Date.now;

beforeEach(() => {
  Date.now = realNow;
  tab = new FakeStorage();
  browser = new FakeStorage();
  setStorage("sessionStorage", () => tab);
  setStorage("localStorage", () => browser);
});

test("a reload brings back the address, the digits and the screen's own facts", () => {
  w.saveWaiting("signup", { email: " demo@iu.edu ", code: "", since: realNow() - 5000, sentNow: false, codeTied: true });
  w.saveWaiting("signup", { code: "1234" });
  const back = w.readWaiting("signup");
  assert.equal(back?.email, "demo@iu.edu");
  assert.equal(back?.code, "1234");
  assert.equal(back?.sentNow, false);
  assert.equal(back?.codeTied, true);
  assert.ok(back && back.since <= realNow() - 5000, "the one-minute note keeps its own time");
  assert.equal(browser.items.size, 0, "this tab only, never localStorage");
});

test("only those facts are ever written: never a password, an access code or a club link's code", () => {
  const extra = {
    email: "demo@iu.edu",
    code: "12345678",
    password: "Local-test-value-123",
    accessCode: "VIBE-7KQ2-M9XD",
    club: "TESTCLUBCODE0000",
  };
  for (const screen of w.WAITING_SCREENS) w.saveWaiting(screen, extra as never);
  const stored = [...tab.items.entries()].flat().join(" ");
  assert.doesNotMatch(stored, /Local-test-value|password|7KQ2|accessCode|TESTCLUB|"club"/);
  for (const raw of tab.items.values()) {
    assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ["at", "code", "codeTied", "email", "link", "resent", "sentNow", "since"]);
  }
  // Nothing in the module or the form hands it one either.
  assert.doesNotMatch(page("lib/auth/waiting-code.ts").replace(/\/\*[\s\S]*?\*\//g, ""), /password|accessCode/i);
  for (const [file, calls] of [["app/auth/signup/signup-form.tsx", 1], ["app/auth/login/page.tsx", 1]] as const) {
    const saves = page(file).match(/saveWaiting\([^;]*;/g) ?? [];
    assert.equal(saves.length, calls, file);
    for (const save of saves) assert.doesNotMatch(save, /password|accessCode|club\.code/, `${file}: ${save}`);
  }
});

test("digits stay with their address and their screen", () => {
  w.saveWaiting("signup", { email: "demo@iu.edu", code: "1234" });
  assert.equal(w.readWaiting("login"), null);
  w.saveWaiting("signup", { email: "DEMO@iu.edu" });
  assert.equal(w.readWaiting("signup")?.code, "1234", "the same address in capitals keeps them");
  w.saveWaiting("signup", { email: "other@iu.edu" });
  assert.equal(w.readWaiting("signup")?.code, "", "another address starts empty");
  assert.equal(w.readWaiting("signup")?.codeTied, false);
  // The code box checks the address again before it shows any digits.
  assert.match(
    page("components/auth/ConfirmCodeForm.tsx"),
    /if \(!codeTouched && code === "" && saved\?\.code && isSameEmail\(saved\.email, target\)\) \{ setCode\(saved\.code\); \}/,
  );
});

test("it ends an hour after the last change, and a new code starts a fresh hour", () => {
  const start = realNow();
  Date.now = () => start;
  w.saveWaiting("signup", { email: "demo@iu.edu", code: "12" });
  w.saveWaiting("login", { email: "other@iu.edu" });
  Date.now = () => start + w.WAITING_MAX_AGE_MS;
  assert.equal(w.readWaiting("signup")?.code, "12", "still there at exactly an hour");
  w.noteResend("Demo@IU.edu");
  Date.now = () => start + w.WAITING_MAX_AGE_MS + 1;
  assert.equal(w.readWaiting("signup")?.code, "12", "a resend to that address kept it");
  assert.equal(w.readWaiting("login"), null, "and only that address");
  Date.now = () => start + 2 * w.WAITING_MAX_AGE_MS + 1;
  assert.equal(w.readWaiting("signup"), null);
  w.noteResend("demo@iu.edu");
  assert.equal(w.readWaiting("signup"), null, "a resend never brings an old one back");
  assert.equal(w.WAITING_MAX_AGE_MS, 60 * 60 * 1000);
});

test("a limit, then a resend that worked: it points at the newest email, after a reload too", () => {
  // Signing up again within a minute sent nothing, so it points at the earlier email.
  w.saveWaiting("signup", { email: "demo@iu.edu", code: "", since: realNow(), sentNow: false, resent: false, codeTied: false });
  const limited = w.readWaiting("signup");
  assert.ok(limited);
  assert.equal(w.waitingFor(limited), "earlier");
  // Then a new email goes out, which cancels the earlier one's code. A
  // reload reads the record from the tab, so that says the newest too.
  w.noteResend("Demo@IU.edu");
  const after = w.parseWaiting(w.readWaitingRaw("signup"));
  assert.ok(after);
  assert.equal(after.resent, true);
  assert.equal(w.waitingFor(after), "newest");
  // Typing digits afterwards doesn't undo it, and another address starts clean.
  w.saveWaiting("signup", { email: "demo@iu.edu", code: "12" });
  assert.equal(w.readWaiting("signup")?.resent, true);
  w.saveWaiting("signup", { email: "other@iu.edu" });
  assert.equal(w.readWaiting("signup")?.resent, false);
});

test("a resend from any screen updates every screen that waits for that address, and no other", () => {
  for (const screen of w.WAITING_SCREENS) w.saveWaiting(screen, { email: "demo@iu.edu", code: "", sentNow: true });
  w.saveWaiting("club", { email: "other@iu.edu", code: "", sentNow: true });
  w.noteResend("demo@iu.edu");
  assert.deepEqual(
    w.WAITING_SCREENS.map((screen) => [screen, w.readWaiting(screen)?.resent]),
    [["signup", true], ["club", false], ["login", true], ["confirm", true]],
  );
  // It never makes a record for a screen that isn't waiting.
  w.clearWaiting();
  w.noteResend("demo@iu.edu");
  assert.equal(tab.items.size, 0);
});

test("the sign-up screen shows that line and changes it only after a send that worked", () => {
  const form = page("app/auth/signup/signup-form.tsx");
  assert.match(form, /\{waitingFor\(pending\) === "newest" \? \( <> Type the 8-digit code from the newest email we sent to\{" "\} <strong>\{pending\.email\}<\/strong>/);
  assert.match(form, /onSent=\{\(\) => setPending\(\(p\) => \(p \? \{ \.\.\.p, resent: true \} : p\)\)\}/);
  assert.match(form, /resent: kept\.resent,/, "a reload brings it back");
  assert.match(form, /saveWaiting\(waitingScreen, \{ email: address, code: "", since, sentNow, resent: false, codeTied, link: waitingLink \}\)/, "each sign-up starts clean");
  // One call, after the failures have all returned.
  const resend = page("components/auth/ResendConfirmation.tsx");
  assert.equal(resend.split("onSent?.(").length - 1, 1);
  const sent = resend.indexOf("onSent?.(target);");
  assert.ok(resend.indexOf("if (sendErr) {") < sent && resend.indexOf("setSentTo(target);") < sent && sent < resend.indexOf("} catch {", sent));
});

test("a club link's screen comes back on that link and no other, and its code is never kept", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  w.saveWaiting("club", { email: "demo@iu.edu", code: "", link: A });
  w.saveWaiting("club", { email: "demo@iu.edu", code: "12" });
  w.noteResend("demo@iu.edu");
  assert.equal(w.readWaiting("club")?.link, A, "typing and a resend keep the link");
  w.saveWaiting("club", { email: "other@iu.edu" });
  assert.equal(w.readWaiting("club")?.link, "", "another address starts clean");
  const form = page("app/auth/signup/signup-form.tsx");
  assert.match(form, /const waitingLink = club\?\.linkId \?\? "";/);
  assert.match(form, /if \(!kept\?\.email \|\| kept\.link !== link\) return null;/);
  // The club link page draws the quick start now: the link's code goes to the
  // server with the new account, never a waiting code or an address.
  const clubPage = page("app/c/[code]/page.tsx");
  assert.match(clubPage, /<QuickStart\s+open=\{await isSignupOpen\(null\)\}\s+club=\{\{ code, kind: link\.kind, name: club\.name \}\}/);
  assert.ok(!clubPage.includes("SignupForm"), "the old form is gone from the club link page");
});

test("the code working, or going back, forgets every screen", () => {
  rememberPendingSignup("demo@iu.edu");
  for (const screen of w.WAITING_SCREENS) w.saveWaiting(screen, { email: "demo@iu.edu", code: "1234" });
  w.clearWaiting("login");
  assert.equal(w.readWaiting("login"), null);
  assert.equal(w.readWaiting("signup")?.code, "1234");
  clearPendingSignup();
  assert.deepEqual([tab.items.size, browser.items.size], [0, 0]);
  // The code box and "Go back and fix it" both call it.
  assert.ok((page("components/auth/ConfirmCodeForm.tsx").match(/clearPendingSignup\(\);/g) ?? []).length >= 2);
  const form = page("app/auth/signup/signup-form.tsx");
  assert.match(form.slice(form.indexOf("function onFixAddress() {")), /^function onFixAddress\(\) \{ clearPendingSignup\(\);/);
});

test("damaged, future and foreign records are ignored", () => {
  const now = realNow();
  const good = { email: "demo@iu.edu", code: "1234", since: now, sentNow: true, codeTied: false, at: now };
  assert.equal(w.parseWaiting(JSON.stringify(good), now)?.code, "1234");
  for (const [why, raw] of [
    ["nothing", null],
    ["empty", ""],
    ["not JSON", "{oops"],
    ["null", "null"],
    ["a list", "[]"],
    ["no time", JSON.stringify({ ...good, at: undefined })],
    ["a time that isn't a number", JSON.stringify({ ...good, at: "now" })],
    ["from the future", JSON.stringify({ ...good, at: now + 60_000 })],
    ["letters in the code", JSON.stringify({ ...good, code: "12ab" })],
    ["markup in the code", JSON.stringify({ ...good, code: "<b>1</b>" })],
    ["too many digits", JSON.stringify({ ...good, code: "123456789" })],
    ["a code that isn't text", JSON.stringify({ ...good, code: 1234 })],
    ["an address that isn't text", JSON.stringify({ ...good, email: 7 })],
    ["an address too long to be one", JSON.stringify({ ...good, email: `${"a".repeat(260)}@iu.edu` })],
  ] as const) {
    assert.equal(w.parseWaiting(raw, now), null, why);
  }
  // Digits that aren't a code are never written either.
  w.saveWaiting("signup", { email: "demo@iu.edu", code: "12" });
  w.saveWaiting("signup", { code: "not a code" });
  assert.equal(w.readWaiting("signup")?.code, "12");
});

test("missing or blocked storage keeps nothing and never throws", () => {
  const blocked = () => {
    throw new Error("SecurityError");
  };
  for (const storage of [() => undefined, blocked, () => ({ getItem: blocked, setItem: blocked, removeItem: blocked })]) {
    setStorage("sessionStorage", storage);
    setStorage("localStorage", storage);
    w.saveWaiting("signup", { email: "demo@iu.edu", code: "1234" });
    assert.equal(w.readWaiting("signup"), null);
    w.noteResend("demo@iu.edu");
    w.clearWaiting();
    clearPendingSignup();
  }
});

test("each waiting screen comes back, and after a reload asks for a password rather than keeping one", () => {
  const form = page("app/auth/signup/signup-form.tsx");
  assert.match(form, /const waitingScreen: WaitingScreen = club \? "club" : "signup";/);
  assert.match(form, /setWaitingRead\(true\); setPending\(keptPending\(waitingRaw, waitingLink\)\);/);
  assert.match(form, /screen=\{waitingScreen\}/);
  assert.match(form, /if \(!password\) return choosePasswordHref\(POST_EMAIL_CONFIRM_PATH\);/);
  const login = page("app/auth/login/page.tsx");
  assert.match(login, /useWaitingRaw\("login"\)/);
  assert.match(login, /screen="login"/);
  assert.match(login, /if \(unconfirmed\) saveWaiting\("login", \{ email: address \}\); else clearWaiting\("login"\);/);
  // Signing in clears every screen's record, not only Log in's own.
  assert.match(login, /matchedPassword\.current = ""; \/\/ Signed in, [^;]* clearWaiting\(\); if \(!signData\.session\)/);
  assert.equal(login.split("clearWaiting(").length - 1, 2, "and nothing else clears them, so a failed sign-in keeps the rest");
  const recovery = page("components/auth/EmailLinkProblem.tsx");
  assert.equal(recovery.split('screen="confirm"').length - 1, 1);
  assert.match(recovery, /const \[restored, setRestored\] = useState\(false\);/);
  assert.match(page("components/auth/ResendConfirmation.tsx"), /noteResend\(target\);/);
});

test("the school step's own record keeps digits only for that account and address", () => {
  const step = page("app/auth/school-email/page.tsx");
  assert.match(step, /r\.userId !== userId/);
  assert.match(step, /if \(record && record\.sentTo === sentTo\) rememberSent\(\{ \.\.\.record, code \}\);/);
  assert.match(step, /typeof r\.code === "string" && \/\^\\d\{0,8\}\$\/\.test\(r\.code\) \? r\.code : ""/);
  assert.match(step, /setCode\(sent\.code\); setHaveCode\(sent\.haveCode\);/);
  assert.match(step, /rememberTyped\(userId, sentTo, typed\);/);
  assert.match(step, /window\.sessionStorage\.setItem\(SENT_KEY/);
  assert.doesNotMatch(step, /localStorage/);
});

test("the Privacy Policy says what a waiting screen keeps, the page and the text alike", () => {
  const says = [
    "While a screen waits for the code that confirms a new account or adds a school email, that browser tab also keeps the email address and any digits of the code you have typed",
    "They are removed when the code works or when you go back to change the address",
    "Vibe stops using them an hour after they last change, or after 6 hours on a screen that adds a school email to your account.",
    "Your password is never kept there.",
  ];
  for (const file of [
    "app/legal/privacy/sections-6-8.tsx",
    "../handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md",
  ]) {
    for (const line of says) assert.ok(page(file).includes(line), `${file}: ${line}`);
  }
});

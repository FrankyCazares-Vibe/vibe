/**
 * Desktop onboarding (`public/html/onboarding.html`, the classic page): the
 * toast for a profile refusal that isn't about one field (a blocked word, a
 * busy server) closes once the next profile save works, so it never sits
 * over step 4. The phone's twin is profile-toast.ts.
 *
 *  1. window.vibeToast (public/html/_persistence.js) returns the id of the
 *     toast on screen, and window.vibeToastClose(id) closes that toast only
 *     while it is still the one on screen;
 *  2. the page's toastProfileFailure keeps that id, and closeProfileToast
 *     closes it: a good Continue does, a newer toast stays;
 *  3. Finish and the skip sheet's Save & skip close it after a good save too.
 *
 * Run with:
 *   node --test src/lib/onboarding/static-onboarding-profile-toast.test.ts
 *
 * The toast code is the real file's, run in a small stand-in page (no
 * browser). The page's functions are cut out of onboarding.html, as
 * static-onboarding-clubs.test.ts does.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const SRC_ROOT = new URL("../../", import.meta.url);
const PAGE = readFileSync(new URL("../public/html/onboarding.html", SRC_ROOT), "utf8");
const PERSISTENCE = readFileSync(new URL("../public/html/_persistence.js", SRC_ROOT), "utf8");

type Style = Record<string, string>;
type FakeEl = { style: Style; textContent: string; isConnected: boolean; children: FakeEl[]; attrs: Record<string, string> };

/** The feedback block of _persistence.js (vibeToast, vibeRequest, …), run on a stand-in page. */
function feedback() {
  const start = PERSISTENCE.indexOf("(function vibeFeedbackInit() {");
  const end = PERSISTENCE.indexOf("})();", start);
  assert.ok(start >= 0 && end > start, "_persistence.js has its feedback block");
  const made: FakeEl[] = [];
  const element = (): FakeEl & Record<string, unknown> => {
    let text = "";
    const el = {
      style: {} as Style,
      // As in a browser: setting the text drops the children.
      get textContent() {
        return text + el.children.map((c) => c.textContent).join("");
      },
      set textContent(v: string) {
        text = v;
        el.children = [];
      },
      isConnected: true,
      children: [] as FakeEl[],
      attrs: {} as Record<string, string>,
      offsetWidth: 0,
      setAttribute(k: string, v: string) {
        el.attrs[k] = v;
      },
      appendChild(child: FakeEl) {
        el.children.push(child);
        return child;
      },
      addEventListener() {},
    };
    made.push(el);
    return el;
  };
  const document = { createElement: element, body: element(), documentElement: element() };
  const window: Record<string, unknown> = {};
  const context = vm.createContext({
    window,
    document,
    navigator: { userAgent: "test" },
    location: { pathname: "/html/onboarding.html", search: "" },
    // Timers that never fire: a toast stays up until it is closed.
    setTimeout: () => 1,
    clearTimeout: () => {},
    Date,
    Headers: class {},
  });
  vm.runInContext(PERSISTENCE.slice(start, end + "})();".length), context);
  const toast = window.vibeToast as (message: unknown, opts?: Record<string, unknown>) => number;
  const close = window.vibeToastClose as (id: number) => void;
  /** The words on screen, or null when no toast shows. */
  const onScreen = (): string | null => {
    const box = made.find((el) => el.attrs.role === "alert" || el.attrs.role === "status");
    if (!box || box.style.opacity !== "1") return null;
    return box.textContent.trim() || null;
  };
  return { window, toast, close, onScreen };
}

let n = 0;
/** Words the 1.5 s same-words rule never drops. */
const fresh = (words: string) => `${words} (${++n})`;

test("vibeToast returns the id of its toast, and vibeToastClose closes only that one", () => {
  const { toast, close, onScreen } = feedback();
  const first = fresh("That includes words that aren't allowed on Vibe.");
  const a = toast(first, { tone: "error" });
  assert.ok(Number.isInteger(a) && a > 0);
  assert.equal(onScreen(), first);
  close(a);
  assert.equal(onScreen(), null);

  // A newer toast stays when the older id is closed.
  const b = toast(fresh("Couldn't save your profile."), { tone: "error" });
  const newer = fresh("Saved.");
  const c = toast(newer);
  assert.notEqual(b, c);
  close(b);
  assert.equal(onScreen(), newer);
  close(c);
  assert.equal(onScreen(), null);
});

test("no words show nothing and return 0; the same words again at once return the toast on screen", () => {
  const { toast, close, onScreen } = feedback();
  assert.equal(toast(""), 0);
  assert.equal(toast(null), 0);
  const words = fresh("Too many tries.");
  const a = toast(words, { tone: "error" });
  assert.equal(toast(words, { tone: "error" }), a);
  close(a);
  assert.equal(onScreen(), null);
  // Closing nothing, or an old id again, does nothing.
  close(0);
  close(a);
  const other = fresh("Copied.");
  toast(other);
  close(a);
  assert.equal(onScreen(), other);
});

/** A top-level function of the page, as written (it ends at the first line that is just `}`). */
function cutFunction(name: string): string {
  const found = PAGE.match(new RegExp(`^(?:async )?function ${name}\\(.*?^\\}$`, "ms"));
  assert.ok(found, `onboarding.html has no top-level function ${name}`);
  return found[0];
}

type Answer = { ok: boolean; code?: string; error?: string; message?: string; action?: unknown };

/** The page's continueProfile with its own toastProfileFailure and closeProfileToast, on the real toast. */
function step3(answers: Answer[]) {
  const fb = feedback();
  const moved: number[] = [];
  const deps: Record<string, unknown> = {
    window: fb.window,
    onb: { identitySaved: false, profileDirty: true },
    IS_REPLAY: false,
    isBusy: () => false,
    checkIdentity: () => null,
    setBusy: () => {},
    postProfile: async () => answers.shift(),
    showProfileFieldError: () => null,
    goForward: (s: number) => void moved.push(s),
    toastFailure: () => assert.fail("a profile refusal goes through toastProfileFailure"),
    $: () => ({ focus() {} }),
  };
  const declared = PAGE.match(/^let profileToastId = 0;$/m);
  assert.ok(declared, "the page keeps the refusal toast's id");
  const source = [declared[0], cutFunction("toastProfileFailure"), cutFunction("closeProfileToast"), cutFunction("continueProfile")].join("\n");
  const api = new Function(...Object.keys(deps), `${source}\nreturn { continueProfile };`)(...Object.values(deps)) as {
    continueProfile: () => Promise<void>;
  };
  return { ...fb, moved, continueProfile: api.continueProfile };
}

test("a refusal's toast closes when the next Continue saves, and step 4 opens without it", async () => {
  const blocked = fresh("That includes words that aren't allowed on Vibe. Edit it and try again.");
  const s = step3([{ ok: false, code: "content_blocked", message: blocked }, { ok: true }]);
  await s.continueProfile();
  assert.equal(s.onScreen(), blocked);
  assert.deepEqual(s.moved, []);
  await s.continueProfile();
  assert.deepEqual(s.moved, [4]);
  assert.equal(s.onScreen(), null);
});

test("profile_invalid shows the server's own words, and closes the same way", async () => {
  const words = fresh("Bio is too long.");
  const s = step3([{ ok: false, code: "profile_invalid", error: words, message: "Couldn't save." }, { ok: true }]);
  await s.continueProfile();
  assert.equal(s.onScreen(), words);
  await s.continueProfile();
  assert.equal(s.onScreen(), null);
});

test("a newer toast stays after a good save", async () => {
  const s = step3([{ ok: false, code: "content_blocked", message: fresh("Not allowed.") }, { ok: true }]);
  await s.continueProfile();
  const newer = fresh("Couldn't save your campus.");
  s.toast(newer, { tone: "error" });
  await s.continueProfile();
  assert.equal(s.onScreen(), newer);
});

test("Finish and Save & skip close it after a good profile save too", () => {
  const flat = PAGE.replace(/\s+/g, " ");
  const goodSaves = flat.match(
    /const rp = await postProfile\(\); if \(!rp\.ok\) \{ [^}]*else toastProfileFailure\(rp\);[^}]*\} closeProfileToast\(\); onb\.identitySaved = true; onb\.profileDirty = false;/g,
  );
  assert.equal(goodSaves?.length, 2, "Finish and Save & skip");
  assert.equal(flat.split("closeProfileToast();").length - 1, 3, "Continue, Finish and Save & skip");
});

/**
 * Phone onboarding: the toast for a profile refusal that isn't about one
 * field (content_blocked, profile_invalid, a busy server) goes once it is out
 * of date, so it never sits over the next step.
 *
 *  1. profileToast (profile-toast.ts) keeps the id of the toast it showed,
 *     and `close` takes that toast away, never a newer one; `atStep` closes
 *     it on a forward step and keeps it on Back;
 *  2. OnboardingMobile shows every such refusal through it, and closes it
 *     on a forward step (never on Back) and when the next profile save works
 *     (Continue, Finish and Save & skip).
 *
 * Run with:
 *   node --test src/components/mobile/onboarding/profile-toast.test.ts
 *
 * The real toast store (src/lib/feedback/toast.ts) is used. It only shows a
 * toast in a browser, so `window` is set before it loads.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { after, beforeEach, test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("profile-toast.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

(globalThis as { window?: unknown }).window = globalThis;

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const storePath = "../../../lib/feedback/toast.ts";
const helperPath = "./profile-toast.ts";
const store = (await import(storePath)) as typeof import("../../../lib/feedback/toast");
const { profileToast } = (await import(helperPath)) as typeof import("./profile-toast");

const onScreen = () => store.getToastSnapshot()?.message ?? null;
let n = 0;
/** A message the store's 1.5 s same-words rule never drops. */
const fresh = (words: string) => `${words} (${++n})`;

beforeEach(() => store.dismissToast());
after(() => store.dismissToast());

test("close takes away the toast it showed", () => {
  const refusal = profileToast();
  const words = fresh("That includes words that aren't allowed on Vibe.");
  refusal.show({ message: words, tone: "error" });
  assert.equal(onScreen(), words);
  refusal.close();
  assert.equal(onScreen(), null);
});

test("close leaves a newer toast alone", () => {
  const refusal = profileToast();
  refusal.show({ message: fresh("Couldn't save your profile."), tone: "error" });
  const newer = fresh("Couldn't save your campus.");
  store.toast({ message: newer, tone: "error" });
  refusal.close();
  assert.equal(onScreen(), newer);
});

test("close with nothing shown, or twice, does nothing", () => {
  const refusal = profileToast();
  const other = fresh("Saved.");
  store.toast(other);
  refusal.close();
  assert.equal(onScreen(), other);
  refusal.show({ message: fresh("Couldn't save your profile."), tone: "error" });
  refusal.close();
  store.toast(other + " again");
  refusal.close();
  assert.equal(onScreen(), other + " again");
});

test("the same words again at once are still the toast it closes", () => {
  const refusal = profileToast();
  const words = fresh("Too many tries.");
  refusal.show({ message: words, tone: "error" });
  refusal.show({ message: words, tone: "error" });
  assert.equal(onScreen(), words);
  refusal.close();
  assert.equal(onScreen(), null);
});

test("a forward step closes it, and Back keeps it", () => {
  const refusal = profileToast();
  refusal.atStep(6);
  const words = fresh("That includes words that aren't allowed on Vibe.");
  refusal.show({ message: words, tone: "error" });
  // Back from Finish toward the bio: the toast still says what to fix.
  refusal.atStep(5);
  refusal.atStep(4);
  refusal.atStep(4);
  assert.equal(onScreen(), words);
  // Forward again: out of date.
  refusal.atStep(5);
  assert.equal(onScreen(), null);
});

test("the first step it sees, and the same step again, close nothing", () => {
  const refusal = profileToast();
  const words = fresh("Couldn't save your profile.");
  refusal.show({ message: words, tone: "error" });
  refusal.atStep(3);
  refusal.atStep(3);
  assert.equal(onScreen(), words);
  refusal.atStep(4);
  assert.equal(onScreen(), null);
});

test("phone onboarding shows a profile refusal through it, and closes it on a forward step and a good save", () => {
  const flow = readFileSync(new URL("../OnboardingMobile.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  const at = flow.indexOf("const toastProfileFailure = (r: VibeFailure) => {");
  assert.ok(at > 0, "toastProfileFailure is there");
  const body = flow.slice(at, flow.indexOf("};", at));
  assert.equal(body.match(/refusalToast\.show\(/g)?.length, 2, "both of its toasts keep their id");
  assert.doesNotMatch(body, /[^.]toast\(/, "no toast without an id");
  assert.match(flow, /const \[refusalToast\] = useState\(profileToast\);/);
  // Every step change goes through atStep, which closes it only on a forward step.
  assert.match(flow, /useEffect\(\(\) => \{ refusalToast\.atStep\(step\); \}, \[step, refusalToast\]\);/);
  assert.equal(flow.split("refusalToast.close()").length - 1, 3, "Continue, Finish and Save & skip");
  // Continue, then Finish, then Save & skip: a good profile save closes it.
  assert.match(flow, /const r = await postProfile\(\);[^}]*if \(r\.ok\) \{ refusalToast\.close\(\);/);
  const goodSaves = flow.match(/else toastProfileFailure\(rp\);[^}]*(?:return; )?\} refusalToast\.close\(\); setIdentitySaved\(true\);/g);
  assert.equal(goodSaves?.length, 2, "Finish and Save & skip");
});

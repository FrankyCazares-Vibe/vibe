/**
 * The toast store's same-words rule (toast.ts): the same message again
 * within 1.5 s is dropped while the first is still on screen (a double tap,
 * one refusal per recipient in a send loop). Once the toast is closed early
 * (its close, a tap on it, or phone onboarding taking a stale refusal away
 * on a forward step), the same words right after show again: before, that
 * second refusal was dropped and nothing was said.
 *
 * Run with:
 *   node --test src/lib/feedback/toast.test.ts
 *
 * The store only shows a toast in a browser, so `window` is set before it
 * loads.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { after, beforeEach, test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("toast.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

(globalThis as { window?: unknown }).window = globalThis;

// Specifiers in variables, so the type checker leaves the `.ts` paths alone.
const storePath = "./toast.ts";
const helperPath = "../../components/mobile/onboarding/profile-toast.ts";
const store = (await import(storePath)) as typeof import("./toast");
const { profileToast } = (await import(helperPath)) as typeof import("../../components/mobile/onboarding/profile-toast");

const onScreen = () => store.getToastSnapshot();
const REFUSAL = "That includes words that aren't allowed on Vibe.";

beforeEach(() => store.dismissToast());
after(() => store.dismissToast());

test("the same words again while the toast is on screen are dropped", () => {
  store.toast({ message: REFUSAL, tone: "error" });
  const first = onScreen();
  assert.equal(first?.message, REFUSAL);
  store.toast({ message: REFUSAL, tone: "error" });
  assert.equal(onScreen()?.id, first?.id, "the same toast, not a new one");
});

test("closed early, the same words right after show again", () => {
  store.toast({ message: REFUSAL, tone: "error" });
  const first = onScreen();
  store.dismissToast();
  assert.equal(onScreen(), null);
  store.toast({ message: REFUSAL, tone: "error" });
  const again = onScreen();
  assert.equal(again?.message, REFUSAL);
  assert.notEqual(again?.id, first?.id, "a new toast");
});

test("phone onboarding: a refusal taken away on a forward step, then the same refusal, shows", () => {
  const refusal = profileToast();
  refusal.atStep(6);
  refusal.show({ message: REFUSAL, tone: "error" });
  refusal.atStep(5); // Back keeps it.
  assert.equal(onScreen()?.message, REFUSAL);
  refusal.atStep(6); // Continue closes it.
  assert.equal(onScreen(), null);
  refusal.show({ message: REFUSAL, tone: "error" }); // Finish is refused again at once.
  assert.equal(onScreen()?.message, REFUSAL);
});

test("after it shows again, a double tap is still dropped", () => {
  store.toast({ message: REFUSAL, tone: "error" });
  store.dismissToast();
  store.toast({ message: REFUSAL, tone: "error" });
  const again = onScreen();
  store.toast({ message: REFUSAL, tone: "error" });
  assert.equal(onScreen()?.id, again?.id);
});

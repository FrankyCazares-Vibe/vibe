/**
 * D8 on a club link page (school-confirm-link.ts): which refusal asks for the
 * school email, and the confirm link that comes back to the page.
 *
 * Run with:
 *   node --test src/app/c/school-confirm-link.test.ts
 */
import assert from "node:assert/strict";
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

const specifier = "./school-confirm-link.ts";
const L = (await import(specifier)) as typeof import("./school-confirm-link");
const copySpec = "../../lib/orgs/join-copy.ts";
const copy = (await import(copySpec)) as typeof import("../../lib/orgs/join-copy");

test("only the redeem route's D8 409 asks for the school email", () => {
  const body = copy.schoolConfirmRefusal("setupLink");
  assert.equal(L.needsSchoolConfirm(409, body.code), true);
  assert.equal(L.needsSchoolConfirm(409, null), false, "another 409 (a taken link) is not D8");
  assert.equal(L.needsSchoolConfirm(403, body.code), false);
  assert.equal(L.needsSchoolConfirm(0, undefined), false);
});

test("the confirm link goes to the emailed-code page and comes back to this page", () => {
  assert.equal(L.schoolConfirmHref("/c/welcome"), "/auth/school-email?next=%2Fc%2Fwelcome");
  assert.equal(L.schoolConfirmHref("/c/AbC123"), "/auth/school-email?next=%2Fc%2FAbC123");
  assert.equal(L.schoolConfirmHref("/c/x?ref=1"), "/auth/school-email?next=%2Fc%2Fx%3Fref%3D1");
  // Never somewhere else: no next at all.
  for (const bad of ["//evil.example", "https://evil.example/c/x", "", null, undefined, "/\\evil"]) {
    assert.equal(L.schoolConfirmHref(bad), "/auth/school-email");
  }
  assert.equal(copy.SCHOOL_CONFIRM_HREF, "/auth/school-email");
});

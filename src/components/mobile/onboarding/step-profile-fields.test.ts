/**
 * Phone onboarding, step 3: which field a refusal from the server belongs to
 * (profileFieldForCode in StepProfile.tsx). A name the name rule refuses
 * (`name_not_allowed`, the route's 422) goes under the name field, as a
 * missing name does: OnboardingMobile then puts the line there and focuses
 * the field, instead of a toast that outlives the fix and sits over the next
 * step.
 *
 * Run with:
 *   node --test src/components/mobile/onboarding/step-profile-fields.test.ts
 *
 * WHY THE LOAD HOOK (the signed-in-account.test.ts pattern): Node strips
 * types from .ts files but can't read JSX, so the .tsx file goes through
 * TypeScript's own transpileModule (no type check, just the JSX). The
 * request helper, which pulls in the native bridge, is a stand-in.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import ts from "typescript";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("step-profile-fields.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/feedback/request": stub("export async function vibeRequest() { return { ok: false }; }"),
};

/** "x" → the first of x.ts, x.tsx that exists. */
function withExtension(base: URL): string | null {
  for (const ext of [".ts", ".tsx"]) {
    const url = new URL(`${base.href}${ext}`);
    if (existsSync(fileURLToPath(url))) return url.href;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = STUBS[specifier];
    if (found) return { url: found, shortCircuit: true };
    const parent = (context as { parentURL?: string }).parentURL;
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    } else if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

// Specifiers in variables, so the type checker leaves the `.ts`/`.tsx` paths alone.
const stepPath = "./StepProfile.tsx";
const rulePath = "../../../lib/profile/name-rule.ts";
const { profileFieldForCode } = (await import(stepPath)) as typeof import("./StepProfile");
const { NAME_NOT_ALLOWED_CODE } = (await import(rulePath)) as typeof import("../../../lib/profile/name-rule");

test("a name the name rule refuses points at the name field", () => {
  assert.equal(NAME_NOT_ALLOWED_CODE, "name_not_allowed");
  assert.equal(profileFieldForCode(NAME_NOT_ALLOWED_CODE), "name");
  assert.equal(profileFieldForCode("name_required"), "name");
});

test("the handle refusals still point at the handle, and anything else at no field", () => {
  for (const code of ["handle_required", "handle_invalid", "handle_reserved", "handle_taken", "handle_cooldown"]) {
    assert.equal(profileFieldForCode(code), "handle", code);
  }
  for (const code of ["content_blocked", "profile_invalid", "rate_limited", "", null, undefined]) {
    assert.equal(profileFieldForCode(code), null, String(code));
  }
});

test("a field refusal is shown under the field and focuses it, never as a toast", () => {
  // OnboardingMobile: Continue focuses the field a refusal points at and returns
  // before the toast; Finish and Skip send the student back to the field.
  const flow = readFileSync(new URL("../OnboardingMobile.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(flow, /if \(field === "name"\) \{ setNameError\(r\.error \?\? ONB_COPY\.profile\.errors\.nameRequired\);/);
  assert.match(
    flow,
    /const field = showProfileFieldError\(r\); if \(field\) \{ \(field === "name" \? nameRef : handleRef\)\.current\?\.focus\(\); return; \} toastProfileFailure\(r\);/,
  );
  assert.match(flow, /if \(showProfileFieldError\(rp\)\) sendBack\(3\); else toastProfileFailure\(rp\);/);
  assert.match(flow, /if \(showProfileFieldError\(rp\)\) setForceIdentity\(true\); else toastProfileFailure\(rp\);/);
});

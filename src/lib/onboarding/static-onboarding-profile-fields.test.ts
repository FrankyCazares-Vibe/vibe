/**
 * Desktop onboarding, step 3 (`public/html/onboarding.html`, the classic
 * page): a refusal from the server lands under the field it is about, the
 * same field the phone picks (profileFieldForCode in StepProfile.tsx).
 *
 * A name the name rule refuses (`name_not_allowed`, the step route's 422)
 * goes under the name field, like a missing one, not into a toast. Continue,
 * Finish and the skip sheet's "Save & skip" all send a refused profile save
 * through showProfileFieldError, which reads this mapping.
 *
 * The page has no build step, so its profileFieldForCode is cut out of the
 * page's ONB-PURE-MIRROR block and run here (`new Function`), as
 * static-onboarding-clubs.test.ts does for the club step.
 *
 * Run with:
 *   node --test src/lib/onboarding/static-onboarding-profile-fields.test.ts
 *
 * WHY THE LOAD HOOK (the signed-in-account.test.ts pattern): Node strips
 * types from .ts files but can't read JSX, so StepProfile.tsx goes through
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
if (typeof registerHooks !== "function") {
  throw new Error("static-onboarding-profile-fields.test.ts needs Node >= 22.15 (module.registerHooks)");
}

const SRC_ROOT = new URL("../../", import.meta.url);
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
const stepPath = "../../components/mobile/onboarding/StepProfile.tsx";
const rulePath = "../profile/name-rule.ts";
const phone = (await import(stepPath)) as typeof import("../../components/mobile/onboarding/StepProfile");
const { NAME_NOT_ALLOWED_CODE } = (await import(rulePath)) as typeof import("../profile/name-rule");

const PAGE = readFileSync(new URL("../public/html/onboarding.html", SRC_ROOT), "utf8");
const START = "/* ONB-PURE-MIRROR:START */";
const END = "/* ONB-PURE-MIRROR:END */";
const BLOCK = PAGE.slice(PAGE.indexOf(START) + START.length, PAGE.indexOf(END));
const page = new Function(`${BLOCK}\nreturn { profileFieldForCode };`)() as {
  profileFieldForCode: (code: unknown) => "name" | "handle" | null;
};

const CODES = [
  NAME_NOT_ALLOWED_CODE,
  "name_required",
  "handle_required",
  "handle_invalid",
  "handle_reserved",
  "handle_taken",
  "handle_cooldown",
  "content_blocked",
  "profile_invalid",
  "rate_limited",
  "request_failed",
  "",
  null,
  undefined,
];

test("a name the name rule refuses goes under the name field on the desktop page", () => {
  assert.equal(NAME_NOT_ALLOWED_CODE, "name_not_allowed");
  assert.equal(page.profileFieldForCode(NAME_NOT_ALLOWED_CODE), "name");
  assert.equal(page.profileFieldForCode("name_required"), "name");
});

test("the desktop page and the phone pick the same field for every refusal", () => {
  for (const code of CODES) {
    assert.equal(page.profileFieldForCode(code), phone.profileFieldForCode(code as string | null | undefined), String(code));
  }
});

/** One function of the page's script, from its `function name(` line to the next top-level one. */
function pageFunction(name: string): string {
  const at = PAGE.indexOf(`function ${name}(`);
  assert.ok(at > 0, `${name} is in the page`);
  const next = PAGE.slice(at + 1).search(/\n(?:async )?function |\n\/\/ ──/);
  return PAGE.slice(at, next < 0 ? undefined : at + 1 + next).replace(/\s+/g, " ");
}

test("Continue, Finish and Save & skip put a field refusal under the field, and only others in a toast", () => {
  assert.match(pageFunction("showProfileFieldError"), /const field = profileFieldForCode\(r\.code\); if \(field === 'name'\)/);
  assert.match(
    pageFunction("continueProfile"),
    /const field = showProfileFieldError\(r\); if \(field\) \{ \$\(field === 'name' \? 'pfName' : 'pfHandle'\)\.focus\(\); return; \} toastProfileFailure\(r\);/,
  );
  assert.match(pageFunction("finish"), /if \(showProfileFieldError\(rp\)\) sendBack\(3\); else toastProfileFailure\(rp\);/);
  assert.match(pageFunction("runSkip"), /if \(showProfileFieldError\(rp\)\) onb\.forceIdentity = true; else toastProfileFailure\(rp\);/);
});

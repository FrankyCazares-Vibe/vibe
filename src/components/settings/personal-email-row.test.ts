/**
 * Settings > Account info > "Personal email": the words say what the address
 * really does for this account (personalEmailRowLine in PersonalEmail.tsx).
 *
 *  - an account with a sign-in ID (the quick start) logs in with a confirmed
 *    personal email, and a password reset can go to it, so the row says so,
 *    before and after one is added, and never "the email you use now";
 *  - an account that signs in with a school email keeps sign-in and resets
 *    there, and the address ends the yearly check-in;
 *  - an older account that signs in with another email keeps both on it;
 *  - the row draws these words, and reads `signin_id` from the route.
 *
 * Run with:
 *   node --test src/components/settings/personal-email-row.test.ts
 *
 * WHY THE LOAD HOOK (the signed-in-account.test.ts pattern): Node strips
 * types from .ts files but can't read JSX, so the .tsx file goes through
 * TypeScript's own transpileModule (no type check, just the JSX). The
 * request helper and the phone check are small stand-ins.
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
if (typeof registerHooks !== "function") throw new Error("personal-email-row.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../", import.meta.url);
const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  "@/lib/feedback/request": stub("export async function vibeRequest() { return { ok: false }; }"),
  "@/lib/use-is-mobile": stub("export function useIsMobile() { return false; }"),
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

// A specifier in a variable, so the type checker leaves the `.tsx` path alone.
const componentPath = "./PersonalEmail.tsx";
const { personalEmailRowLine } = (await import(componentPath)) as typeof import("./PersonalEmail");

const SIGNIN_ID = { schoolSignIn: false, signinId: true };
const SCHOOL = { schoolSignIn: true, signinId: false };
const OTHER = { schoolSignIn: false, signinId: false };

test("an account with a sign-in ID is told it can log in with it and get password resets there", () => {
  assert.equal(
    personalEmailRowLine(SIGNIN_ID, false),
    "Add one so you can log in with it and get password resets there. Only you can see it.",
  );
  assert.equal(
    personalEmailRowLine(SIGNIN_ID, true),
    "Confirmed. You can log in with it, and password resets go here. Only you can see it.",
  );
  // It has no email it signs in with now, and no school email to fall back on.
  for (const added of [false, true]) {
    assert.doesNotMatch(personalEmailRowLine(SIGNIN_ID, added), /still sign in|the email you use now|school email|yearly/i);
  }
});

test("an account that signs in with a school email keeps sign-in and resets there", () => {
  assert.equal(
    personalEmailRowLine(SCHOOL, false),
    "Once a year we check that you can still open your school email. Add a personal email and we won't need to. " +
      "You'll still sign in and reset your password with your school email. Only you can see it.",
  );
  assert.equal(
    personalEmailRowLine(SCHOOL, true),
    "Confirmed, so there's no yearly check. You'll still sign in and reset your password with your school email. Only you can see it.",
  );
});

test("an older account that signs in with another email keeps both on it", () => {
  assert.equal(
    personalEmailRowLine(OTHER, false),
    "It's optional. You'll still sign in and reset your password with the email you use now. Only you can see it.",
  );
  assert.equal(
    personalEmailRowLine(OTHER, true),
    "Confirmed. You'll still sign in and reset your password with the email you use now. Only you can see it.",
  );
});

test("no line says it keeps or recovers the account", () => {
  for (const account of [SIGNIN_ID, SCHOOL, OTHER]) {
    for (const added of [false, true]) {
      assert.doesNotMatch(personalEmailRowLine(account, added), /keeps? your account|recover|graduat|account back/i);
    }
  }
});

test("the row draws these words, and the page reads signin_id from the route", () => {
  const src = readFileSync(new URL("./PersonalEmail.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  const row = src.slice(src.indexOf("export function PersonalEmailRow("), src.indexOf("const DISMISS_KEY"));
  assert.ok(row.includes("{personalEmailRowLine(state, true)}"), "after one is added");
  assert.ok(row.includes("{personalEmailRowLine(state, false)}"), "before one is added");
  assert.match(src, /signinId: r\.data\.signin_id === true,/);
});

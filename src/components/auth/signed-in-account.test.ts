/**
 * "You're already signed in." on /auth/confirm and /auth/callback always has a
 * way on. The pages pass no email for an account made with a username (its
 * sign-in ID is never shown), and the card used to hold Continue grey until
 * an email arrived, which for those accounts was never. Three locks:
 *   1. signedInAction: Continue once the account is named, waiting while it
 *      is read (three seconds at most), and "Log in with @username"
 *      when it can't be named;
 *   2. SignedInPrimary, rendered: that last one is a link to /auth/login,
 *      never a grey button;
 *   3. the card itself names the account through readAccountLabel and takes
 *      its button from signedInAction.
 *
 * Run with:
 *   node --test src/components/auth/signed-in-account.test.ts
 *
 * WHY THE LOAD HOOK: Node strips types from .ts files but can't read JSX, so
 * the .tsx file goes through TypeScript's own transpileModule (no type check,
 * just the JSX), as in src/components/campus/tonight/school-card.test.ts.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

type NextResolve = (specifier: string, context?: unknown) => { url: string };
type NextLoad = (url: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
    load: (url: string, context: unknown, nextLoad: NextLoad) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") throw new Error("signed-in-account.test.ts needs Node >= 22.15 (module.registerHooks)");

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
    const parent = (context as { parentURL?: string }).parentURL;
    if (specifier === "next/link") return nextResolve("next/link.js", context);
    if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$/.test(specifier)) {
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

const paths = { pure: "./signed-in-account.ts", primary: "./SignedInPrimary.tsx" };
const pure = (await import(paths.pure)) as typeof import("./signed-in-account");
const { SignedInPrimary } = (await import(paths.primary)) as typeof import("./SignedInPrimary");

const LOG_IN = { kind: "log_in", label: "Log in with @username", href: "/auth/login" };

test("Continue once the account is named; log in with the @username when it can't be", () => {
  assert.deepEqual(pure.signedInAction({ status: "signed_in", label: "@maya_rod" }), { kind: "continue", waiting: false });
  assert.deepEqual(pure.signedInAction({ status: "signed_in", label: "maya.rod@example.com" }), { kind: "continue", waiting: false });
  assert.deepEqual(pure.signedInAction({ status: "loading" }), { kind: "continue", waiting: true });
  // An account made with a username whose row couldn't be read, or no email at all.
  assert.deepEqual(pure.signedInAction({ status: "signed_in", label: null }), LOG_IN);
  assert.deepEqual(pure.signedInAction({ status: "signed_in", label: "" }), LOG_IN);
  assert.deepEqual(pure.signedInAction({ status: "unreadable" }), LOG_IN);
  assert.deepEqual(pure.signedInAction({ status: "signed_out" }), LOG_IN);
});

test("naming the account waits three seconds at most", async () => {
  assert.equal(pure.NAME_WAIT_MS, 3000);
  const never = new Promise<string | null>(() => {});
  const started = Date.now();
  assert.equal(await pure.withinTime(never, 30, null), null);
  assert.ok(Date.now() - started < 1000);
  assert.equal(await pure.withinTime(Promise.resolve("@maya_rod"), 1000, null), "@maya_rod");
  const slow = new Promise<string>((resolve) => setTimeout(() => resolve("@late"), 60));
  assert.equal(await pure.withinTime(slow, 10, null), null);
});

/** The button or link as it is drawn. */
function draw(action: ReturnType<typeof pure.signedInAction>, busy = false): string {
  return renderToStaticMarkup(createElement(SignedInPrimary, { action, continueLabel: "Continue", busy, onContinue: () => {} }));
}

test("with no account to name, the way on is a link to log in, never a grey button", () => {
  const html = draw(pure.signedInAction({ status: "signed_in", label: null }));
  assert.match(html, /^<a [^>]*href="\/auth\/login"/);
  assert.match(html, /Log in with @username/);
  assert.doesNotMatch(html, /disabled|<button/);
  // Busy (signing out) doesn't grey a link either.
  assert.doesNotMatch(draw(pure.signedInAction({ status: "unreadable" }), true), /disabled/);
});

test("Continue is live once the account is named, and waits only while it is read", () => {
  const named = draw(pure.signedInAction({ status: "signed_in", label: "@maya_rod" }));
  assert.match(named, /^<button [^>]*class="vb-btn vb-btn--primary [^"]*vibe-auth-submit"/);
  assert.match(named, /Continue/);
  assert.doesNotMatch(named, /disabled/);
  assert.match(draw(pure.signedInAction({ status: "loading" })), /disabled/);
  assert.match(draw(pure.signedInAction({ status: "signed_in", label: "@maya_rod" }), true), /disabled/);
});

test("the card names the account through readAccountLabel and takes its button from signedInAction", () => {
  const card = readFileSync(new URL("./EmailLinkProblem.tsx", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  // Both cards read the label, never the session's email, and wait for it
  // NAME_WAIT_MS at most.
  assert.equal(card.match(/readAccountLabel\(supabase, data\.session\.user\)/g)?.length, 2);
  assert.equal(
    card.match(/withinTime\(\s*readAccountLabel\(supabase, data\.session\.user\),\s*NAME_WAIT_MS,\s*null,?\s*\)/g)?.length,
    2,
  );
  assert.doesNotMatch(card, /\.user\.email\b/);
  assert.match(card, /<SignedInPrimary\s+action=\{signedInAction\(account\)\}/);
  // The old rule: Continue stayed grey until an email arrived.
  assert.doesNotMatch(card, /!signedInEmail|!signedInLabel/);
  // "You're confirmed." names an account made with a username too.
  assert.match(card, /<WithEmail text=\{SIGNED_IN_AS_USERNAME\} email=\{username\} \/>/);
});

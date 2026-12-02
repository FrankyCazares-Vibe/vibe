/**
 * Settings > Account info > "Personal email" > Remove. For an account with a
 * sign-in ID (the quick start) and no confirmed school email, the personal
 * email is the only place a password reset can go, so Remove asks first:
 * "This is your only way to reset your password. Remove it anyway?", with
 * "Keep it" and "Remove". Every other account removes it at once, as before.
 *
 *  1. removeAsksFirst: only a sign-in ID with no confirmed school email;
 *  2. RemoveAsk, rendered: the question names the group, "Keep it" comes
 *     first, and while the removal is out both answers wait;
 *  3. the row asks through removeAsksFirst before it removes, and Settings
 *     tells it whether the school email is confirmed.
 *
 * Run with:
 *   node --test src/components/settings/personal-email-remove.test.ts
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
if (typeof registerHooks !== "function") throw new Error("personal-email-remove.test.ts needs Node >= 22.15 (module.registerHooks)");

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
const { REMOVE_ASK, RemoveAsk, removeAsksFirst } = (await import(componentPath)) as typeof import("./PersonalEmail");

const SIGNIN_ID = { schoolSignIn: false, signinId: true };
const SCHOOL = { schoolSignIn: true, signinId: false };
const OTHER = { schoolSignIn: false, signinId: false };

test("Remove asks first only for a sign-in ID with no confirmed school email", () => {
  assert.equal(removeAsksFirst(SIGNIN_ID, false), true);
  // A confirmed school email is the other place its reset can go.
  assert.equal(removeAsksFirst(SIGNIN_ID, true), false);
  for (const account of [SCHOOL, OTHER]) {
    for (const schoolConfirmed of [false, true]) {
      assert.equal(removeAsksFirst(account, schoolConfirmed), false, JSON.stringify({ account, schoolConfirmed }));
    }
  }
});

test("the question says what Remove costs, in plain words", () => {
  assert.equal(REMOVE_ASK, "This is your only way to reset your password. Remove it anyway?");
});

/** The question as it is drawn. */
function draw(busy: boolean): string {
  return renderToStaticMarkup(createElement(RemoveAsk, { busy, onRemove: () => {}, onKeep: () => {} }));
}

test("the question names its group, and Keep it comes before Remove", () => {
  const html = draw(false);
  const group = /^<div role="group" aria-labelledby="([^"]+)"/.exec(html);
  assert.ok(group, "a group");
  const question = REMOVE_ASK.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(html, new RegExp(`<p id="${group[1]}"[^>]*>${question}</p>`));
  const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => ({ attrs: m[1], text: m[2] }));
  assert.deepEqual(
    buttons.map((b) => b.text),
    ["Keep it", "Remove"],
  );
  for (const b of buttons) {
    assert.match(b.attrs, /type="button"/);
    assert.doesNotMatch(b.attrs, /disabled/);
  }
});

test("while the removal is out, both answers wait and Remove says so", () => {
  const html = draw(true);
  const buttons = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => ({ attrs: m[1], text: m[2] }));
  assert.deepEqual(
    buttons.map((b) => b.text),
    ["Keep it", "Removing…"],
  );
  for (const b of buttons) assert.match(b.attrs, /disabled=""/);
});

test("the row asks through removeAsksFirst before it removes, and Settings says if the school email is confirmed", () => {
  const src = readFileSync(new URL("./PersonalEmail.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  const row = src.slice(src.indexOf("export function PersonalEmailRow("), src.indexOf("const DISMISS_KEY"));
  assert.match(row, /const pressRemove = \(\) => \{ if \(removeAsksFirst\(state, schoolConfirmed\)\) setAsking\(true\); else void remove\(\); \};/);
  // The Remove link asks through pressRemove, and steps aside while the question is up.
  assert.match(row, /\{asking \? null : \( <button ref=\{removeRef\} type="button" style=\{quiet\} onClick=\{pressRemove\} disabled=\{busy\}>/);
  assert.match(row, /\{asking \? <RemoveAsk busy=\{busy\} onRemove=\{\(\) => void remove\(\)\} onKeep=\{keep\} \/> : null\}/);
  assert.equal(row.match(/onClick=\{\(\) => void remove\(\)\}/g), null, "nothing removes without pressRemove");
  // "Keep it" puts focus back on Remove.
  assert.match(row, /const keep = \(\) => \{ refocusRemove\.current = true; setAsking\(false\); \};/);
  assert.match(row, /if \(asking \|\| !refocusRemove\.current\) return; refocusRemove\.current = false; removeRef\.current\?\.focus\(\);/);

  const settings = readFileSync(new URL("./SettingsClient.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(
    settings,
    /<PersonalEmailRow labelStyle=\{ROW_LABEL\} schoolConfirmed=\{profile\.school_verified && !!profile\.school_email\} \/>/,
  );
});

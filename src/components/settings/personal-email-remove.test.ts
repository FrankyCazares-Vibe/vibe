/**
 * Settings > Account info > "Personal email" > Remove. When no password reset
 * would reach the account without its personal email, Remove asks first:
 * "This is your only way to reset your password. Remove it anyway?", with
 * "Keep it" and "Remove". GET /api/me/personal-email answers that by the
 * reset's own rule (`reset_without_personal`, route.test.ts). Every other
 * account removes it at once, as before.
 *
 *  1. removeAsksFirst: only when the route says no reset would reach it;
 *  2. RemoveAsk, rendered: the question names the group, "Keep it" comes
 *     first, and while the removal is out both answers wait;
 *  3. the row reads the route again when Remove is pressed and decides
 *     from that answer (removeStep), and puts focus back on the Remove that
 *     was pressed after a failed removal, unless the student has moved on
 *     to another field (focusMayReturn);
 *  4. when the question opens it scrolls into view above the phone tab bar;
 *  5. Settings passes the row no school-email prop: the route decides.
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
const { REMOVE_ASK, RemoveAsk, focusMayReturn, removeAsksFirst, removeStep, tabBarCover, tabBarScroll } = (await import(
  componentPath
)) as typeof import("./PersonalEmail");

test("Remove asks first only when the route says no reset would reach the account without it", () => {
  assert.equal(removeAsksFirst({ resetWithoutPersonal: false }), true);
  assert.equal(removeAsksFirst({ resetWithoutPersonal: true }), false);
  // A missing answer asks.
  assert.equal(removeAsksFirst({} as { resetWithoutPersonal: boolean }), true);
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

const SRC = readFileSync(new URL("./PersonalEmail.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
const ROW = SRC.slice(SRC.indexOf("export function PersonalEmailRow("), SRC.indexOf("const DISMISS_KEY"));

test("removeStep: from the route's answer read again, the address gone, ask, or remove", () => {
  assert.equal(removeStep({ personal: "me@example.test", resetWithoutPersonal: false }), "ask");
  assert.equal(removeStep({ personal: "me@example.test", resetWithoutPersonal: true }), "remove");
  // Removed meanwhile (another tab): nothing to remove or ask about.
  assert.equal(removeStep({ personal: null, resetWithoutPersonal: true }), "gone");
  // The read failed: ask, the safe answer.
  assert.equal(removeStep(null), "ask");
});

test("the row reads the route again when Remove is pressed, and decides from that answer", () => {
  assert.match(SRC, /resetWithoutPersonal: r\.data\.reset_without_personal === true,/);
  assert.match(
    ROW,
    /const pressRemove = async \(\) => \{ if \(busy \|\| checking\.current\) return; checking\.current = true; setCheckingNow\(true\); const step = removeStep\(await reload\(\)\); checking\.current = false; setCheckingNow\(false\); if \(step === "ask"\) \{/,
  );
  // Never from the answer read when Settings opened, or from a Settings prop.
  assert.doesNotMatch(ROW, /removeAsksFirst\(state\)/);
  assert.doesNotMatch(ROW, /schoolConfirmed/);
  // reload reads GET /api/me/personal-email again and keeps its answer.
  assert.match(SRC, /const reload = useCallback\(async \(\) => \{ const fresh = await readPersonalEmail\(\); if \(fresh\) setState\(fresh\); return fresh; \}, \[\]\);/);
  assert.match(SRC, /async function readPersonalEmail\(\): Promise<State \| null> \{ const r = await vibeRequest<[^>]*>\("\/api\/me\/personal-email", \{ cache: "no-store",/);
  // The Remove link asks through pressRemove, and steps aside while the question is up.
  assert.match(ROW, /\{asking \? null : \( <button ref=\{removeRef\} type="button" style=\{quiet\} onClick=\{\(\) => void pressRemove\(\)\} disabled=\{busy \|\| checkingNow\} aria-busy=\{checkingNow \|\| undefined\} > \{busy \? "Removing…" : checkingNow \? "Checking…" : "Remove"\}/);
  assert.match(ROW, /\{asking \? \( <RemoveAsk busy=\{busy\} onRemove=\{\(\) => void remove\(\)\} onKeep=\{keep\} removeRef=\{askRemoveRef\} takeFocus=\{askTakesFocus\} \/> \) : null\}/);
  assert.equal(ROW.match(/onClick=\{\(\) => void remove\(\)\}/g), null, "nothing removes without pressRemove");
});

test("focusMayReturn: only when focus is on the page itself or still in the row", () => {
  const inside = { id: "inside" };
  const outside = { id: "field" };
  const body = { id: "body" };
  const row = { contains: (el: unknown) => el === inside } as unknown as Element;
  const el = (x: unknown) => x as Element;
  assert.equal(focusMayReturn(null, el(body), row), true);
  assert.equal(focusMayReturn(el(body), el(body), row), true);
  assert.equal(focusMayReturn(el(inside), el(body), row), true);
  // The student clicked another field while the removal was out.
  assert.equal(focusMayReturn(el(outside), el(body), row), false);
  assert.equal(focusMayReturn(el(outside), el(body), null), false);
});

test("focus goes back to the Remove that was pressed: after Keep it, and after a failed removal", () => {
  assert.match(ROW, /const keep = \(\) => \{ focusNext\.current = "link"; setAsking\(false\); \};/);
  // A failed removal from the question goes back to the question's Remove, once it is no longer busy.
  assert.match(ROW, /if \(r\.ok\) \{ setAsking\(false\); setPersonal\(null\); \} else \{ focusNext\.current = asking \? "ask" : "link"; \} setBusy\(false\);/);
  assert.match(
    ROW,
    /const target = focusNext\.current; if \(busy \|\| !target\) return; const button = target === "ask" \? \(asking \? askRemoveRef\.current : null\) : asking \? null : removeRef\.current; if \(!button\) return; focusNext\.current = null; if \(focusMayReturn\(document\.activeElement, document\.body, rowRef\.current\)\) button\.focus\(\); \}, \[busy, asking\]\);/,
  );
  // The row's value cell, which holds the link and the question, is the row it checks.
  assert.match(
    ROW,
    /<div ref=\{rowRef\} style=\{\{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, \.\.\.wholeRow \}\}> \{state\.personal \? \(/,
  );
  // The question's Remove button is the one the row holds.
  const ask = SRC.slice(SRC.indexOf("export function RemoveAsk("), SRC.indexOf("function failureLine("));
  assert.match(
    ask,
    /<button ref=\{removeRef\} type="button" onClick=\{onRemove\} disabled=\{busy\} aria-busy=\{busy\} className=\{vbButton\(\{ variant: "danger", size: "sm" \}\)\} >/,
  );
});

test("a slow check never takes focus from a student who moved on: the question then opens in place", () => {
  // The link says it is checking, and can't be pressed twice.
  assert.match(ROW, /disabled=\{busy \|\| checkingNow\}/);
  // Whether the question may take focus is decided when the answer lands,
  // from where focus is then.
  assert.match(
    ROW,
    /if \(step === "ask"\) \{ (\/\/[^\n]*? )?setAskTakesFocus\(focusMayReturn\(document\.activeElement, document\.body, rowRef\.current\)\); setAsking\(true\); \}/,
  );
  const ask = SRC.slice(SRC.indexOf("export function RemoveAsk("), SRC.indexOf("function failureLine("));
  // Without takeFocus, nothing is focused or scrolled.
  assert.match(ask, /takeFocus = true,/);
  assert.match(ask, /useEffect\(\(\) => \{ if \(!takeFocus\) return; keepRef\.current\?\.focus/);
});

test("when the question opens, it scrolls into view above the phone tab bar", () => {
  const ask = SRC.slice(SRC.indexOf("export function RemoveAsk("), SRC.indexOf("function failureLine("));
  // Focus first without its own scroll, then the scroll that clears the bar.
  assert.match(ask, /keepRef\.current\?\.focus\(\{ preventScroll: true \}\); if \(groupRef\.current\) scrollClearOfTabBar\(groupRef\.current\);/);
  assert.match(ask, /<div ref=\{groupRef\} role="group"/);
  // It scrolls only when tabBarScroll says so, with room kept for the bar.
  assert.match(
    SRC,
    /const cover = tabBarCover\(barTop, window\.innerHeight\); const block = tabBarScroll\(el\.getBoundingClientRect\(\), window\.innerHeight, cover\); if \(!block\) return; el\.style\.scrollMarginTop = `\$\{CLEAR_GAP\}px`; el\.style\.scrollMarginBottom = `\$\{cover \+ CLEAR_GAP\}px`; el\.scrollIntoView\(\{ block \}\);/,
  );
  assert.match(SRC, /document\.querySelector<HTMLElement>\("\.vibe-mobile-tabbar"\)/);
  // A hidden bar (display: none) has no boxes, so it covers nothing.
  assert.match(SRC, /bar && bar\.getClientRects\(\)\.length > 0 \? bar\.getBoundingClientRect\(\)\.top : null/);
});

test("tabBarCover: how much of the window's bottom the bar covers", () => {
  assert.equal(tabBarCover(null, 700), 0);
  assert.equal(tabBarCover(636, 700), 64);
  assert.equal(tabBarCover(602.4, 700), 98);
  // A bar below the window covers nothing.
  assert.equal(tabBarCover(720, 700), 0);
});

test("tabBarScroll: in view stays put; under the bar or below the window scrolls to its end; too tall or above scrolls to its start", () => {
  // A 375x667 phone, a 59px bar (top at 608): the floor is 608 - 12 = 596.
  assert.equal(tabBarScroll({ top: 400, bottom: 590 }, 667, 59), null);
  // Its box is on screen, but its bottom is under the bar.
  assert.equal(tabBarScroll({ top: 495, bottom: 618 }, 667, 59), "end");
  assert.equal(tabBarScroll({ top: 640, bottom: 760 }, 667, 59), "end");
  assert.equal(tabBarScroll({ top: -40, bottom: 80 }, 667, 59), "start");
  assert.equal(tabBarScroll({ top: 10, bottom: 600 }, 667, 59), "start");
  // No bar (a desktop window): only the window's edge counts.
  assert.equal(tabBarScroll({ top: 600, bottom: 650 }, 800, 0), null);
  assert.equal(tabBarScroll({ top: 700, bottom: 820 }, 800, 0), "end");
});

test("Settings passes the row no school-email prop, and says the route decides", () => {
  const settings = readFileSync(new URL("./SettingsClient.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(settings, /<PersonalEmailRow labelStyle=\{ROW_LABEL\} \/>/);
  assert.doesNotMatch(settings, /schoolConfirmed/);
  assert.match(settings, /Whether Remove asks first is the route's answer \(GET \/api\/me\/personal-email\), read again when Remove is pressed\./);
  assert.match(SRC, /export function PersonalEmailRow\(\{ labelStyle \}: \{ labelStyle: React\.CSSProperties \}\)/);
});

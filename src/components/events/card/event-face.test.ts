/**
 * The event face (round 5, "New event, one card"): the words a screen reader
 * hears, and the face drawn in its three uses.
 *
 *  1. the date tile and the rows are named for what's set and what a tap does;
 *  2. the sheet's empty face: a "Day" tile button, quiet "Add …" rows with a
 *     chevron, the caller's title field in place of the heading;
 *  3. the posted face: the gold tile is a named picture, the rows are plain
 *     words, "In 3 days", the Members only chip, the footer; a member never
 *     sees an "Add …" row;
 *  4. Night and Light come from the palette (Night also marks the face as a
 *     night island so its tokens read dark on a Light page).
 *
 * Run with:
 *   node --test src/components/events/card/event-face.test.ts
 *
 * WHY THE LOAD HOOK (the personal-email-remove.test.ts pattern): Node strips
 * types from .ts files but can't read JSX, so .tsx files go through
 * TypeScript's transpileModule (no type check, just the JSX). Stylesheets
 * load as empty modules.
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
if (typeof registerHooks !== "function") throw new Error("event-face.test.ts needs Node >= 22.15 (module.registerHooks)");

const SRC_ROOT = new URL("../../../", import.meta.url);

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
    if (specifier.startsWith("@/")) {
      const url = withExtension(new URL(specifier.slice(2), SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    } else if (specifier.startsWith(".") && parent && !/\.[cm]?[jt]sx?$|\.css$/.test(specifier)) {
      const url = withExtension(new URL(specifier, parent));
      if (url) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (!url.startsWith("file:") || !url.endsWith(".tsx")) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), "utf8"), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: fileURLToPath(url),
    });
    return { format: "module", source: outputText, shortCircuit: true };
  },
});

const W = await import("./face-words");
// A specifier in a variable, so the type checker leaves the `.tsx` path alone.
const facePath = "./EventFace.tsx";
const { EventFace } = (await import(facePath)) as typeof import("./EventFace");
type Props = import("./EventFace").EventFaceProps;

const CLUB = { id: "00000000-0000-4000-8000-000000000001", name: "Canal Run Club", logo_url: null, verified: true };
const noop = () => {};

function draw(props: Props): string {
  return renderToStaticMarkup(createElement(EventFace, props));
}

/** Every button as { attrs, text } (text with tags stripped). */
function buttons(html: string): Array<{ attrs: string; text: string }> {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    attrs: m[1]!,
    text: m[2]!.replace(/<[^>]+>/g, "").trim(),
  }));
}

test("the tile and the rows are named for what's set and what a tap does", () => {
  assert.equal(W.tileSpoken({ weekday: "Thu", day: 14, month: null }), "Thursday 14");
  assert.equal(W.tileSpoken({ weekday: "Sat", day: 2, month: "Jan" }), "Saturday, January 2");
  assert.equal(W.tileSpoken({ weekday: "Thu", day: 14, month: null, spoken: "Thursday, January 14" }), "Thursday, January 14");
  assert.equal(W.tileButtonLabel(null), "Pick the day and time");
  assert.equal(W.tileButtonLabel({ weekday: "Thu", day: 14, month: null }), "Thursday 14. Change the day and time");
  assert.equal(W.rowButtonLabel("time", "7 to 8 PM"), "Time: 7 to 8 PM. Change it");
  assert.equal(W.rowButtonLabel("place", "  The Lantern   Bridge "), "Place: The Lantern Bridge. Change it");
  assert.equal(W.rowButtonLabel("details", "Bring water."), "Details: Bring water. Change it");
  // The tile's gold is the only fixed colour, and it's the boards' gold.
  assert.equal(W.TILE_GOLD, "#F6C468");
  assert.equal(W.TILE_ON_GOLD, "#211705");
});

test("the sheet's empty face: a Day tile button, quiet Add rows, the caller's title field", () => {
  const html = draw({
    night: true,
    club: CLUB,
    tile: null,
    onTile: noop,
    title: createElement("textarea", { "aria-label": "What's happening?", placeholder: "What's happening?" }),
    rows: {
      time: { text: null, placeholder: "Add a time", onPress: noop },
      place: { text: null, placeholder: "Add a place", onPress: noop },
      details: { text: null, placeholder: "Add details", onPress: noop },
    },
  });
  const b = buttons(html);
  assert.deepEqual(
    b.map((x) => x.text),
    ["Day", "Add a time", "Add a place", "Add details"],
  );
  for (const x of b) assert.match(x.attrs, /type="button"/);
  assert.match(b[0]!.attrs, /aria-label="Pick the day and time"/);
  // An empty row is its icon, its words and a chevron.
  const addPlace = /<button[^>]*data-face-row="place"[^>]*>([\s\S]*?)<\/button>/.exec(html)!;
  assert.equal((addPlace[1]!.match(/<svg/g) ?? []).length, 2, "icon + chevron");
  assert.doesNotMatch(html, /<h3/, "the caller's field stands in for the heading");
  assert.match(html, /<textarea aria-label="What&#x27;s happening\?"/);
  assert.match(html, /Canal Run Club/);
  assert.match(html, /role="img" aria-label="Verified by Vibe"/);
  assert.match(html, /^<article class="vibe-night-island"/);
});

test("the posted face: a named gold tile, plain rows, In 3 days, the chip and the footer", () => {
  const html = draw({
    night: false,
    club: CLUB,
    rightLabel: "In 3 days",
    tile: { weekday: "Thu", day: 14, month: null },
    title: "Thursday night run",
    rows: {
      time: { text: "7 to 8 PM", placeholder: "Add a time" },
      place: { text: "The Lantern Bridge", placeholder: "Add a place" },
      details: { text: "Easy pace, about four miles.", placeholder: "Add details" },
    },
    detailsLines: 3,
    membersOnly: true,
    footer: createElement("span", null, "14 going"),
  });
  assert.equal(buttons(html).length, 0, "nothing to tap on a member's face unless the caller adds it");
  assert.match(html, /<span role="img" aria-label="Thursday 14"/);
  assert.match(html, /background:#F6C468/);
  assert.match(html, /<h3[^>]*>Thursday night run<\/h3>/);
  assert.match(html, />7 to 8 PM</);
  assert.match(html, />The Lantern Bridge</);
  assert.match(html, /<p data-face-row="details"[^>]*-webkit-line-clamp:3[^>]*>Easy pace, about four miles\.<\/p>/);
  assert.match(html, />In 3 days</);
  assert.match(html, /data-members-only=""/);
  assert.match(html, /data-face-footer=""[^>]*>[\s\S]*14 going/);
  assert.doesNotMatch(html, /Add a|Add details/);
  assert.doesNotMatch(html, /vibe-night-island/);
});

test("a member never sees an empty row; the month shows only when it's passed", () => {
  const html = draw({
    night: true,
    club: CLUB,
    tile: { weekday: "Sat", day: 2, month: "Jan" },
    title: "Winter social",
    rows: {
      time: { text: "8 to 10 PM", placeholder: "Add a time" },
      place: { text: null, placeholder: "Add a place" },
      details: { text: "", placeholder: "Add details" },
    },
  });
  assert.doesNotMatch(html, /Add a place|Add details|data-face-row="place"|data-face-row="details"/);
  assert.match(html, /aria-label="Saturday, January 2"/);
  assert.match(html, />Jan</);
  const close = draw({ night: true, club: CLUB, tile: { weekday: "Thu", day: 14, month: null }, title: "Run", rows: {} });
  assert.doesNotMatch(close, />Jan</);
});

test("while the sheet's picker is open, the empty Add rows are still offered (Dec 7)", () => {
  // The face as the sheet draws it mid-pick: a day and time set, nothing else yet.
  const html = draw({
    night: false,
    club: CLUB,
    tile: { weekday: "Thu", day: 14, month: null },
    onTile: noop,
    tileExpanded: true,
    tileControls: "when-picker",
    title: createElement("textarea", { "aria-label": "Title" }),
    rows: {
      time: { text: "7 to 8 PM", placeholder: "Add a time", onPress: noop, expanded: true, controls: "when-picker" },
      place: { text: null, placeholder: "Add a place", onPress: noop },
      details: { text: null, placeholder: "Add details", onPress: noop },
    },
  });
  const b = buttons(html);
  assert.deepEqual(
    b.map((x) => /aria-label="([^"]+)"/.exec(x.attrs)?.[1] ?? x.text),
    ["Thursday 14. Change the day and time", "Time: 7 to 8 PM. Change it", "Add a place", "Add details"],
  );
  // The tile spans the title, the time and the place, so the rows line up beside it.
  assert.match(html, /grid-row:1 \/ span 3/);
  assert.match(html, /aria-expanded="true" aria-controls="when-picker"/);
});

test("filled rows and the tile become named buttons in the sheet", () => {
  const html = draw({
    night: true,
    club: CLUB,
    tile: { weekday: "Thu", day: 14, month: null },
    onTile: noop,
    tileExpanded: false,
    tileControls: "when-picker",
    title: "Thursday night run",
    rows: {
      time: { text: "7 to 8 PM", placeholder: "Add a time", onPress: noop, expanded: false, controls: "when-picker" },
      place: { text: "The Lantern Bridge", placeholder: "Add a place", onPress: noop },
      details: { text: "Easy pace.", placeholder: "Add details", onPress: noop },
    },
  });
  const labels = buttons(html).map((b) => /aria-label="([^"]+)"/.exec(b.attrs)?.[1]);
  assert.deepEqual(labels, [
    "Thursday 14. Change the day and time",
    "Time: 7 to 8 PM. Change it",
    "Place: The Lantern Bridge. Change it",
    "Details: Easy pace. Change it",
  ]);
  assert.match(html, /aria-expanded="false" aria-controls="when-picker"/);
});

test("the seal is fed the club's own column; the title can open the event", () => {
  const html = draw({
    night: false,
    club: { ...CLUB, verified: false },
    tile: { weekday: "Thu", day: 14, month: null },
    title: "Thursday night run",
    onTitlePress: noop,
    rows: {},
  });
  assert.doesNotMatch(html, /Verified by Vibe/);
  assert.match(html, /<h3[^>]*><button type="button"[^>]*>Thursday night run<\/button><\/h3>/);
});

test("Night and Light come from the palette, never a hard-coded dark card", () => {
  const face = (night: boolean) => draw({ night, club: CLUB, tile: null, title: "Run", rows: {} });
  assert.match(face(true), /background:rgba\(22,21,21,0\.92\)/);
  assert.match(face(false), /background:#FFFFFF/);
  const bare = draw({ night: true, club: CLUB, tile: null, title: "Run", rows: {}, bare: true });
  assert.match(bare, /data-event-face="bare"/);
  assert.doesNotMatch(bare.slice(0, bare.indexOf(">")), /border-radius|background/);
  const src = readFileSync(new URL("./EventFace.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /#161515|#0C0B0B|#1D1C1B/i);
});

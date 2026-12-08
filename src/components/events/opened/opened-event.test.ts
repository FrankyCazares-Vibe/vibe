/**
 * The opened event (round 5, "New event, one card", board R5_4): its words,
 * who gets which "···" item, the count rules shared with the Events card,
 * and the Going pill drawn on and off.
 *
 * Run with:
 *   node --test src/components/events/opened/opened-event.test.ts
 *
 * The load hook is event-face.test.ts's (Node can't read JSX; .tsx goes
 * through TypeScript's transpileModule, stylesheets load empty).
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
if (typeof registerHooks !== "function") throw new Error("opened-event.test.ts needs Node >= 22.15 (module.registerHooks)");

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
    // next's subpaths have no "exports" map: Node wants the file's own name.
    if (specifier === "next/link") return nextResolve("next/link.js", context);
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

const W = await import("./opened-words");
// A specifier in a variable, so the type checker leaves the `.tsx` path alone.
const pillPath = "./RsvpPill.tsx";
const { RsvpPill } = (await import(pillPath)) as typeof import("./RsvpPill");

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, SRC_ROOT)), "utf8");
/** Source without comments, so a comment's words never pass or fail a rule. */
const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the card's count: officers exact, everyone else from 5 up", () => {
  assert.equal(W.goingWords(14, false), "14 going");
  assert.equal(W.goingWords(5, false), "5 going");
  assert.equal(W.goingWords(4, false), null);
  assert.equal(W.goingWords(0, false), null);
  assert.equal(W.goingWords(0, true), "0 going");
  assert.equal(W.goingWords(3, true), "3 going");
  assert.equal(W.goingWords(1200, false), "1,200 going");
  assert.equal(W.goingWords(Number.NaN, true), "0 going");
  assert.equal(W.goingWords(-2, false), null);
});

test("the pills say what they are, and away from home why", () => {
  assert.equal(W.pillWords("going", false), "Going");
  assert.equal(W.pillWords("going", true), "Going ✓");
  assert.equal(W.pillWords("maybe", false), "Interested");
  assert.equal(W.pillWords("maybe", true), "Interested ✓");
  assert.equal(W.pillSpoken("Going"), null);
  assert.equal(W.pillSpoken("Going", "RSVP works on your home campus"), "Going. RSVP works on your home campus");
  assert.equal(W.pillSpoken("Going ✓", undefined, "Tap to take your name off"), "Going ✓. Tap to take your name off");
});

test("\"···\" holds Report for others, and Edit, Who's going, Cancel for officers", () => {
  const base = { viewer_can_manage: false, is_creator: false, org_id: "club", ended: false };
  assert.deepEqual(W.menuKinds(base), ["report"]);
  assert.deepEqual(W.menuKinds({ ...base, is_creator: true }), []);
  const officer = { ...base, viewer_can_manage: true };
  assert.deepEqual(W.menuKinds(officer), ["edit", "who", "remove", "report"]);
  assert.deepEqual(W.menuKinds({ ...officer, is_creator: true }), ["edit", "who", "remove"]);
  // Ended: no Edit; Cancel becomes Delete.
  assert.deepEqual(W.menuKinds({ ...officer, ended: true }), ["who", "remove", "report"]);
  assert.equal(W.menuWords("remove", false), "Cancel event");
  assert.equal(W.menuWords("remove", true), "Delete event");
  // A legacy event with no club: the routes answer 404 to Edit and Cancel.
  assert.deepEqual(W.menuKinds({ ...officer, org_id: null, is_creator: true }), ["who"]);
});

test("the words never say the banned ones", () => {
  const words = Object.values(W.OPENED_COPY).join(" | ");
  for (const banned of [/\bCreate/i, /\bPublish/i, /on behalf of/i, /verified org/i, /\battendees\b/i, /\borgs?\b/i]) {
    assert.doesNotMatch(words, banned);
  }
  assert.equal(W.OPENED_COPY.title, "Event.");
  // Both answers put a member in the event chat (going and maybe).
  assert.match(W.OPENED_COPY.chatLine, /Going or Interested/);
});

test("the Going pill: outline until it's the answer, then the ink chip with a tick", () => {
  const off = renderToStaticMarkup(createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, onPress: () => {} }));
  assert.match(off, /aria-pressed="false"/);
  assert.match(off, />Going</);
  assert.match(off, /background:transparent/);
  const on = renderToStaticMarkup(createElement(RsvpPill, { kind: "going", on: true, night: true, size: "sheet", busy: false, onPress: () => {} }));
  assert.match(on, /aria-pressed="true"/);
  assert.match(on, />Going ✓</);
  assert.match(on, /background:#F6F1EA/);
  const light = renderToStaticMarkup(createElement(RsvpPill, { kind: "maybe", on: true, night: false, size: "sheet", busy: false, onPress: () => {} }));
  assert.match(light, /background:#141416/);
  // Away from home: off, named with the reason.
  const away = renderToStaticMarkup(
    createElement(RsvpPill, { kind: "going", on: false, night: true, size: "card", busy: false, blockedTitle: "RSVP works on your home campus", onPress: () => {} }),
  );
  assert.match(away, /disabled=""/);
  assert.match(away, /aria-label="Going\. RSVP works on your home campus"/);
});

test("the opened event follows the look and keeps no dark colour of its own", () => {
  for (const rel of ["components/events/opened/OpenedEventSheet.tsx", "components/events/opened/OpenedParts.tsx", "components/events/opened/RsvpPill.tsx"]) {
    const src = code(rel);
    assert.doesNotMatch(src, /#(0C0B0B|161515|1D1C1B|111|000)\b/i, `${rel} has no hard-coded dark`);
    assert.doesNotMatch(src, /\/rsvp`/, `${rel} sends no RSVP (the card does)`);
  }
  const sheet = code("components/events/opened/OpenedEventSheet.tsx");
  assert.match(sheet, /const night = useNightTheme\(\);/);
  assert.match(sheet, /useLayerHistory\(phone, onClose\)/, "Back closes the phone sheet");
  assert.match(sheet, /<EventFace night=\{night\} bare/);
});

test("the Events card opens the event, and a \"···\" pick waits for the sheet to go", () => {
  const card = code("app/campus/campus-home.tsx");
  const start = card.indexOf("export function EventCard(");
  const end = card.indexOf("function EventActionLayer(", start);
  assert.ok(start > 0 && end > start);
  const src = card.slice(start, end);
  assert.match(src, /onTitlePress=\{open\}/);
  assert.match(src, /onClick=\{open\}/);
  assert.match(src, /setOpened\(false\);[\s\S]{0,300}window\.setTimeout\(\(\) => setAction\(next\), 0\)/);
  // Check-in's own taps never open the event.
  assert.match(src, /onClick=\{\(e\) => e\.stopPropagation\(\)\}[\s\S]{0,200}<CheckinSlot ev=\{ev\} tone="page" \/>/);
  // Officers exact, others from 5 up; the sheet's counts the same way.
  assert.match(src, /goingWords\(going, exact\)/);
  assert.match(src, /countsLine\(going, interested, exact\)/);
});

test("the quiet row sits centred: equal space around each word (Dec 7: \"center the add to calendar, share, and the club\")", async () => {
  // A specifier in a variable, as RsvpPill's above.
  const partsPath = "./OpenedParts.tsx";
  const { QuietRow, quietColumns, QUIET_BUTTON } = (await import(partsPath)) as typeof import("./OpenedParts");
  const col = "minmax(0, max-content)";
  assert.equal(quietColumns(3, false), `${col} ${col} ${col}`);
  assert.equal(quietColumns(2, false), `${col} ${col}`);
  // The computer's "···" sits in a 44px slot mirrored by an empty one, so the words stay centred.
  assert.equal(quietColumns(3, true), `44px ${col} ${col} ${col} 44px`);
  // The "···" keeps its one line; the words may wrap when the phone's text is enlarged.
  assert.equal(QUIET_BUTTON.justifyContent, "center");
  assert.equal(QUIET_BUTTON.whiteSpace, "nowrap");

  const row = (props: Partial<Parameters<typeof QuietRow>[0]>) =>
    renderToStaticMarkup(createElement(QuietRow, { night: true, calendarHref: "/x.ics", onShare: () => {}, clubHref: "/clubs/x", ...props }));
  const cols = (n: number) => Array.from({ length: n }, () => "minmax\\(0, max-content\\)").join(" ");
  const all = row({});
  assert.match(all, new RegExp(`display:grid;grid-template-columns:${cols(3)};justify-content:space-evenly;align-items:stretch`));
  assert.doesNotMatch(all, /space-between/, "no more words hugging the edges");
  // Each word is the app's quiet button (centred, 44px tall, underline on hover, ink focus ring), wrapping if it must.
  assert.equal((all.match(/class="vb-btn vb-btn--quiet vb-btn--wrap"/g) ?? []).length, 3, "every word is the shared quiet button, and may wrap rather than run past the sheet");
  assert.match(all, /border-top:1px solid var\(--hairline\)/, "the hairline above stays");
  // No Share (or no club): the words left still sit centred.
  assert.match(row({ onShare: null }), new RegExp(`grid-template-columns:${cols(2)};justify-content:space-evenly`));
  assert.match(row({ onShare: null, clubHref: null }), new RegExp(`grid-template-columns:${cols(1)};justify-content:space-evenly`));
  // With the computer's "···": the empty mirror slot comes first.
  const withMore = row({ more: createElement("button", { type: "button" }, "···") });
  assert.match(withMore, new RegExp(`grid-template-columns:44px ${cols(3)} 44px;justify-content:space-evenly`));
  assert.match(withMore, /<span aria-hidden="true"><\/span><a /);
});

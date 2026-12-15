/**
 * Re-walk fixes N7 and N9 (Dec 10, 2026):
 * - N9: a link that names the Board or Events (`?tab=board` from a Board
 *   notice or push, `?tab=events` from Club tools) brings the club page's
 *   tabs into view, held there while the page settles, until the person
 *   scrolls or taps (OrgContent.tsx + keepInView in linked-event.tsx).
 * - N7: Club tools offers "Ask Vibe to verify" for a club Vibe hasn't
 *   checked (ToolsIndex.tsx), with the same self-contained button the club
 *   page and /setup use.
 *
 * Run with (from the folder: `node --test` reads a path as a pattern, and
 * `[handle]` would be a character class):
 *   cd "src/app/orgs/[handle]" && node --test club-tabs-in-view.test.ts
 *
 * Node strips types from .ts files but can't read JSX or CSS, so a .tsx file
 * goes through TypeScript's transpileModule (no type check) and a .css import
 * loads as nothing, as in club-page/club-page-walk-fixes.test.ts.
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
if (typeof registerHooks !== "function") throw new Error("club-tabs-in-view.test.ts needs Node >= 22.15");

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
    if (specifier === "next/navigation" || specifier === "next/link") return nextResolve(`${specifier}.js`, context);
    if (specifier.startsWith("@/")) {
      const path = specifier.slice(2);
      if (path.endsWith(".css")) return { url: new URL(path, SRC_ROOT).href, shortCircuit: true };
      const url = withExtension(new URL(path, SRC_ROOT));
      if (url) return { url, shortCircuit: true };
    }
    if (specifier.startsWith(".") && parent && !/\.([cm]?[jt]sx?|css)$/.test(specifier)) {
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

/** A source file under src/. */
const read = (path: string) => readFileSync(new URL(path, SRC_ROOT), "utf8");

const contentPath = "./OrgContent.tsx";
const content = (await import(contentPath)) as typeof import("./OrgContent");

// ── N9: a link that names the Board or Events brings the tabs into view ─────

test("N9: only ?tab=board and ?tab=events ask for the tabs; an ?event= link scrolls to its own card", () => {
  assert.equal(content.tabToShow("board", null), "board");
  assert.equal(content.tabToShow("events", null), "events");
  // Posts is where the page starts anyway: a plain visit opens on the header.
  assert.equal(content.tabToShow("posts", null), null);
  assert.equal(content.tabToShow(null, null), null);
  assert.equal(content.tabToShow("nonsense", null), null);
  // linked-event.tsx centres the event card itself.
  assert.equal(content.tabToShow("board", "e1"), null);
  assert.equal(content.tabToShow(null, "e1"), null);
  // The tab still follows the address as before.
  assert.equal(content.tabFromAddress("board", null), "board");
  assert.equal(content.tabFromAddress("board", "e1"), "events");
});

test("N9: the first address moves the page only when it opened at its top; a later move always does", () => {
  assert.equal(content.shouldShowTabs("board", true, false), true, "a Board notice opens the page at its top");
  assert.equal(content.shouldShowTabs("board", false, false), false, "a page the browser restored lower down (reload, back-forward cache) stays where it was");
  assert.equal(content.shouldShowTabs("events", false, true), true, "Club tools' Past events on the same page");
  assert.equal(content.shouldShowTabs(null, true, true), false);
  assert.ok(content.OPENED_AT_TOP_PX > 0 && content.OPENED_AT_TOP_PX <= 80);
});

test("N9: the tab bar goes to the top, is held there while the page settles, and the person's scroll ends it", () => {
  const src = read("app/orgs/[handle]/OrgContent.tsx");
  assert.match(src, /import \{ keepInView \} from "\.\/linked-event";/);
  assert.match(src, /<div ref=\{tablistRef\} role="tablist"/);
  assert.match(src, /const place = \(\) => el\.scrollIntoView\(\{ block: "start", behavior: "auto" \}\);\s*place\(\);\s*const stop = keepInView\(el, place\);/);
  assert.match(src, /\}, \[target\]\);/);
  assert.match(src, /scrollMarginTop: 12/);
  // The shared watch: puts the anchor back with the caller's own placing,
  // and a wheel, touch, key or pointer ends it.
  const linked = read("app/orgs/[handle]/linked-event.tsx");
  assert.match(linked, /export function keepInView\(\s*el: HTMLElement,\s*place: \(\) => void = \(\) => el\.scrollIntoView\(\{ block: "center", behavior: "auto" \}\),/);
  assert.match(linked, /top = now;\s*place\(\);/);
  assert.match(linked, /\["wheel", "touchstart", "keydown", "pointerdown"\]/);
  // The linked event still centres with the default.
  assert.match(linked, /const stop = keepInView\(el\);/);
});

// ── N7: Club tools asks Vibe to verify an unchecked club ────────────────────

test("N7: Club tools mounts Ask Vibe to verify for an unverified club only, with a line saying why", () => {
  const src = read("components/orgs/tools/ToolsIndex.tsx");
  assert.match(src, /import \{ AskVerifyButton \} from "@\/components\/orgs\/AskVerifyButton";/);
  assert.match(src, /\{club\.verified \? null : \([\s\S]*?\{VERIFY_LINE\}[\s\S]*?<AskVerifyButton slug=\{club\.handle\} \/>/);
  // Not inside the hidden-club branch: a hidden club can still ask.
  const ask = src.indexOf("<AskVerifyButton");
  assert.ok(ask > src.indexOf('<Group label="Bring people in">'));
  assert.ok(ask < src.indexOf('<Group label="People">'));
});

test("N7: the line is plain and keeps to the page's words", async () => {
  const toolsPath = "../../../components/orgs/tools/ToolsIndex.tsx";
  const { VERIFY_LINE } = (await import(toolsPath)) as typeof import("../../../components/orgs/tools/ToolsIndex");
  assert.match(VERIFY_LINE, /^Vibe checks a club before it gets a members’ link and events\.$/);
  assert.doesNotMatch(VERIFY_LINE, /\b(orgs?|organi[sz]ations?|publish|create|attendees)\b/i);
});

// ── Dec 14, 2026: an ?event= link opens its event, once ─────────────────────

const linkedEventPath = "./linked-event.tsx";
const linkedEvent = (await import(linkedEventPath)) as typeof import("./linked-event");

test("a link opens its event once per history entry, and the mark keeps the entry's own state", () => {
  const { linkAlreadyOpened, markLinkOpened } = linkedEvent;
  const next = { __NA: true, tree: ["x"] };
  assert.equal(linkAlreadyOpened(null, "e1"), false);
  assert.equal(linkAlreadyOpened(next, "e1"), false, "a new tap on the same notice is a new entry");
  const marked = markLinkOpened(next, "e1");
  assert.equal(linkAlreadyOpened(marked, "e1"), true, "closed, refreshed, or come back to: not again");
  assert.equal(linkAlreadyOpened(marked, "e2"), false, "another event's link on the same entry opens");
  assert.equal(marked.__NA, true, "without Next's own key, Back would reload the page");
  assert.deepEqual(marked.tree, ["x"]);
  assert.equal(linkAlreadyOpened(markLinkOpened(null, "e1"), "e1"), true);
});

test("the opened mark outlives a router refresh that rewrites the entry's state, and a new entry opens", () => {
  const { linkOpenedIn, rememberLinkOpened, OPENED_KEY_PREFIX } = linkedEvent;
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  const next = { __NA: true, tree: ["x"] };
  const entry = { state: next, entryKey: "k1", storage };
  assert.equal(linkOpenedIn(entry, "e1"), false);
  const marked = rememberLinkOpened(entry, "e1");
  assert.equal(store.get(OPENED_KEY_PREFIX + "k1"), "e1");
  assert.equal(linkOpenedIn({ ...entry, state: marked }, "e1"), true);
  // router.refresh(): Next writes the entry's state again without the mark; the key stays.
  assert.equal(linkOpenedIn({ state: { __NA: true, tree: ["y"] }, entryKey: "k1", storage }, "e1"), true, "Back after a refresh: not again");
  assert.equal(linkOpenedIn({ state: null, entryKey: "k2", storage }, "e1"), false, "a notice tapped from another page is a new entry");
  assert.equal(linkOpenedIn({ state: null, entryKey: "k1", storage }, "e2"), false, "another event on the same entry opens");
  // No Navigation API, or no storage: the state's mark is all there is.
  assert.equal(linkOpenedIn({ state: marked, entryKey: null, storage: null }, "e1"), true);
  assert.equal(linkOpenedIn({ state: null, entryKey: null, storage }, "e1"), false);
  const broken = { getItem: () => { throw new Error("off"); }, setItem: () => { throw new Error("off"); } };
  assert.equal(linkOpenedIn({ state: null, entryKey: "k1", storage: broken }, "e1"), false);
  assert.equal(rememberLinkOpened({ state: null, entryKey: "k1", storage: broken }, "e1").vibeEventOpened, "e1");
});

test("both lists open the linked event, over no other layer and over a page that has stopped moving", () => {
  const linked = read("app/orgs/[handle]/linked-event.tsx");
  assert.match(linked, /const MODAL_ON_SCREEN = '\[aria-modal="true"\], \[data-vaul-drawer\]';/);
  // The mark goes on the link's own entry, before the sheet pushes its Back entry.
  assert.match(linked, /replaceState\(rememberLinkOpened\(pageMarks\(\), heldId\), ""\);\s*if \(!here\) now\.open\(heldId\);/);
  assert.doesNotMatch(linked, /"smooth"/);
  assert.match(read("app/orgs/[handle]/OrgEventsSection.tsx"), /useOpenLinkedEvent\(\{ heldId: linkedId, openedId, open: openEvent, close: \(\) => setOpenedId\(null\) \}\);/);
  const past = read("app/orgs/[handle]/OrgPastEvents.tsx");
  assert.match(past, /useOpenLinkedEvent\(\{ heldId: linkedId, openedId, open: setOpenedId, close: \(\) => setOpenedId\(null\) \}\);/);
  assert.match(past, /<PastEventSheet ev=\{opened\}/);
});

test("the opened row keeps its key while the list lands again under its sheet", () => {
  const src = read("app/orgs/[handle]/OrgEventsSection.tsx");
  assert.match(src, /key=\{`\$\{ev\.id\}:\$\{pinned\?\.id === ev\.id \? pinned\.rev : rev\.list\}`\}/);
  assert.match(src, /opened=\{openedId === ev\.id\}/);
});

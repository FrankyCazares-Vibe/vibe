/**
 * The Clubs tab's stylesheet keeps its screen-reader labels inside the tab.
 *
 * Dec 9, 2026: `.cl-vh` (a skeleton's spoken "Loading clubs") is absolutely
 * positioned. With no positioned ancestor inside the phone pager it escaped
 * the off-screen Clubs panel and widened every campus tab to ~766px at 375px,
 * pushing the tab bar's right half off-screen. `.cl-tab` is its containing
 * block now, and the label is pinned to that box's corner.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const css = readFileSync(fileURLToPath(new URL("./clubs-tab.css", import.meta.url)), "utf8");

function rule(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  assert.ok(start >= 0, `${selector} rule exists`);
  return css.slice(start, css.indexOf("}", start));
}

test(".cl-tab is the containing block for its hidden labels", () => {
  assert.match(rule(".cl-tab"), /position:\s*relative/);
});

test(".cl-vh is pinned to its box, not left at a static spot off-screen", () => {
  const r = rule(".cl-vh");
  assert.match(r, /position:\s*absolute/);
  assert.match(r, /top:\s*0/);
  assert.match(r, /left:\s*0/);
});

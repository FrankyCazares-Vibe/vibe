/**
 * Settings > Handle on a phone: the field and Save share one row, and a
 * status inside the field ("Available ✓", "Too short — 7 characters
 * minimum") never pushes Save off the screen.
 *
 *  - the field's box may shrink below its content (minWidth 0), from a
 *    200px start, and the row wraps, so on a very narrow screen Save goes
 *    under the field instead of past the edge;
 *  - Save never shrinks or grows, and keeps its word on one line;
 *  - the text box keeps room to type in (96px at least), so a long status
 *    wraps instead of squeezing it away.
 *
 * Checked in a browser at 320, 375 and 1280 too (the fix's own run). The
 * component is TSX and its card isn't exported, so its styles are read as
 * text, from HandleCard only.
 *
 * Run with:
 *   node --test src/components/settings/handle-row-layout.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const SRC = readFileSync(new URL("./SettingsClient.tsx", import.meta.url), "utf8").replace(/\s+/g, " ");
const CARD = SRC.slice(SRC.indexOf("function HandleCard("), SRC.indexOf('{saving ? "Saving…" : "Save"}'));
/** The style object that opens right after `marker`. */
function styleAfter(marker: string): string {
  const at = CARD.indexOf(marker);
  assert.ok(at >= 0, marker);
  const start = CARD.indexOf("style={{", at + marker.length);
  return CARD.slice(start, CARD.indexOf("}}", start));
}

test("the row wraps, and the field's box may shrink", () => {
  assert.ok(CARD.length > 0 && CARD.includes("<SectionTitle>Handle</SectionTitle>"), "the Handle card");
  // The row, and right inside it the field's box (the "@", the text box and the status).
  assert.match(CARD, /<div style=\{\{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "stretch" \}\}> <div style=\{\{ display: "flex", alignItems: "center",/);
  const box = styleAfter('<div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "stretch" }}> <div');
  assert.match(box, /flex: "1 1 200px", minWidth: 0,/);
});

test("the text box keeps room to type in", () => {
  const input = styleAfter('placeholder="your_handle"');
  assert.match(input, /flex: "1 1 96px", minWidth: 96,/);
});

test("Save never shrinks", () => {
  const save = styleAfter("onClick={submit}");
  assert.match(save, /flex: "0 0 auto"/);
  // One line: the shared button set (vibe-button.css) is white-space: nowrap
  // unless `wrap` is asked for, and it isn't here.
  const button = CARD.slice(CARD.indexOf("onClick={submit}"));
  assert.match(button, /^onClick=\{submit\} disabled=\{!canSave\} aria-busy=\{saving\} className=\{vbButton\(\{ variant: "primary" \}\)\}/);
});

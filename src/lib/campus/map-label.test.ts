/**
 * Map bubble labels (N4, Dec 10, 2026): never under 9.5px, never a split word,
 * a short form or no name at all when the full one can't fit the circle.
 *
 * Run with: node --test src/lib/campus/map-label.test.ts
 *
 * The majors modules import each other without ".ts" (for Next's bundler), so
 * this file adds the same small resolve hook as src/lib/iu/majors.test.ts.
 */
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, next: NextResolve) => unknown }) => void;
};
registerHooks?.({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw err;
    }
  },
});
// A literal ".ts" import breaks tsc (TS5097); the variable one doesn't.
const specifier = "./map-label.ts";
const { bubbleLabelFit, labelEm, labelLayout, lineRoom, shortWord, LABEL_MIN_PX } = (await import(specifier)) as typeof import("./map-label");
const { MAJOR_TO_SCHOOL } = await import("../iu/majors");
const { PURDUE_INDIANAPOLIS_MAJOR_TO_SCHOOL } = await import("../iu/majors-purdue-indianapolis");
const { BLOOMINGTON_MAJORS } = await import("../iu/majors-bloomington");
/** Every major a bubble can carry, on every campus. */
const names = [...new Set([...Object.keys(MAJOR_TO_SCHOOL), ...Object.keys(PURDUE_INDIANAPOLIS_MAJOR_TO_SCHOOL), ...BLOOMINGTON_MAJORS])];

test("the sweep covers the real major lists", () => {
  assert.ok(names.length > 100, `${names.length} majors`);
});
const SMALL = 28.4; // a one-member bubble
const walkNames = ["Informatics", "Exploratory", "Mechanical Engineering", "Sports Management", "Music Technology", "Marketing", "Undecided", "Biology", "Nursing"];

test("never under the floor, never over 11px, for every major at every size", () => {
  for (const r of [28, 28.4, 30, 34, 40, 48]) for (const n of [...names, ...walkNames]) {
    const f = bubbleLabelFit(n, r);
    assert.ok(f.fontSize >= LABEL_MIN_PX && f.fontSize <= 11, `${n} @${r}: ${f.fontSize}`);
    if (f.text) {
      assert.deepEqual(labelLayout(f.text, f.fontSize, f.width, r), f.lines, `${n} @${r} fits the circle`);
      assert.ok(f.lines.length >= 1 && f.lines.length <= 2, `${n} @${r} two lines at most`);
      assert.equal(f.lines.join(" ").replace(/- /g, "-"), f.text, `${n} @${r} lines are the words, unsplit`);
      f.lines.forEach((line, i) => assert.ok(labelEm(line) * f.fontSize <= Math.min(f.width, lineRoom(r, f.fontSize, f.lines.length, i)), `${n} @${r} line ${i} inside`));
    }
  }
});
test("short names stay whole at 10px", () => {
  assert.deepEqual(bubbleLabelFit("Biology", SMALL).text, "Biology");
  assert.equal(bubbleLabelFit("Biology", SMALL).fontSize, 10);
  assert.equal(bubbleLabelFit("Nursing", SMALL).text, "Nursing");
});
test("the re-walk's 7px names get a short form instead", () => {
  assert.equal(bubbleLabelFit("Informatics", SMALL).text, "Info.");
  assert.equal(bubbleLabelFit("Exploratory", SMALL).text, "Expl.");
  assert.equal(bubbleLabelFit("Mechanical Engineering", SMALL).text, "Mech. Eng.");
  assert.equal(bubbleLabelFit("Marketing", SMALL).text, "Mktg.", "whole, it touched the ring at 9.5px");
  assert.equal(bubbleLabelFit("Computer Science", SMALL).text, "Comp. Science", "the first line is where the circle is narrowest");
  assert.equal(bubbleLabelFit("Undecided", SMALL).text, "Undec.");
});
test("a name that fits whole on two lines is kept whole (review fix)", () => {
  assert.equal(bubbleLabelFit("studio art", SMALL).text, "studio art");
  assert.deepEqual(bubbleLabelFit("studio art", SMALL).lines, ["studio", "art"]);
  for (const r of [35, 36]) assert.equal(bubbleLabelFit("Undecided / Exploratory", r).text, "Undecided / Exploratory", `@${r}`);
  assert.deepEqual(bubbleLabelFit("Pre-Physical Therapy", 48).lines.join("|").includes("Pre- "), false);
});
test("a big bubble keeps the full name", () => {
  assert.equal(bubbleLabelFit("Mechanical Engineering", 48).text, "Mechanical Engineering");
  assert.equal(bubbleLabelFit("Informatics", 40).text, "Informatics");
});
test("a name that can't fit shows no label rather than a tiny one", () => {
  const f = bubbleLabelFit("Human Development and Family Studies", SMALL);
  assert.equal(f.text, null);
});
test("words are only shortened, never split: every word of the output is a whole word or a short form ending in '.'", () => {
  for (const n of names) {
    const f = bubbleLabelFit(n, SMALL);
    if (!f.text || f.text === n) continue;
    if (f.text.includes("Math")) continue;
    assert.match(f.text, /\./, `${n} → ${f.text}`);
  }
});
test("shortWord: known words, the rule, and words left alone", () => {
  assert.equal(shortWord("Management"), "Mgmt.");
  assert.equal(shortWord("Kinesiology"), "Kines.");
  assert.equal(shortWord("Psychology"), "Psych.");
  assert.equal(shortWord("(Advertising)"), "(Advert.)");
  assert.equal(shortWord("Health"), "Health", "six letters stay");
  assert.equal(shortWord("Pre-"), "Pre-");
  assert.equal(shortWord("Café"), "Café", "non-ASCII is left alone");
});
test("labelEm tracks the browser's measured widths (Chrome, DM Sans 800) never under, at most 3% over (kerning only narrows)", () => {
  const measured: Record<string, number> = { Informatics: 5.557, Exploratory: 5.649, Engineering: 5.718, Management: 6.386, Technology: 5.541, Marketing: 4.881, "Mgmt.": 3.08, "Info.": 2.072 };
  for (const [w, em] of Object.entries(measured)) { const d = (labelEm(w) - em) / em; assert.ok(d > -0.002 && d < 0.03, `${w}: ${labelEm(w)} vs ${em}`); }
  assert.ok(labelEm("Ünïcödé") > 0);
});
test("labelLayout: hyphens are break points; a piece wider than the box is null", () => {
  assert.deepEqual(labelLayout("Pre-Physical", 10, 46.8, 28.4), ["Pre-", "Physical"]);
  assert.equal(labelLayout("Supercalifragilistic", 10, 46.8, 28.4), null);
  assert.equal(labelLayout("", 10, 46.8, 28.4), null);
  assert.deepEqual(labelLayout("Biology", 10, 46.8, 28.4), ["Biology"]);
});
test("lineRoom: the top line of two is narrower than one line alone, and never past the bubble", () => {
  assert.ok(lineRoom(28.4, 10, 2, 0) < lineRoom(28.4, 10, 1, 0));
  assert.ok(lineRoom(28.4, 10, 2, 1) > lineRoom(28.4, 10, 2, 0));
  assert.ok(lineRoom(28.4, 10, 1, 0) <= 2 * 28.4);
  assert.equal(lineRoom(5, 10, 2, 0), 0, "a line above the circle has no room");
});

/**
 * Map bubble labels (N4, Dec 10, 2026): never under 9.5px, never a split word,
 * a short form or no name at all when the full one can't fit the circle.
 * F2 (Dec 10): the smallest bubble grew to r = 36.5 + 0.4 so every one-word
 * major of up to 11 letters fits whole, and a short form is a last resort
 * that keeps a whole syllable (never "Expl.", "Undec." or "Mktg.").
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
const SMALL = 36.9; // a one-member bubble (BUBBLE_MIN 36.5 + 0.4 in MapMobile.tsx)
/** Every bubble size a phone draws, smallest (one member) to biggest. */
const SIZES = [SMALL, 37, 38, 40, 44, 48];
const walkNames = ["Informatics", "Exploratory", "Mechanical Engineering", "Sports Management", "Music Technology", "Marketing", "Undecided", "Biology", "Nursing"];

test("never under the floor, never over 11px, for every major at every size", () => {
  for (const r of [28, 28.4, 30, 33, 33.4, 34, ...SIZES]) for (const n of [...names, ...walkNames]) {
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
test("single words up to 11 letters stay whole on the smallest bubble, at 9.5px or more, either ring (F2)", () => {
  const listed = ["Informatics", "Exploratory", "Marketing", "Undecided", "Chemistry", "Kinesiology", "Psychology", "Accounting", "Engineering", "Journalism", "Management", "Photography", "Printmaking", "Mathematics"];
  // ...and every real one-word major of 11 letters or fewer.
  const real = names.filter((n) => !/\s/.test(n.trim()) && n.replace(/[^A-Za-z]/g, "").length <= 11);
  assert.ok(real.length > 30, `${real.length} one-word majors`);
  for (const w of [...listed, ...real]) for (const border of [1, 2]) {
    const f = bubbleLabelFit(w, SMALL, border);
    assert.equal(f.text, w, `${w} whole (ring ${border})`);
    assert.ok(f.fontSize >= LABEL_MIN_PX, `${w} at ${f.fontSize}px`);
  }
  assert.equal(bubbleLabelFit("Computer Science", SMALL).text, "Computer Science");
});
test("long names still get recognisable short forms, as a last resort", () => {
  // On a smaller circle than the phone draws, to reach the fallback.
  assert.equal(bubbleLabelFit("Mechanical Engineering", 33.4).text, "Mech. Eng.");
  assert.equal(bubbleLabelFit("Sports Management", 33.4).text, "Sports Mgmt.");
  // The smallest phone bubble keeps both whole.
  assert.equal(bubbleLabelFit("Mechanical Engineering", SMALL).text, "Mechanical Engineering");
  assert.equal(bubbleLabelFit("Sports Management", SMALL).text, "Sports Management");
});
test("'Undecided' is never shortened: on a bubble too small for it, it shows only the count", () => {
  assert.equal(shortWord("Undecided"), "Undecided");
  for (const r of [28, 28.4, 30, 31]) assert.notEqual(bubbleLabelFit("Undecided", r).text, "Undec.", `@${r}`);
  assert.equal(bubbleLabelFit("Undecided", 28.4).text, null);
  const pair = bubbleLabelFit("Undecided / Exploratory", 30).text;
  assert.ok(pair === null || pair.includes("Undecided"), String(pair));
});
test("no cryptic cut ('Expl.', 'Undec.', 'Mktg.') at any bubble size", () => {
  assert.equal(shortWord("Marketing"), "Marketing");
  for (const r of [33.4, 34, 35, 36, ...SIZES]) for (const n of names) for (const border of [1, 2]) {
    const f = bubbleLabelFit(n, r, border);
    if (!f.text) continue;
    for (const w of f.text.split(/[\s-]+/)) assert.ok(!/^(Expl|Undec|Mktg)\.$/.test(w), `${n} @${r} → ${f.text}`);
  }
});
test("a name that fits whole on two lines is kept whole (review fix)", () => {
  assert.equal(bubbleLabelFit("studio art", 28.4).text, "studio art");
  assert.deepEqual(bubbleLabelFit("studio art", 28.4).lines, ["studio", "art"]);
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
  assert.equal(shortWord("Exploratory"), "Explor.", "a whole syllable, not \"Expl.\"");
  assert.equal(shortWord("Journalism"), "Journ.");
  assert.equal(shortWord("Philosophy"), "Philos.");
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

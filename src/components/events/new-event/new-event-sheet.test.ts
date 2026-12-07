/**
 * Source checks on the New event sheet (round 5, Dec 7, 2026): its words,
 * the key's rule, what Post sends, and the guards on the way out. The rules
 * themselves are tested in src/lib/events/new-event-form.test.ts.
 *
 * Run with: node --test src/components/events/new-event/new-event-sheet.test.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const DIR = new URL("./", import.meta.url);
const read = (name: string) => readFileSync(new URL(name, DIR), "utf8");
const files = readdirSync(DIR).filter((f) => f.endsWith(".tsx") || (f.endsWith(".ts") && !f.endsWith(".test.ts")));
const noComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

/** Every quoted string and JSX text run: what a person can read or hear. */
function words(src: string): string[] {
  const code = noComments(src);
  const quoted = [...code.matchAll(/"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
  const jsx = [...code.matchAll(/>([^<>{}\n]*[A-Za-z][^<>{}\n]*)</g)].map((m) => m[1]);
  return [...quoted, ...jsx].filter((w) => !w.startsWith("@/") && !w.startsWith("./"));
}

test("the sheet never says the old form's words", () => {
  const banned = /\b(create|creating|publish|on behalf of|verified org|attendees|org)\b/i;
  for (const f of files) {
    for (const w of words(read(f))) assert.doesNotMatch(w, banned, `${f}: "${w}"`);
  }
});

test("the sheet's own words, as the boards have them", () => {
  const body = read("NewEventBody.tsx");
  for (const w of ['"Edit event."', '"New event."', '"Post event"', '"Posting…"', '"Save changes"', '"Saving…"', `"What's happening?"`, '"Add a time"', '"Add a place"', '"Add details"', '"Changes show right away."', '"Changes show for members right away."']) {
    assert.ok(body.includes(w), `NewEventBody says ${w}`);
  }
  assert.match(body, /`Posting as \$\{p\.club\.name\}\. Your name isn't on it\.`/);
  assert.match(read("More.tsx"), />More<\/span>[\s\S]*Picture, members only/);
  assert.match(read("SheetParts.tsx"), /Post one again/);
  assert.match(read("NewEventSheet.tsx"), /message: "Posted\. It's in Events\."/);
});

test("the key: the line style while off, the ink key when ready; never while a picture uploads", () => {
  const body = read("NewEventBody.tsx");
  assert.match(body, /variant: p\.ready \|\| p\.busy \? "primary" : "secondary", block: true/);
  assert.match(body, /if \(p\.ready\) p\.onSubmit\(\);/);
  const sheet = read("NewEventSheet.tsx");
  assert.match(sheet, /const ready = !busy && !cover\.uploading && !!club && canPost\(title, when\) && \(!editing \|\| dirty\);/);
});

test("Post sends no icon (new events have none) and only a picture that uploaded", () => {
  const sheet = read("NewEventSheet.tsx");
  const post = sheet.slice(sheet.indexOf('"/api/events", {'), sheet.indexOf('failure: "Couldn\'t post the event."'));
  assert.ok(post.length > 0);
  assert.doesNotMatch(post, /\bicon\b/);
  assert.match(post, /typeof cover\.coverKey === "string" \? \{ cover_key: cover\.coverKey \}/);
});

test("every way out asks first when something is typed, and waits while a write is out", () => {
  const sheet = read("NewEventSheet.tsx");
  assert.match(sheet, /if \(busy\) return;\s*if \(cover\.pending\) cover\.cancelPick\(\);\s*else if \(asking\) setAsking\(false\);\s*else if \(dirty\) setAsking\(true\);\s*else onClose\(\);/);
  assert.match(sheet, /useLayerHistory\(true, onClose,/);
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /if \(!open\) onRequestClose\(\);/);
  assert.match(frame, /onClose=\{onRequestClose\}/);
  // The cropper is portalled to <body>. A mounted vaul drawer can't switch
  // `modal` (its Overlay's hooks change count and React throws), so on a phone
  // the drawer steps aside while the cropper is up.
  assert.doesNotMatch(frame, /\smodal=\{/);
  assert.match(read("NewEventBody.tsx"), /if \(p\.phone && cropper\) return cropper;/);
});

test("closing on a phone hands focus back to what opened the sheet", () => {
  const frame = read("NewEventFrame.tsx");
  assert.match(frame, /onCloseAutoFocus=\{\(e\) => \{\s*e\.preventDefault\(\);\s*onReturnFocus\?\.\(\);/);
  const body = read("NewEventBody.tsx");
  assert.match(body, /if \(opener && opener\.isConnected\) opener\.focus\(\{ preventScroll: true \}\);/);
  assert.match(body, /onReturnFocus=\{returnFocus\}/);
});

test("re-tapping the picked day changes nothing (an event under way keeps its start)", () => {
  assert.match(read("NewEventBody.tsx"), /if \(dayKey === when\.dayKey\) return;/);
});

test("Night and Light come from the tokens: no dark colour is written into the sheet", () => {
  for (const f of files) {
    // Shadows are the one place a dark rgba belongs (CardSheet's own numbers).
    const code = noComments(read(f)).replace(/boxShadow:[^\n]*/g, "");
    assert.doesNotMatch(code, /#(0C0B0B|161515|1D1C1B|141416|000000)\b/i, f);
    assert.doesNotMatch(code, /rgba\(\s*(0|8|12|20|22),\s*\d+,\s*\d+/, f);
  }
});

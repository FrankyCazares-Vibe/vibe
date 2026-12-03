import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// A path in a variable, as signed-in-account.test.ts does: node needs the .ts, tsc refuses it typed in.
const CLASSES = "./vibe-button-classes.ts";
const { vbButton } = (await import(CLASSES)) as typeof import("./vibe-button-classes");

/**
 * The app's one set of buttons (Dec 2, 2026): what it promises, read from
 * the source. One look in one file, the static pages on the same bytes, the
 * words readable in both looks, and no call to action back on a coral fill.
 */
const ROOT = new URL("../../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), "utf8");

test("the static pages load the same bytes as the app", () => {
  assert.equal(read("public/html/_buttons.css"), read("src/components/ui/vibe-button.css"));
  assert.match(read("src/app/globals.css"), /@import "\.\.\/components\/ui\/vibe-button\.css";/);
});

test("class names: the variant, the size only when not md, then block, wrap and the caller's", () => {
  assert.equal(vbButton(), "vb-btn vb-btn--primary");
  assert.equal(vbButton({ variant: "secondary", size: "sm" }), "vb-btn vb-btn--secondary vb-btn--sm");
  assert.equal(vbButton({ variant: "quiet", size: "md", block: true, wrap: true, className: "x" }), "vb-btn vb-btn--quiet vb-btn--block vb-btn--wrap x");
  // every class the helper can name has a rule
  const css = read("src/components/ui/vibe-button.css");
  for (const name of ["primary", "secondary", "quiet", "danger", "sm", "lg", "block", "wrap"]) {
    assert.match(css, new RegExp(`\\.vb-btn--${name}\\b[^{]*\\{`), name);
  }
});

// ── Contrast, from the triples the CSS actually sets ──────────────────────

type RGB = [number, number, number];
function triple(block: string, name: string): RGB {
  const m = new RegExp(`${name}:\\s*(\\d+),\\s*(\\d+),\\s*(\\d+);`).exec(block);
  assert.ok(m, `${name} is set`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function blockAfter(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`) >= 0 ? css.indexOf(`${selector} {`) : css.indexOf(`${selector},`);
  assert.ok(at >= 0, selector);
  const open = css.indexOf("{", at);
  return css.slice(open, css.indexOf("}", open));
}
const lum = ([r, g, b]: RGB) => {
  const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: RGB, b: RGB) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const over = (fg: RGB, bg: RGB, alpha: number): RGB => fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha))) as RGB;

test("both looks: the key's words, the danger words, the line and the focus ring are readable", () => {
  const css = read("src/components/ui/vibe-button.css");
  const looks = { Light: blockAfter(css, ":root"), Night: blockAfter(css, ':root[data-theme="dark"]') };
  for (const [look, block] of Object.entries(looks)) {
    const ink = triple(block, "--btn-ink-rgb");
    const page = triple(block, "--btn-page-rgb");
    const danger = triple(block, "--btn-danger-rgb");
    assert.ok(ratio(page, ink) >= 7, `${look}: the key's words ${ratio(page, ink).toFixed(1)}:1`);
    assert.ok(ratio(danger, page) >= 4.5, `${look}: danger words ${ratio(danger, page).toFixed(1)}:1`);
    // the secondary's 1 px line at 50% ink, and the danger line at 55%: WCAG 1.4.11 asks 3:1 of a control's edge
    assert.ok(ratio(over(ink, page, 0.5), page) >= 3, `${look}: the line ${ratio(over(ink, page, 0.5), page).toFixed(1)}:1`);
    // the focus ring is the ink itself
    assert.ok(ratio(ink, page) >= 7, `${look}: the focus ring`);
  }
  // Night's danger also sits on the cards (--paper #161515 in Night)
  assert.ok(ratio(triple(looks.Night, "--btn-danger-rgb"), [22, 21, 21]) >= 4.5, "Night danger on a card");
});

test("the states: hover on fine pointers only, press, focus ring, disabled, busy, reduced motion, forced colours", () => {
  const css = read("src/components/ui/vibe-button.css");
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/);
  assert.match(css, /\.vb-btn:active:not\(:disabled, \[aria-disabled="true"\]\) \{\s*transform: scale\(0\.96\)/);
  assert.match(css, /\.vb-btn:focus-visible \{\s*outline: 2px solid rgb\(var\(--btn-ink-rgb\)\);\s*outline-offset: 3px;/);
  assert.match(css, /\.vb-btn:disabled,\s*\.vb-btn\[aria-disabled="true"\] \{\s*opacity: 0\.4;\s*cursor: not-allowed;/);
  // busy comes after disabled, so a button that is both reads as working
  assert.ok(css.indexOf('.vb-btn[aria-busy="true"]') > css.indexOf(".vb-btn:disabled,"));
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
  // a small pill keeps a 44 px target
  assert.match(css, /\.vb-btn--sm::before \{[^}]*inset: -4px 0;/);
  // motion is transform and opacity (and the edge's colour), never layout
  for (const m of css.matchAll(/transition:([^;]+);/g)) {
    assert.doesNotMatch(m[1], /\b(width|height|padding|margin|top|left|background)\b/, m[1]);
  }
});

// ── No call to action back on coral ───────────────────────────────────────

/** Opening <button> and <Link> tags, with the attributes between their braces. */
function openingTags(src: string): string[] {
  const out: string[] = [];
  const re = /<(button|Link)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let depth = 0;
    let quote: string | null = null;
    for (let i = m.index + 1; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === quote && src[i - 1] !== "\\") quote = null;
        continue;
      }
      // a comment inside the tag (`// it's…`) is skipped, so its apostrophe is never a quote
      if (c === "/" && src[i + 1] === "/") {
        i = src.indexOf("\n", i);
        if (i < 0) break;
        continue;
      }
      if (c === "/" && src[i + 1] === "*") {
        i = src.indexOf("*/", i + 2) + 1;
        if (i <= 0) break;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) {
        out.push(src.slice(m.index, i + 1));
        break;
      }
    }
  }
  return out;
}

const CORAL_FILL = /background(?:Color)?:\s*["'`]?(?:var\(--coral\)|#ff5c35|linear-gradient\([^)]*#ff5c35)/i;

test("no button or button-like link paints itself coral", () => {
  const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard", "src/**/*.tsx"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => f && !f.startsWith("src/components/landing/"));
  const found: string[] = [];
  for (const file of files) {
    for (const tag of openingTags(read(file))) {
      if (CORAL_FILL.test(tag)) found.push(`${file}: ${tag.slice(0, 80).replace(/\s+/g, " ")}`);
    }
  }
  assert.deepEqual(found, [], "use the shared set (vibe-button.tsx); coral is for the dot, a word or a badge");
});

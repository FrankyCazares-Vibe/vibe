/**
 * What the Privacy Policy says about the security cookie, vibe_known_device,
 * and the sign-in slow-downs it is part of. Section 7 lists it with the
 * sign-in cookies, as strictly necessary; section 3d says what a slow-down
 * can do and that a browser holding the cookie is spared.
 *
 * The cookie is set after an @username or email log-in, lasts 90 days, says
 * which account logged in, is signed by the server, and stays when you sign
 * out. If any of that changes in the sign-in code, change these lines too.
 *
 * Run with:
 *   node --test src/lib/legal/known-device-policy.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../../", import.meta.url);
const readRoot = (file: string) => readFileSync(new URL(file, root), "utf8");

/** One line, with the TSX entities, links and the Markdown bold written plainly. */
function plain(text: string): string {
  return text
    .replace(/\{" "\}/g, " ")
    .replace(/<Sec to="[^"]+">([^<]*)<\/Sec>/g, "$1")
    .replace(/&apos;/g, "'")
    .replace(/&ldquo;|&rdquo;|&quot;/g, '"')
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ");
}

/** The text between two markers. */
function between(text: string, start: string, end: string, where: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `${where}: cannot find "${start}" then "${end}"`);
  return plain(text.slice(from, to));
}

const TEXT_FILE = "handoffs/legal-2026-10-04-privacy-v3/privacy-policy-final.md";
const PAGE_DIR = "src/app/legal/privacy/";

const SECTIONS: ReadonlyArray<{ name: string; md: [string, string]; page: [string, string, string]; says: string[] }> = [
  {
    name: "section 7",
    md: ["\n## 7. ", "\n## 8. "],
    page: ["sections-6-8.tsx", "<SectionH2 n={7} />", "<SectionH2 n={8} />"],
    says: [
      "Vibe sets two kinds of cookies, and both are strictly necessary (Vibe can't work safely without them).",
      "The first kind keeps you signed in.",
      "The second kind is one security cookie, named vibe_known_device. Vibe sets it when you log in with your @username or your email, and it lasts 90 days.",
      "It says which account logged in on that browser, and our servers sign it, so it can't be changed or made up.",
      "It lets that browser sign in to your account even while we are slowing down wrong passwords tried from somewhere else (section 3d).",
      "Signing out does not remove it. It goes when its 90 days end, or when you clear your browser data for Vibe.",
      "There are no advertising or tracking cookies.",
    ],
  },
  {
    name: "section 3d",
    md: ["\n### 3d. ", "\n### 3e. "],
    page: ["sections-1-3-b.tsx", '<SubH3 n="3d" />', "</LegalUL>"],
    says: [
      "Some of these counts slow down wrong passwords at sign-in.",
      "That can briefly slow sign-in to one account, but not on a browser that has logged in to it in the last 90 days (section 7).",
      "When sign-in is under very heavy load, logging in on a new browser can pause for a few minutes.",
    ],
  },
];

test("both copies list the security cookie and the sign-in slow-downs, in their sections", () => {
  const md = readRoot(TEXT_FILE);
  for (const s of SECTIONS) {
    const text = between(md, s.md[0], s.md[1], TEXT_FILE);
    const [file, from, to] = s.page;
    const page = between(readRoot(PAGE_DIR + file), from, to, file);
    for (const phrase of s.says) {
      assert.ok(text.includes(phrase), `the text's ${s.name} is missing "${phrase}"`);
      assert.ok(page.includes(phrase), `the page's ${s.name} (${file}) is missing "${phrase}"`);
    }
  }
});

test("neither copy still says the sign-in cookies are the only ones", () => {
  const page = ["sections-6-8.tsx", "sections-1-3-b.tsx"].map((f) => plain(readRoot(PAGE_DIR + f))).join(" ");
  for (const [where, text] of [["text", plain(readRoot(TEXT_FILE))], ["page", page]] as const) {
    assert.ok(!text.includes("The only cookies Vibe sets"), `the ${where} still says the sign-in cookies are the only ones`);
    // Section 7 is the one place that names it; 3d points there.
    assert.equal((text.match(/vibe_known_device/g) ?? []).length, 1, `the ${where} names the cookie once`);
  }
});

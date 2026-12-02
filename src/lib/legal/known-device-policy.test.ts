/**
 * What the Privacy Policy says about the security cookie, vibe_known_device,
 * and the sign-in slow-downs it is part of. Section 7 lists it with the
 * sign-in cookies, as strictly necessary; section 3d says what a slow-down
 * can do and which browser is spared.
 *
 * Vibe's own sign-in sets it after an @username or confirmed-email log-in,
 * and the quick sign-up sets it when it makes the account. A log-in with an
 * account's own sign-in email goes straight to Supabase and sets none. It
 * lasts 90 days, holds a signed value that names nobody, stops working when
 * the password changes, is replaced by another account's, and stays when you
 * sign out. If any of that changes in the sign-in code, change these lines
 * too. The last test reads the cookie's name, age and path from
 * src/lib/auth/known-device.ts.
 *
 * Run with:
 *   node --test src/lib/legal/known-device-policy.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";

// Lets known-device.ts load here: "server-only" becomes an empty module and
// "@/..." points into src (the same hooks as join-first-policy.test.ts).
type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("known-device-policy.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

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
      "The second kind is one security cookie, named vibe_known_device.",
      "Vibe sets it after you log in through Vibe's own sign-in with your @username or an email you've confirmed, and when you make an account with the quick sign-up. It lasts 90 days.",
      "It holds a value our servers sign, so it can't be changed or made up. The value names nobody, and it stops working when your password changes.",
      "It lets that browser sign in to your account even while we are slowing down wrong passwords tried from somewhere else (section 3d).",
      "A browser holds one at a time, so when another account gets one there, it replaces yours.",
      "Not every email log-in sets it. Some accounts, such as those made the older way, sign in with their own email (section 3a). Logging in with that email goes straight to Supabase's sign-in software and sets no security cookie.",
      "Signing out does not remove the security cookie. It goes when its 90 days end, or when you clear your browser data for Vibe.",
      "There are no advertising or tracking cookies.",
    ],
  },
  {
    name: "section 3d",
    md: ["\n### 3d. ", "\n### 3e. "],
    page: ["sections-1-3-b.tsx", '<SubH3 n="3d" />', "</LegalUL>"],
    says: [
      "Some of these counts slow down wrong passwords at sign-in.",
      // A count can be spent again each window, so not "briefly".
      "That can slow sign-in to one account for a few minutes at a time.",
      "A browser where you logged in to it through Vibe's own sign-in, with your @username or an email you've confirmed, or where you made it with the quick sign-up, is spared from wrong passwords tried on other networks for 90 days.",
      // Each browser with the cookie is spared, not only the last one; the
      // network limits still apply; and the device's own count can end it.
      "That ends sooner if another account logs in there, if the password changes, or if that browser types many wrong passwords itself (section 7).",
      "When sign-in is under very heavy load, sign-in from other browsers can pause for a few minutes.",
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

test("neither copy still says the sign-in cookies are the only ones, or the cookie's older lines", () => {
  const page = ["sections-6-8.tsx", "sections-1-3-b.tsx"].map((f) => plain(readRoot(PAGE_DIR + f))).join(" ");
  for (const [where, text] of [["text", plain(readRoot(TEXT_FILE))], ["page", page]] as const) {
    assert.ok(!text.includes("The only cookies Vibe sets"), `the ${where} still says the sign-in cookies are the only ones`);
    for (const old of [
      // Not every email log-in sets it.
      "Vibe sets it when you log in with your @username or your email",
      // It names nobody.
      "It says which account logged in on that browser",
      // Only one browser is spared, and only for a while.
      "That can briefly slow sign-in to one account",
      "but not on a browser that has logged in to it in the last 90 days",
      "The browser where you last logged in to it",
      "logging in on a new browser can pause",
    ]) {
      assert.ok(!text.includes(old), `the ${where} still says "${old}"`);
    }
    // Section 7 is the one place that names it; 3d points there.
    assert.equal((text.match(/vibe_known_device/g) ?? []).length, 1, `the ${where} names the cookie once`);
  }
});

// Section 7 names the cookie and its 90 days from the sign-in code itself, and
// the cookie goes only to sign-in, never with a page load (no trackers).
test("section 7's name and 90 days are the sign-in code's, and the cookie goes only to sign-in", async () => {
  const file = "src/lib/auth/known-device.ts";
  const path = "../auth/known-device.ts";
  let code: Record<string, unknown>;
  try {
    code = (await import(path)) as Record<string, unknown>;
  } catch (err) {
    assert.fail(`${file} does not load (${(err as Error).message}): section 7 and 3d rest on it`);
  }
  const names = ["KNOWN_DEVICE_COOKIE", "KNOWN_DEVICE_MAX_AGE_SEC", "KNOWN_DEVICE_PATH"];
  const missing = names.filter((n) => code[n] === undefined);
  assert.deepEqual(missing, [], `${file} no longer exports ${missing.join(", ")}: section 7 and 3d rest on them`);
  const { KNOWN_DEVICE_COOKIE: name, KNOWN_DEVICE_MAX_AGE_SEC: maxAge, KNOWN_DEVICE_PATH: cookiePath } = code;
  assert.equal(typeof name, "string", "KNOWN_DEVICE_COOKIE is a name");
  assert.equal(typeof maxAge, "number", "KNOWN_DEVICE_MAX_AGE_SEC is a number of seconds");
  assert.equal(typeof cookiePath, "string", "KNOWN_DEVICE_PATH is a path");
  const days = (maxAge as number) / 86400;
  assert.ok(Number.isInteger(days), `KNOWN_DEVICE_MAX_AGE_SEC is ${maxAge}, not whole days: update section 7`);

  const seven = SECTIONS.find((s) => s.name === "section 7");
  assert.ok(seven);
  const copies = [
    ["text", between(readRoot(TEXT_FILE), seven.md[0], seven.md[1], TEXT_FILE)],
    ["page", between(readRoot(PAGE_DIR + seven.page[0]), seven.page[1], seven.page[2], seven.page[0])],
  ] as const;
  for (const [where, text] of copies) {
    assert.ok(
      text.includes(`The second kind is one security cookie, named ${name as string}.`),
      `the ${where}'s section 7 doesn't name the cookie the code sets (${name as string})`,
    );
    assert.ok(text.includes(`It lasts ${days} days.`), `the ${where}'s section 7 doesn't say the code's ${days} days`);
    assert.ok(text.includes(`It goes when its ${days} days end`), `the ${where}'s section 7 doesn't end it after ${days} days`);
  }
  const threeD = SECTIONS.find((s) => s.name === "section 3d");
  assert.ok(threeD);
  for (const text of [
    between(readRoot(TEXT_FILE), threeD.md[0], threeD.md[1], TEXT_FILE),
    between(readRoot(PAGE_DIR + threeD.page[0]), threeD.page[1], threeD.page[2], threeD.page[0]),
  ]) {
    assert.ok(text.includes(`tried on other networks for ${days} days`), `section 3d doesn't spare the browser for the code's ${days} days`);
  }
  // Sent only to the sign-in routes: section 7 calls it a security cookie, and
  // the cookie notice says no trackers.
  assert.match(cookiePath as string, /^\/api\/auth(\/|$)/, `KNOWN_DEVICE_PATH is "${cookiePath as string}": the cookie now goes beyond sign-in`);
});

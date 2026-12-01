/**
 * The look every code email shares (code-email-html.ts, Nov 30, 2026): one
 * code and nothing to tap, nothing fetched, small, readable when a mail app
 * drops the styles, and the same file Supabase sends for sign-up.
 *
 * Run with:
 *   node --test src/lib/email/code-email-html.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { CodeEmail } from "./code-email-html";

// A variable, so TypeScript doesn't mind the ".ts" that Node needs.
const specifier = "./code-email-html.ts";
const { codeEmailHtml } = (await import(specifier)) as typeof import("./code-email-html");

const readRoot = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
const noComments = (html: string) => html.replace(/<!--[\s\S]*?-->\n?/g, "");

const SAFETY = "Never share this code. Vibe will never ask you for it.";
const SIGN_UP: CodeEmail = {
  code: "{{ .Token }}",
  line: "Type it on the Vibe sign-up page to finish signing up. It works for 1 hour, and only the newest code works.",
  bold: ["1 hour"],
  small: "Didn't sign up for Vibe? Ignore this email and nothing happens.",
};
const SCHOOL: CodeEmail = {
  code: "00000101",
  line: "Type it on the Vibe page where you asked for this email. It works for at least 6 hours.",
  bold: ["at least 6 hours"],
  small: `${SAFETY} If you didn't start this, ignore this email.`,
};
const EMAILS: Record<string, CodeEmail> = {
  "sign-up": SIGN_UP,
  school: SCHOOL,
  personal: {
    code: "00000101",
    line: "Type it in Vibe to add this address to your account. It works for 30 minutes.",
    bold: ["30 minutes"],
    small: `${SAFETY} If you didn't start this, ignore this email.`,
  },
  "check-in": {
    code: "00000101",
    line: "Once a year we check that you still have this school inbox. Open Vibe and type this code. Or add a personal email in Settings and we won't ask again.",
    small: SAFETY,
  },
  countdown: {
    code: "00000101",
    line: "We asked whether you still have this school inbox and didn't hear back. Type this code in Vibe, or add a personal email in Settings, by December 14, 2026. If you do neither, your Vibe account and everything in it will be deleted then.",
    bold: ["by December 14, 2026", "your Vibe account and everything in it will be deleted then"],
    small: SAFETY,
  },
};

/** What a reader gets with every style gone, one line per block. */
function words(html: string): string[] {
  return noComments(html)
    .replace(/<head>[\s\S]*?<\/head>/, "")
    .replace(/<\/?(?:span|strong)\b[^>]*>/g, "")
    .replace(/<[^>]+>/g, "\n")
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

test("Supabase's sign-up email is this look, byte for byte", () => {
  // Production is the dashboard copy of this file: if this changes, paste it again.
  assert.equal(noComments(readRoot("supabase/templates/confirmation.html")), codeEmailHtml(SIGN_UP));
});

for (const [name, email] of Object.entries(EMAILS)) {
  const html = codeEmailHtml(email);

  test(`${name}: nothing to tap, nothing fetched, nothing hidden`, () => {
    for (const re of [
      /href/i,
      /<(?:a|img|svg|link|script|iframe|form|input|button|object|video)\b/i,
      /src=|url\(|@import|@font-face/i,
      /https?:|www\./i,
      /display:\s*none|visibility:\s*hidden|opacity|font-size:\s*0|max-height:\s*0/i,
      /&(?:zwnj|zwj|shy|nbsp|#\d+|#x[0-9a-f]+);/i,
      /\b(?:IU|Indiana|Purdue)\b/,
    ]) {
      assert.doesNotMatch(html, re, `${name} carries ${re}`);
    }
    assert.match(html, /^[\x20-\x7e\n]*$/, "plain ASCII, so no invisible characters");
    assert.deepEqual(html.match(/[\w.+-]+@[\w.-]+\w/g), ["help@connectvibe.app"]);
    assert.ok(Buffer.byteLength(html) < 4096, `${Buffer.byteLength(html)} bytes`);
  });

  test(`${name}: one code in one piece, and one coral full stop`, () => {
    assert.equal(html.split(`>${email.code}</p>`).length, 2);
    assert.equal(html.split(email.code).length, 2);
    assert.equal(html.match(/#FF5C35/gi)?.length, 1);
    assert.ok(html.includes('>vibe<span style="color:#FF5C35;">.</span></p>'));
  });

  test(`${name}: reads in order with every style gone`, () => {
    assert.deepEqual(words(html), [
      "vibe.",
      "Your Vibe code.",
      email.code,
      ...email.line.split(/(?<=\.) (?=[A-Z])/),
      email.small,
      "Questions: help@connectvibe.app",
    ]);
    for (const phrase of email.bold ?? []) assert.ok(html.includes(`<strong>${phrase}</strong>`), phrase);
  });

  test(`${name}: a background never comes without its text color, inline or in dark mode`, () => {
    const blocks = [...(html.match(/style="[^"]*"/g) ?? []), ...(html.match(/\.[a-z]+\{[^}]*\}/g) ?? [])];
    const filled = blocks.filter((s) => s.includes("background"));
    assert.ok(filled.length >= 6, `${filled.length}`);
    for (const s of filled) assert.match(s, /background-color:#[0-9A-F]{6}(?: !important)?;color:#[0-9A-F]{6}/);
    assert.doesNotMatch(html, /bgcolor|border-(?:top|bottom|left|right|color)|border:/);
  });
}

test("a bold phrase that isn't in the line exactly once is a mistake, not a silent miss", () => {
  const base: CodeEmail = { code: "00000101", line: "It works for 1 hour. Not for 1 hour more.", small: SAFETY };
  assert.throws(() => codeEmailHtml({ ...base, bold: ["2 hours"] }), /exactly once/);
  assert.throws(() => codeEmailHtml({ ...base, bold: ["1 hour"] }), /exactly once/);
  assert.ok(codeEmailHtml({ ...base, line: "Keep $& as it is.", bold: ["$&"] }).includes("<strong>$&</strong>"));
});

/** WCAG contrast between two #RRGGBB colors. */
function contrast(a: string, b: string): number {
  const light = (hex: string) =>
    [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("every word is at least 4.5:1, in light and in dark mode", () => {
  const html = codeEmailHtml(SCHOOL);
  const pairs = [...html.matchAll(/background-color:(#[0-9A-F]{6})(?: !important)?;color:(#[0-9A-F]{6})/g)];
  assert.ok(pairs.length >= 6);
  for (const [, page, ink] of pairs) assert.ok(contrast(page, ink) >= 4.5, `${ink} on ${page}`);
  // The small print has its own color on the page: light, then dark.
  assert.ok(html.includes('color:#5C5853;font-size:15px') && contrast("#FFFFFF", "#5C5853") >= 4.5);
  assert.ok(html.includes(".sm{color:#CFC8BE !important}") && contrast("#0C0B0B", "#CFC8BE") >= 4.5);
});

test("the app sends this look for all three of its code emails", () => {
  const src = readRoot("src/lib/email/resend-transactional.ts");
  assert.equal(src.match(/html: codeEmailHtml\(\{/g)?.length, 3);
  // Vibe starts the yearly check-in, and ignoring it can end with the account
  // deleted, so neither its HTML nor its text says "ignore this email".
  const checkin = src.slice(src.indexOf("export async function sendSchoolCheckinEmail("));
  const body = checkin.slice(0, checkin.indexOf("\n}\n"));
  assert.ok(body.includes("small: CODE_SAFETY })"));
  assert.doesNotMatch(body, /CODE_SAFETY_OR_IGNORE|ignore this email/);
});

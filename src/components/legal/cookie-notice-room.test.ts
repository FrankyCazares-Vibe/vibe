/**
 * On a phone the cookie notice covers nothing on the sign-in and sign-up
 * pages. Before, at 375 by 812 it sat over the quick start's "Type it here"
 * link, and on the account step it stayed hidden for good because Continue
 * was always under its place. Three locks:
 *   1. cookieNoticeRoom: the room is the notice's height, its distance from
 *      the bottom of the window and the clear gap;
 *   2. the notice keeps clear of every field, box, button and link on those
 *      pages, not only the main button;
 *   3. while it is up it puts that room on <html> and the pages' stylesheet
 *      adds it to their foot; closing it takes the room back.
 * The layout itself was checked in a browser at 375 by 812 (before and after
 * screenshots with the change); this file pins the parts that make it work.
 *
 * Run with:
 *   node --test src/components/legal/cookie-notice-room.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const rules = (await import("../../lib/legal/cookie-notice.ts" as string)) as typeof import("../../lib/legal/cookie-notice");

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const component = read("./CookieNotice.tsx");
const css = read("./cookie-notice.css");

test("the room: the notice's height, its offset from the bottom and the gap", () => {
  assert.equal(rules.cookieNoticeRoom(113, 12), 113 + 12 + rules.COOKIE_NOTICE_GAP);
  assert.equal(rules.cookieNoticeRoom(112.4, 12.2), 133);
  assert.equal(rules.cookieNoticeRoom(52, 12, 0), 64);
  // A safe area below a phone's home bar counts too.
  assert.equal(rules.cookieNoticeRoom(113, 46), 167);
  // Nothing to measure, nothing kept.
  for (const height of [0, -5, Number.NaN]) assert.equal(rules.cookieNoticeRoom(height, 12), 0);
  assert.equal(rules.cookieNoticeRoom(113, Number.NaN), 121);
});

test("it keeps clear of every field, box, button and link on the sign-in pages", () => {
  const list = rules.COOKIE_NOTICE_KEEP_CLEAR.split(/,\s*(?![^()]*\))/).map((s) => s.trim());
  assert.ok(list.includes(".vibe-auth-page :is(input, select, textarea, label, button, a)"), list.join(" | "));
  // What it kept clear of before stays.
  for (const kept of [".vln-btn", ".vibe-auth-submit", ".vibe-auth-error", "[data-keep-clear]"]) assert.ok(list.includes(kept), kept);
});

test("while it is up it keeps room on <html>, and closing takes it back", () => {
  const code = component.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  // Measured from its own height, so the arrival slide doesn't count.
  assert.match(code, /cookieNoticeRoom\(el\.offsetHeight, bottom\)/);
  assert.match(code, /root\.style\.setProperty\(COOKIE_NOTICE_ROOM_VAR,/);
  assert.match(code, /root\.setAttribute\(COOKIE_NOTICE_ROOM_ATTR, ""\)/);
  assert.match(code, /root\.removeAttribute\(COOKIE_NOTICE_ROOM_ATTR\)/);
  assert.match(code, /root\.style\.removeProperty\(COOKIE_NOTICE_ROOM_VAR\)/);
  // Looks again once the card has moved into the room.
  assert.match(code, /addEventListener\("transitionend", ask,/);
  // The consent part is untouched: one note on Got it, nothing sent.
  assert.match(code, /rememberCookieNoticeClosed\(browserStorage\(\)\)/);
  assert.doesNotMatch(code, /fetch\(|sendBeacon|document\.cookie/);
});

test("the sign-in pages add the room to their foot, by the same names", () => {
  const sheet = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const attr = `html[${rules.COOKIE_NOTICE_ROOM_ATTR}] .vibe-auth-page`;
  const pad = (px: number) => `padding-bottom: calc(${px}px + var(${rules.COOKIE_NOTICE_ROOM_VAR}, 0px));`;
  assert.ok(sheet.includes(`${attr} {\n  ${pad(40)}`), "desktop padding");
  assert.match(sheet, new RegExp(`@media \\(max-width: 540px\\) \\{\\s*${attr.replace(/[[\]().]/g, "\\$&")} \\{\\s*${pad(24).replace(/[().+]/g, "\\$&")}`));
  // The page's own padding, which the room is added to (globals.css).
  const globals = read("../../app/globals.css");
  assert.match(globals, /\.vibe-auth-page \{[^}]*padding: 40px 20px;/);
  assert.match(globals, /@media \(max-width: 540px\) \{[\s\S]{0,200}\.vibe-auth-page \{\s*padding: 24px 14px;/);
});

/**
 * Tests for `account-theme.ts` (Dec 9, B10): when ThemeSync asks the account
 * for its Light / Night / Auto pick, and what it takes from the answer.
 *
 * Run with:
 *   node --test src/lib/theme/account-theme.test.ts
 *
 * Both modules have no runtime imports, so they load through a dynamic import
 * of their ".ts" paths (theme.test.ts's pattern).
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import type * as AccountThemeModule from "./account-theme";
import type * as ThemeModule from "./theme";

const accountSpecifier = "./account-theme.ts";
const themeSpecifier = "./theme.ts";
const { accountThemeFrom, shouldAskAccountTheme, ACCOUNT_THEME_URL } = (await import(
  accountSpecifier
)) as typeof AccountThemeModule;
const { NIGHT_ONLY_PATHS } = (await import(themeSpecifier)) as typeof ThemeModule;

const SIGNED_IN = "foo=1; sb-abcdefgh-auth-token=base64-xyz; bar=2";
const ask = (over: Partial<Parameters<typeof shouldAskAccountTheme>[0]> = {}) =>
  shouldAskAccountTheme({ deviceRaw: null, pathname: "/campus", cookie: SIGNED_IN, asked: false, ...over });

test("a signed-in device with no pick of its own asks, once", () => {
  assert.equal(ask(), true);
  assert.equal(ask({ asked: true }), false, "never twice in a tab session");
});

test("the device's own pick always wins: no ask", () => {
  for (const deviceRaw of ["light", "dark", "system"]) assert.equal(ask({ deviceRaw }), false, deviceRaw);
  // A value that isn't one of the three is no pick (readThemePref ignores it too).
  for (const deviceRaw of ["night", "", "LIGHT"]) assert.equal(ask({ deviceRaw }), true, JSON.stringify(deviceRaw));
});

test("signed out (no sign-in cookie, or an empty one) never asks", () => {
  assert.equal(ask({ cookie: "" }), false);
  assert.equal(ask({ cookie: "vibe_x=1; other=2" }), false);
  assert.equal(ask({ cookie: "sb-abcdefgh-auth-token=" }), false, "a cleared cookie");
  // The chunked cookie the library writes for a long session counts.
  assert.equal(ask({ cookie: "sb-abcdefgh-auth-token.0=base64-a; sb-abcdefgh-auth-token.1=b" }), true);
  // A look-alike name that isn't the sign-in cookie doesn't.
  assert.equal(ask({ cookie: "xsb-abcdefgh-auth-tokens=1" }), false);
});

test("pages that never ask: always-Night pages, sign-in and sign-up, Settings", () => {
  for (const pathname of [...NIGHT_ONLY_PATHS, "/auth", "/auth/login", "/auth/signup", "/auth/callback", "/settings"]) {
    assert.equal(ask({ pathname }), false, pathname);
  }
  for (const pathname of ["/campus", "/messages", "/orgs/chess", "/profile", "/otto"]) {
    assert.equal(ask({ pathname }), true, pathname);
  }
  assert.equal(ask({ pathname: null }), false);
  assert.equal(ask({ pathname: "" }), false);
});

test("the skip list carries every always-Night page in theme.ts (drift)", () => {
  for (const p of NIGHT_ONLY_PATHS) assert.equal(ask({ pathname: p }), false, p);
});

test("accountThemeFrom: the account's pick, or null for anything else", () => {
  assert.equal(accountThemeFrom({ ok: true, theme: "light" }), "light");
  assert.equal(accountThemeFrom({ ok: true, theme: "dark" }), "dark");
  assert.equal(accountThemeFrom({ ok: true, theme: "system" }), "system");
  // The PATCH answer's shape works too.
  assert.equal(accountThemeFrom({ ok: true, settings: { theme: "light", chattiness: "quiet" } }), "light");
  // Never picked, refused, garbage: null, so nothing is written.
  for (const answer of [
    null,
    undefined,
    "light",
    [],
    { ok: true, theme: null },
    { ok: true, theme: "night" },
    { ok: false, theme: "light" },
    { ok: true, settings: null, noop: true },
    { ok: true, settings: ["light"] },
  ]) {
    assert.equal(accountThemeFrom(answer), null, JSON.stringify(answer));
  }
});

test("the read is the settings route, same origin", () => {
  assert.equal(ACCOUNT_THEME_URL, "/api/me/otto/settings");
});

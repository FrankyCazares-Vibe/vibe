/**
 * Instagram's browser and the others like it (in-app-browser.ts): who sees
 * the "open this in Safari or Chrome" line, and that the link to copy never
 * holds anything typed on the page.
 *
 * Run with:
 *   node --test src/lib/auth/in-app-browser.test.ts
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("in-app-browser.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
      throw err;
    }
  },
});

const { IN_APP_COPY, isInAppBrowser, startPageLink } = (await import("./in-app-browser.ts" as string)) as typeof import("./in-app-browser");

const IG_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0.0";
const IG_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 Instagram 350.0.0.0.0 Android";
const SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const CHROME_ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const VIBE_APP = `${IG_IPHONE} VibeApp/1 (ios)`;

test("Instagram's browser, on an iPhone or Android, sees the line; real browsers and Vibe's app don't", () => {
  assert.equal(isInAppBrowser(IG_IPHONE), true);
  assert.equal(isInAppBrowser(IG_ANDROID), true);
  assert.equal(isInAppBrowser("Mozilla/5.0 (iPhone) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]"), true);
  for (const ua of [SAFARI, CHROME_ANDROID, VIBE_APP, "", null, undefined, 42]) assert.equal(isInAppBrowser(ua), false, String(ua));
});

test("Franky's words, first", () => {
  assert.equal(IN_APP_COPY.line, "Open this in Safari or Chrome first. It's easier to get back in there.");
  assert.match(IN_APP_COPY.anyway, /keep going/);
});

test("the link to copy: this site and the page, with a code or club link kept, and nothing typed", () => {
  const origin = "https://www.connectvibe.app";
  assert.equal(startPageLink(origin, { clubCode: null, accessCode: null }), `${origin}/auth/signup`);
  assert.equal(startPageLink(`${origin}/`, { clubCode: null, accessCode: "VIBE-7KQ2-M9XD" }), `${origin}/auth/signup?access_code=VIBE-7KQ2-M9XD`);
  assert.equal(startPageLink(origin, { clubCode: "7KQ2M9XDABCDEFGH", accessCode: "VIBE-7KQ2-M9XD" }), `${origin}/c/7KQ2M9XDABCDEFGH`);
  // Anything that isn't a code or a club link's code is left out, so an email
  // or a username typed into the wrong box can never travel in the link.
  for (const accessCode of ["maya@iu.edu", "maya_rod", "VIBE-7KQ2", "VIBE-7KQ2-M9XD&email=maya@iu.edu"]) {
    const link = startPageLink(origin, { clubCode: null, accessCode });
    assert.equal(link, `${origin}/auth/signup`, accessCode);
  }
  assert.equal(startPageLink(origin, { clubCode: "maya@iu.edu", accessCode: null }), `${origin}/auth/signup`);
});

test("the link to copy keeps the return address (a door or a shared event), and only a safe one", () => {
  const origin = "https://www.connectvibe.app";
  const door = "/campus/checkin/3f6c2a1e-8b4d-4c7a-9e2f-5d1b0a7c9e44";
  const shared = "/orgs/sae?event=3f6c2a1e-8b4d-4c7a-9e2f-5d1b0a7c9e44";
  assert.equal(startPageLink(origin, { clubCode: null, accessCode: null, returnTo: door }), `${origin}/auth/signup?next=${encodeURIComponent(door)}`);
  const both = startPageLink(origin, { clubCode: null, accessCode: "VIBE-7KQ2-M9XD", returnTo: shared });
  assert.equal(both, `${origin}/auth/signup?access_code=VIBE-7KQ2-M9XD&next=${encodeURIComponent(shared)}`);
  const url = new URL(both);
  assert.equal(url.searchParams.get("access_code"), "VIBE-7KQ2-M9XD");
  assert.equal(url.searchParams.get("next"), shared, "round-trips");
  for (const returnTo of ["//evil.com", "https://evil.com", "/auth/login", "/onboarding", "/campus", null, undefined]) {
    assert.equal(startPageLink(origin, { clubCode: null, accessCode: null, returnTo }), `${origin}/auth/signup`, String(returnTo));
  }
  // A club link still wins: its own way back comes from the link it holds.
  assert.equal(startPageLink(origin, { clubCode: "7KQ2M9XDABCDEFGH", accessCode: null, returnTo: door }), `${origin}/c/7KQ2M9XDABCDEFGH`);
});

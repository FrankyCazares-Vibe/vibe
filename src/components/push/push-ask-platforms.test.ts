/**
 * Which real browser gets which ask (Dec 11, 2026; launch checks B4, B5):
 * user agents through detectPlatform, then push-ask-view's rules. The rules
 * themselves are pinned in push-ask-view.test.ts; this file checks the two
 * meet (a computer's Chrome, Edge, Safari and Firefox land on a platform the
 * ask covers; an iPad asking for the desktop site doesn't).
 *
 * Run with:
 *   node --test src/components/push/push-ask-platforms.test.ts
 *
 * display-mode.ts imports "../native/detect" with no extension, so this file
 * registers the resolve hook display-mode.test.ts uses, then loads both
 * subjects through `import()`.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

import type { DevicePushStatus } from "@/lib/pwa/device-push";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: {
    resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown;
  }) => void;
};
if (typeof registerHooks !== "function") {
  throw new Error("push-ask-platforms.test.ts needs Node >= 22.15 (module.registerHooks)");
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const viewSpecifier = "./push-ask-view.ts";
const m = (await import(viewSpecifier)) as typeof import("./push-ask-view");
const { detectPlatform } = await import("../../lib/pwa/display-mode");

const OFF: DevicePushStatus = { kind: "off" };
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";

/** What a browser tab with this user agent shows at `placement`, notifications off, never asked. */
function askFor(ua: string, placement: "join" | "going" | "otto" | "dm", maxTouchPoints = 0) {
  const platform = detectPlatform({ ua, maxTouchPoints });
  const env = { placement, shell: null, standalone: false, platform, storeUrl: null };
  const view = m.pushAskView({ ...env, status: OFF, snoozedAt: null, dmShown: false, coachShown: false, now: 0, permission: "default" });
  // The component skips the device read where askPossible says no: they must agree.
  if (view.kind !== "none") assert.equal(m.askPossible(env), true, ua);
  return { platform, kind: view.kind };
}

test("computers: Chrome, Edge, Safari on a Mac and Firefox get the push ask after a join or Going", () => {
  const computers: [string, string][] = [
    ["Chrome on Windows", `${WIN} Chrome/131.0.0.0 Safari/537.36`],
    ["Edge on Windows", `${WIN} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`],
    ["Chrome on a Mac", `${MAC.replace("605.1.15", "537.36")} Chrome/131.0.0.0 Safari/537.36`],
    ["Safari on a Mac", `${MAC} Version/18.2 Safari/605.1.15`],
    ["Firefox on Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0"],
    ["Firefox on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0"],
  ];
  for (const [name, ua] of computers) {
    assert.equal(askFor(ua, "join").kind, "push", name);
    assert.equal(askFor(ua, "going").kind, "push", name);
    // Otto and the DM line stay quiet on a computer (Settings has the switch).
    assert.equal(askFor(ua, "otto").kind, "none", name);
    assert.equal(askFor(ua, "dm").kind, "none", name);
  }
});

test("an iPad asking for the desktop site is an iPhone-style tab: the coach, never the prompt", () => {
  const ipad = `${MAC} Version/18.2 Safari/605.1.15`;
  assert.deepEqual(askFor(ipad, "join", 5), { platform: "ios-safari", kind: "none" }); // off isn't needs-install
  const platform = detectPlatform({ ua: ipad, maxTouchPoints: 5 });
  const coach = m.pushAskView({
    placement: "join", shell: null, standalone: false, platform, storeUrl: null,
    status: { kind: "needs-install" }, snoozedAt: null, dmShown: false, coachShown: false, now: 0, permission: "default",
  });
  assert.equal(coach.kind, "coach");
});

test("Android: Chrome, Samsung, Edge, Firefox and Opera get the push ask after a join", () => {
  const androids: [string, string, string][] = [
    ["Chrome", `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`, "android-chrome"],
    ["Samsung Internet", `${ANDROID} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`, "android-samsung"],
    ["Edge", `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0`, "android-other"],
    ["Opera", `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36 OPR/86.0.0.0`, "android-other"],
    ["Firefox", "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0", "android-other"],
  ];
  for (const [name, ua, platform] of androids) {
    const got = askFor(ua, "join");
    assert.deepEqual(got, { platform, kind: "push" }, name);
    assert.equal(askFor(ua, "dm").kind, "push", name);
    assert.equal(askFor(ua, "otto").kind, "none", name);
  }
});

test("an iPhone Safari tab never gets the browser prompt (Home Screen only)", () => {
  assert.equal(askFor(`${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`, "join").kind, "none");
});

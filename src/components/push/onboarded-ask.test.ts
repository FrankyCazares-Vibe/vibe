/**
 * The push ask right after onboarding (Franky, Dec 11, 2026: "have push
 * notification request be the next thing they see when finishing
 * onboarding"): pushAskView's "onboarded" row for every device, its copy and
 * snooze, and the pure helpers OnboardedAsk.tsx runs on (the 1.5 s wait,
 * the answer to Turn on, call-once, the computer frame's event).
 *
 * Run with:
 *   node --test src/components/push/onboarded-ask.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { DevicePushStatus } from "@/lib/pwa/device-push";
import type { Platform } from "@/lib/pwa/display-mode";

const specifier = "./push-ask-view.ts";
const m = (await import(specifier)) as typeof import("./push-ask-view");

const NOW = Date.UTC(2026, 11, 11, 12);
const APP_STORE = "https://apps.apple.com/us/app/vibe/id000";
const PLAY = "https://play.google.com/store/apps/details?id=app.example";
const ALL_STATUSES: DevicePushStatus[] = [
  { kind: "hidden" },
  { kind: "unsupported", why: "browser" },
  { kind: "unsupported", why: "app-update" },
  { kind: "unsupported", why: "app-build" },
  { kind: "needs-install" },
  { kind: "denied" },
  { kind: "off" },
  { kind: "on" },
];
const PUSH = {
  kind: "push",
  title: "Turn on notifications",
  body: "Know when your clubs post an event, when plans change, and when someone messages you.",
  cta: "Turn on",
};

type Input = Parameters<typeof m.pushAskView>[0];
const view = (over: Partial<Input>) =>
  m.pushAskView({
    placement: "onboarded",
    shell: null,
    standalone: false,
    platform: "android-chrome",
    status: { kind: "off" },
    snoozedAt: null,
    dmShown: false,
    coachShown: false,
    storeUrl: null,
    now: NOW,
    ...over,
  });
const kindOf = (over: Partial<Input>) => view(over).kind;

test("on, denied, unsupported, hidden, or not known yet: nothing, on every device", () => {
  const platforms: Platform[] = [
    "ios-app", "android-app", "ios-safari", "ios-other-browser", "ios-in-app", "android-chrome",
    "android-samsung", "android-other", "desktop-chromium", "desktop-safari", "firefox", "other",
  ];
  const quiet = ALL_STATUSES.filter((s) => s.kind !== "off" && s.kind !== "needs-install");
  for (const platform of platforms) {
    for (const standalone of [true, false]) {
      const shell = platform === "ios-app" || platform === "android-app" ? platform : null;
      for (const status of quiet) {
        const over = { platform, standalone, shell, status, permission: "default" as const };
        assert.equal(kindOf(over), "none", JSON.stringify(over));
      }
      // Status not known (the read hasn't answered: the 1.5 s wait then goes on).
      assert.equal(kindOf({ platform, standalone, shell, status: null }), "none");
    }
  }
  assert.equal(kindOf({ platform: null }), "none");
});

test("the store app and the installed web app on a phone, when off: the push ask", () => {
  for (const shell of ["ios-app", "android-app"] as const) {
    assert.deepEqual(view({ shell, platform: shell }), PUSH);
    assert.deepEqual(view({ shell, platform: shell, storeUrl: APP_STORE }), PUSH);
  }
  for (const platform of ["ios-safari", "ios-other-browser", "android-chrome", "android-samsung", "android-other"] as const) {
    assert.deepEqual(view({ platform, standalone: true }), PUSH, platform);
    assert.deepEqual(view({ platform, standalone: true, storeUrl: PLAY }), PUSH, platform);
  }
});

test("an Android tab, when off: the push ask directly (web push works in the tab)", () => {
  for (const platform of ["android-chrome", "android-samsung", "android-other"] as const) {
    assert.deepEqual(view({ platform }), PUSH, platform);
  }
  // Once the Play listing exists, Chrome and Samsung get "Get the app" (B4); other browsers keep push.
  assert.equal(kindOf({ platform: "android-chrome", storeUrl: PLAY }), "get-app");
  assert.deepEqual(view({ platform: "android-other", storeUrl: PLAY }), PUSH);
});

test("an iPhone tab that needs the Home Screen: the coach with Settings' steps and Continue", () => {
  for (const platform of ["ios-safari", "ios-other-browser"] as const) {
    assert.deepEqual(view({ platform, status: { kind: "needs-install" } }), {
      kind: "coach",
      title: "Add Vibe to your Home Screen to get notifications",
      body: m.homeScreenSteps(platform),
      cta: "Continue",
    });
    // Shown at a join already, or not: right after onboarding it shows anyway.
    assert.equal(kindOf({ platform, status: { kind: "needs-install" }, coachShown: true }), "coach");
    // Never the web-push prompt in an iPhone tab.
    assert.equal(kindOf({ platform, status: { kind: "off" } }), "none");
  }
  // In-app browsers: nothing (B3).
  assert.equal(kindOf({ platform: "ios-in-app", status: { kind: "needs-install" } }), "none");
  // The moments keep "Got it" and their once-per-device rule.
  const join = { platform: "ios-safari" as const, placement: "join" as const, status: { kind: "needs-install" as const } };
  assert.equal((view({ ...join }) as { cta?: string }).cta, "Got it");
  assert.equal(kindOf({ ...join, coachShown: true }), "none");
});

test("a computer: the push ask only while the browser hasn't asked yet and this device is off", () => {
  for (const platform of ["desktop-chromium", "desktop-safari", "firefox"] as const) {
    for (const standalone of [true, false]) {
      for (const permission of ["default", "granted", "denied", null, undefined] as const) {
        for (const status of ALL_STATUSES) {
          const want = permission === "default" && status.kind === "off" ? "push" : "none";
          assert.equal(kindOf({ platform, standalone, permission, status }), want, `${platform} ${permission} ${status.kind}`);
        }
      }
    }
  }
  assert.equal(kindOf({ platform: "other", permission: "default" }), "none");
});

test("no snooze counts right after onboarding; its Not now writes the shared moment snooze", () => {
  assert.deepEqual(view({ snoozedAt: NOW - 1000 }), PUSH);
  assert.deepEqual(view({ platform: "desktop-chromium", permission: "default", snoozedAt: NOW }), PUSH);
  const raw = m.withSnooze(JSON.stringify({ otto: 5 }), "onboarded", NOW);
  assert.deepEqual(JSON.parse(raw), { otto: 5, moment: NOW });
  // So the next join and Going are quiet for 14 days.
  assert.equal(m.snoozedAtFor(raw, "join"), NOW);
  assert.equal(m.snoozedAtFor(raw, "going"), NOW);
  assert.equal(m.snoozedAtFor(raw, "onboarded"), NOW);
  assert.equal(m.snoozedAtFor(raw, "campus"), null);
});

test("askPossible lets the onboarded ask read the device wherever it could show", () => {
  const yes: [Platform, boolean][] = [
    ["ios-app", false], ["android-app", false], ["ios-safari", true], ["android-chrome", false],
    ["android-samsung", false], ["android-other", false], ["ios-safari", false], ["ios-other-browser", false],
    ["desktop-chromium", false], ["desktop-safari", true], ["firefox", false],
  ];
  for (const [platform, standalone] of yes) {
    const shell = platform === "ios-app" || platform === "android-app" ? platform : null;
    assert.equal(m.askPossible({ placement: "onboarded", shell, standalone, platform, storeUrl: null }), true, platform);
  }
  for (const platform of ["ios-in-app", "other"] as const) {
    assert.equal(m.askPossible({ placement: "onboarded", shell: null, standalone: false, platform, storeUrl: null }), false);
  }
});

test("the copy: plain words, no banned ones", () => {
  assert.deepEqual(m.ASK_COPY.onboarded, { title: PUSH.title, body: PUSH.body });
  assert.equal(m.ASK_COPY.continue, "Continue");
  const words = `${PUSH.title} ${PUSH.body} ${m.ASK_COPY.continue}`;
  assert.doesNotMatch(words, /\b(orgs?|organizations?|create|publish|attendees)\b/i);
});

test("after Turn on: a yes says You're set. for a moment, any other answer goes on at once", () => {
  assert.deepEqual(m.onboardedAfterTurnOn({ ok: true }), { line: "You're set.", waitMs: m.ONBOARDED_THANKS_MS });
  assert.deepEqual(m.onboardedAfterTurnOn({ ok: false, status: { kind: "on" } }), {
    line: "You're set.",
    waitMs: m.ONBOARDED_THANKS_MS,
  });
  for (const status of ALL_STATUSES.filter((s) => s.kind !== "on")) {
    assert.deepEqual(m.onboardedAfterTurnOn({ ok: false, status }), { line: null, waitMs: 0 }, status.kind);
  }
  assert.deepEqual(m.onboardedAfterTurnOn({ ok: false, status: { kind: "off" }, message: "Try again." }), {
    line: null,
    waitMs: 0,
  });
  assert.deepEqual(m.onboardedAfterTurnOn(null), { line: null, waitMs: 0 });
  assert.ok(m.ONBOARDED_THANKS_MS <= 1500 && m.ONBOARDED_WAIT_MS === 1500);
});

test("callOnce: leave runs exactly once after Turn on, Not now and a timer, in any order", () => {
  let leaves = 0;
  const finish = m.callOnce(() => void (leaves += 1));
  finish(); // Turn on's answer
  finish(); // a Not now that raced it
  finish(); // the "You're set." timer
  assert.equal(leaves, 1);
});

test("withDeadline: the status, or nothing after the wait (never rejects)", async () => {
  assert.equal(await m.withDeadline(Promise.resolve("off"), 50, null), "off");
  assert.equal(await m.withDeadline(new Promise(() => {}), 10, null), null);
  assert.equal(await m.withDeadline(Promise.reject(new Error("x")), 50, null), null);
  const late = new Promise((r) => setTimeout(() => r("late"), 40));
  assert.equal(await m.withDeadline(late, 5, null), null);
});

test("the computer's frame event: taken only on /onboarding with a done function", () => {
  let calls = 0;
  const detail = { done: () => void (calls += 1), taken: false };
  const done = m.onboardedRequestFrom(detail, "/onboarding");
  assert.ok(done);
  assert.equal(detail.taken, true);
  done();
  assert.equal(calls, 1);
  for (const path of ["/campus", "/onboarding/classic", null]) {
    const d = { done: () => {}, taken: false };
    assert.equal(m.onboardedRequestFrom(d, path), null);
    assert.equal(d.taken, false, String(path));
  }
  for (const bad of [null, undefined, "x", {}, { done: "no" }]) {
    assert.equal(m.onboardedRequestFrom(bad, "/onboarding"), null);
  }
  // A throwing done never breaks the host.
  const throws = m.onboardedRequestFrom({ done: () => { throw new Error("gone"); } }, "/onboarding");
  assert.doesNotThrow(() => throws?.());
  assert.equal(m.ONBOARDED_PUSH_EVENT, "vibe:push-onboarded");
  // A moment event can't bring it: the moment host reads only join and going.
  assert.equal(m.momentFrom({ placement: "onboarded" }), null);
});

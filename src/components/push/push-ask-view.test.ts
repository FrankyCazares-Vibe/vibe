/**
 * Tests for `push-ask-view.ts`: which ask shows where, the snoozes, and what
 * a tap's answer does (plan §8.7, wave 3′b batch E1; B1–B6, W2, critic-w3.md
 * item 26).
 *
 * Run with:
 *   node --test --experimental-strip-types src/components/push/push-ask-view.test.ts
 *
 * The subject has only `import type`, so it loads with no resolve hook; the
 * variable specifier keeps tsc from seeing a literal ".ts" import (TS5097).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { DevicePushStatus } from "@/lib/pwa/device-push";
import type { Platform } from "@/lib/pwa/display-mode";

const specifier = "./push-ask-view.ts";
const m = (await import(specifier)) as typeof import("./push-ask-view");
// The Settings card's rules: type-only imports too, so no resolve hook.
const cardSpecifier = "../settings/notifications-card-view.ts";
const cardView = (await import(cardSpecifier)) as typeof import("../settings/notifications-card-view");

const NOW = Date.UTC(2026, 8, 25, 12);
const DAY = 24 * 60 * 60 * 1000;
const APP_STORE = "https://apps.apple.com/us/app/vibe/id000";
const PLAY = "https://play.google.com/store/apps/details?id=app.example";

const OFF: DevicePushStatus = { kind: "off" };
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
const PLACEMENTS = ["otto", "campus", "dm", "join", "going"] as const;
const MOMENTS = ["join", "going"] as const;
const NEEDS_INSTALL: DevicePushStatus = { kind: "needs-install" };

type Input = Parameters<typeof m.pushAskView>[0];

function input(over: Partial<Input>): Input {
  return {
    placement: "otto",
    shell: null,
    standalone: false,
    platform: "ios-safari",
    status: OFF,
    snoozedAt: null,
    dmShown: false,
    coachShown: false,
    storeUrl: null,
    now: NOW,
    ...over,
  };
}

const kindOf = (over: Partial<Input>) => m.pushAskView(input(over)).kind;

test("the store apps: the push ask only when this device is off (B2)", () => {
  for (const shell of ["ios-app", "android-app"] as const) {
    const platform: Platform = shell;
    for (const placement of PLACEMENTS) {
      for (const status of ALL_STATUSES) {
        const want = status.kind === "off" ? "push" : "none";
        assert.equal(kindOf({ shell, platform, placement, status }), want, `${shell} ${placement} ${status.kind}`);
      }
      // Never "Get the app" inside the app, even with a store URL.
      assert.equal(kindOf({ shell, platform, placement, storeUrl: APP_STORE }), "push");
    }
  }
});

test("the installed web app on a phone: the push ask only when off", () => {
  const phones: Platform[] = ["ios-safari", "ios-other-browser", "android-chrome", "android-samsung", "android-other"];
  for (const platform of phones) {
    for (const status of ALL_STATUSES) {
      const want = status.kind === "off" ? "push" : "none";
      assert.equal(kindOf({ standalone: true, platform, status, storeUrl: PLAY }), want, `${platform} ${status.kind}`);
    }
  }
});

test("computers: the push ask at a moment only, while the browser hasn't asked yet (Dec 11, B5)", () => {
  const computers = ["desktop-chromium", "desktop-safari", "firefox"] as const;
  const permissions = ["default", "granted", "denied", null, undefined] as const;
  for (const platform of computers) {
    for (const standalone of [true, false]) {
      for (const storeUrl of [null, APP_STORE]) {
        for (const status of ALL_STATUSES) {
          for (const permission of permissions) {
            for (const placement of PLACEMENTS) {
              const moment = placement === "join" || placement === "going";
              const want = moment && status.kind === "off" && permission === "default" ? "push" : "none";
              const over = { platform, standalone, storeUrl, status, permission, placement };
              assert.equal(kindOf(over), want, JSON.stringify(over));
            }
          }
        }
      }
    }
    // The same words as a phone's moment ask.
    assert.deepEqual(m.pushAskView(input({ platform, placement: "going", permission: "default" })), {
      kind: "push",
      title: "Know if plans change",
      body: "Turn on notifications and we'll tell you if the event moves or is cancelled.",
      cta: "Turn on",
    });
    // The moment snooze holds on a computer too.
    assert.equal(kindOf({ platform, placement: "join", permission: "default", snoozedAt: NOW - DAY }), "none");
  }
  // "other" (Opera, browsers we can't name) never gets an ask.
  for (const status of ALL_STATUSES) {
    for (const placement of PLACEMENTS) {
      for (const standalone of [true, false]) {
        assert.equal(kindOf({ platform: "other", standalone, status, placement, permission: "default" }), "none");
      }
    }
  }
});

test("nothing before the platform or the status is known", () => {
  assert.equal(kindOf({ platform: null, shell: "ios-app" }), "none");
  assert.equal(kindOf({ status: null, shell: "ios-app", platform: "ios-app" }), "none");
  assert.equal(kindOf({ status: null, storeUrl: APP_STORE }), "none");
});

test("an iPhone tab: Get the app only with the App Store URL, never the prompt (B3, W13)", () => {
  for (const platform of ["ios-safari", "ios-other-browser"] as const) {
    for (const placement of PLACEMENTS) {
      const view = m.pushAskView(input({ platform, placement, status: { kind: "needs-install" }, storeUrl: APP_STORE }));
      assert.deepEqual(view, {
        kind: "get-app",
        title: "Vibe is better in the app",
        body: "Messages and club news on your lock screen.",
        href: APP_STORE,
      });
      // No listing yet: nothing on Otto, Campus or the DM line; the Home
      // Screen coach only at a moment (Dec 9, the next test).
      const want = placement === "join" || placement === "going" ? "coach" : "none";
      assert.equal(kindOf({ platform, placement, status: NEEDS_INSTALL, storeUrl: null }), want, placement);
    }
  }
});

test("an iPhone tab at a moment: the Home Screen coach, once, with Settings' steps (Dec 9)", () => {
  for (const platform of ["ios-safari", "ios-other-browser"] as const) {
    for (const placement of MOMENTS) {
      const view = m.pushAskView(input({ platform, placement, status: NEEDS_INSTALL }));
      assert.deepEqual(view, {
        kind: "coach",
        title: "Add Vibe to your Home Screen to get notifications",
        body: m.homeScreenSteps(platform),
        cta: "Got it",
      });
      // The same steps as the Settings card, word for word.
      const settings = cardView.needsInstallView({ platform, storeUrl: null }).text;
      assert.ok(settings.endsWith(` ${m.homeScreenSteps(platform)}`), `${platform}: ${settings}`);
      // Once per device.
      assert.equal(kindOf({ platform, placement, status: NEEDS_INSTALL, coachShown: true }), "none");
      // Only for needs-install (hidden = the dark launch, W2).
      for (const status of ALL_STATUSES) {
        if (status.kind === "needs-install") continue;
        assert.equal(kindOf({ platform, placement, status }), "none", `${platform} ${status.kind}`);
      }
      // A moment snooze holds it too.
      assert.equal(kindOf({ platform, placement, status: NEEDS_INSTALL, snoozedAt: NOW - DAY }), "none");
    }
  }
  assert.match(m.homeScreenSteps("ios-safari"), /^Tap Share, then Add to Home Screen/);
  assert.match(m.homeScreenSteps("ios-other-browser"), /^Open this page in Safari/);
  // coachShown means nothing to the push ask.
  assert.equal(kindOf({ shell: "ios-app", platform: "ios-app", placement: "join", coachShown: true }), "push");
});

test("an Android tab: push directly at the moments and the DM line until the Play URL is set (Dec 9)", () => {
  for (const platform of ["android-chrome", "android-samsung"] as const) {
    for (const status of ALL_STATUSES) {
      // Once the listing exists: Get the app, never the web-push ask (B4).
      const getApp = status.kind === "off" || status.kind === "needs-install" ? "get-app" : "none";
      assert.equal(kindOf({ platform, status, storeUrl: PLAY }), getApp, `${platform} ${status.kind}`);
      for (const placement of PLACEMENTS) {
        const at = placement === "otto" || placement === "campus" ? "none" : status.kind === "off" ? "push" : "none";
        assert.equal(kindOf({ platform, placement, status, storeUrl: null }), at, `${platform} ${placement} ${status.kind}`);
      }
    }
    assert.deepEqual(m.pushAskView(input({ platform, placement: "join" })), {
      kind: "push",
      title: "Know when your club posts",
      body: "Turn on notifications for new events, Board posts and messages.",
      cta: "Turn on",
    });
    // The DM line still shows once.
    assert.equal(kindOf({ platform, placement: "dm", dmShown: true }), "none");
  }
});

test("hidden (the dark launch) hides every ask everywhere (W2)", () => {
  const platforms: Platform[] = ["ios-app", "android-app", "ios-safari", "android-chrome", "desktop-chromium"];
  for (const platform of platforms) {
    const shell = platform === "ios-app" || platform === "android-app" ? platform : null;
    for (const standalone of [true, false]) {
      for (const placement of PLACEMENTS) {
        const over = { platform, shell, standalone, placement, status: { kind: "hidden" } as const };
        assert.equal(kindOf({ ...over, storeUrl: APP_STORE }), "none");
      }
    }
  }
});

test("in-app browsers on an iPhone show nothing yet (B3), not even at a moment", () => {
  for (const status of ALL_STATUSES) {
    for (const placement of PLACEMENTS) {
      for (const storeUrl of [null, APP_STORE, PLAY]) {
        assert.equal(kindOf({ platform: "ios-in-app", placement, status, storeUrl }), "none");
      }
    }
  }
});

test("other Android browsers: push at the moments and the DM line when off, listing or not (Dec 11)", () => {
  for (const status of ALL_STATUSES) {
    for (const placement of PLACEMENTS) {
      for (const storeUrl of [null, PLAY]) {
        // A web view (Instagram, TikTok) has no Push API: it reads unsupported, so nothing.
        const at = placement === "otto" || placement === "campus" ? "none" : status.kind === "off" ? "push" : "none";
        assert.equal(kindOf({ platform: "android-other", placement, status, storeUrl }), at, `${placement} ${status.kind}`);
      }
    }
  }
  // Never "Get the app" (it may be an in-app browser).
  assert.equal(kindOf({ platform: "android-other", placement: "otto", storeUrl: PLAY }), "none");
  // The DM line still shows once; the moment snooze holds.
  assert.equal(kindOf({ platform: "android-other", placement: "dm", dmShown: true }), "none");
  assert.equal(kindOf({ platform: "android-other", placement: "join", snoozedAt: NOW - DAY }), "none");
});

test("Otto and Campus snooze for 14 days each (B5)", () => {
  const app = { shell: "ios-app" as const, platform: "ios-app" as const };
  for (const placement of ["otto", "campus"] as const) {
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - 1000 }), "none");
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - 14 * DAY + 1000 }), "none");
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - 14 * DAY }), "push");
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - 30 * DAY }), "push");
    // Same for Get the app.
    const tab = { platform: "android-chrome" as const, storeUrl: PLAY, placement };
    assert.equal(kindOf({ ...tab, snoozedAt: NOW - DAY }), "none");
    assert.equal(kindOf({ ...tab, snoozedAt: NOW - 15 * DAY }), "get-app");
    // dmShown means nothing here.
    assert.equal(kindOf({ ...app, placement, dmShown: true }), "push");
  }
});

test("join and going share one 14-day snooze (Dec 9)", () => {
  const app = { shell: "android-app" as const, platform: "android-app" as const };
  for (const placement of MOMENTS) {
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - DAY }), "none");
    assert.equal(kindOf({ ...app, placement, snoozedAt: NOW - 15 * DAY }), "push");
  }
  // "Not now" at join is read back at going, and leaves Otto and Campus alone.
  const raw = m.withSnooze(null, "join", NOW);
  assert.deepEqual(JSON.parse(raw), { moment: NOW });
  assert.equal(m.snoozedAtFor(raw, "going"), NOW);
  assert.equal(m.snoozedAtFor(raw, "join"), NOW);
  assert.equal(m.snoozedAtFor(raw, "otto"), null);
  assert.equal(m.snoozedAtFor(raw, "campus"), null);
  assert.deepEqual(JSON.parse(m.withSnooze(raw, "otto", NOW + 1)), { moment: NOW, otto: NOW + 1 });
});

test("a snooze stamped far off in either direction (a clock change) doesn't stick", () => {
  assert.equal(m.isSnoozed(NOW + DAY, NOW), true);
  assert.equal(m.isSnoozed(NOW + 20 * DAY, NOW), false);
  assert.equal(m.isSnoozed(Number.NaN, NOW), false);
  assert.equal(m.isSnoozed(null, NOW), false);
});

test("the DM ask shows once per device and ignores the snooze (B5)", () => {
  const app = { shell: "android-app" as const, platform: "android-app" as const, placement: "dm" as const };
  assert.deepEqual(m.pushAskView(input(app)), {
    kind: "push",
    title: "Know when they reply",
    body: "",
    cta: "Turn on",
  });
  assert.equal(kindOf({ ...app, dmShown: true }), "none");
  assert.equal(kindOf({ ...app, snoozedAt: NOW - 1000 }), "push");
  assert.equal(kindOf({ platform: "ios-safari", placement: "dm", status: { kind: "needs-install" }, storeUrl: APP_STORE, dmShown: true }), "none");
});

test("the copy for each placement (plan §8.7 E1)", () => {
  const app = { shell: "ios-app" as const, platform: "ios-app" as const };
  assert.deepEqual(m.pushAskView(input({ ...app, placement: "otto" })), {
    kind: "push",
    title: "Get these on your lock screen",
    body: "Otto can tell you about messages, follows and your clubs, even when Vibe is closed.",
    cta: "Turn on",
  });
  assert.deepEqual(m.pushAskView(input({ ...app, placement: "campus" })), {
    kind: "push",
    title: "Turn on notifications",
    body: "Know when someone messages you or your clubs post.",
    cta: "Turn on",
  });
  assert.deepEqual(m.pushAskView(input({ ...app, placement: "going" })), {
    kind: "push",
    title: "Know if plans change",
    body: "Turn on notifications and we'll tell you if the event moves or is cancelled.",
    cta: "Turn on",
  });
  // No reminders promised: their scheduler isn't built yet.
  for (const placement of PLACEMENTS) {
    const v = m.pushAskView(input({ ...app, placement }));
    assert.ok(v.kind === "push" && !/remind/i.test(`${v.title} ${v.body}`), placement);
  }
});

test("after the tap: thanks, blocked and can't all show a line, then go (B6)", () => {
  assert.deepEqual(m.afterTurnOn({ ok: true }, "ios-app"), { kind: "done", line: "You're set." });
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "on" } }, "ios-app"), {
    kind: "done",
    line: "You're set.",
  });
  const denied = m.afterTurnOn({ ok: false, status: { kind: "denied" } }, "ios-safari");
  assert.equal(denied.kind, "done");
  assert.match(denied.kind === "done" ? denied.line : "", /Settings has the steps/);
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "unsupported", why: "app-build" } }, "ios-app"), {
    kind: "done",
    line: "Notifications aren't set up in this version of the app yet.",
  });
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "unsupported", why: "app-update" } }, "ios-app"), {
    kind: "done",
    line: "Update Vibe from the App Store to turn on notifications.",
  });
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "unsupported", why: "app-update" } }, "android-app"), {
    kind: "done",
    line: "Update Vibe from Google Play to turn on notifications.",
  });
});

test("after the tap: other failures keep the buttons and say why; hidden goes at once", () => {
  // The prompt dismissed: nothing to say.
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "off" } }, "android-chrome"), {
    kind: "stay",
    line: null,
  });
  assert.deepEqual(
    m.afterTurnOn({ ok: false, status: { kind: "off" }, message: "Try again in a moment." }, "ios-app"),
    { kind: "stay", line: "Try again in a moment." },
  );
  assert.deepEqual(m.afterTurnOn(null, "ios-app"), {
    kind: "stay",
    line: "Couldn't turn on notifications. Try again.",
  });
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "hidden" } }, "ios-app"), { kind: "hide" });
  assert.deepEqual(m.afterTurnOn({ ok: false, status: { kind: "needs-install" } }, "ios-safari"), {
    kind: "hide",
  });
});

test("storage: the snooze record reads leniently and keeps the other placement", () => {
  assert.deepEqual(m.parseSnoozes(null), {});
  assert.deepEqual(m.parseSnoozes("not json"), {});
  assert.deepEqual(m.parseSnoozes("[1,2]"), {});
  assert.deepEqual(m.parseSnoozes("null"), {});
  assert.deepEqual(m.parseSnoozes(JSON.stringify({ otto: "1", campus: -5, dm: NOW })), {});
  assert.deepEqual(m.parseSnoozes(JSON.stringify({ otto: NOW, campus: NOW - DAY, moment: NOW - 2 })), {
    otto: NOW,
    campus: NOW - DAY,
    moment: NOW - 2,
  });

  const one = m.withSnooze(null, "otto", NOW);
  assert.deepEqual(JSON.parse(one), { otto: NOW });
  const both = m.withSnooze(one, "campus", NOW + 5);
  assert.deepEqual(JSON.parse(both), { otto: NOW, campus: NOW + 5 });
  assert.deepEqual(JSON.parse(m.withSnooze("garbage", "campus", NOW)), { campus: NOW });

  assert.equal(m.snoozedAtFor(both, "otto"), NOW);
  assert.equal(m.snoozedAtFor(both, "campus"), NOW + 5);
  assert.equal(m.snoozedAtFor(both, "dm"), null);
  assert.equal(m.snoozedAtFor(null, "otto"), null);
});

test("storage: the DM key is shown only on exactly \"1\"; key names are fixed", () => {
  assert.equal(m.dmShownFrom("1"), true);
  assert.equal(m.dmShownFrom(null), false);
  assert.equal(m.dmShownFrom("0"), false);
  assert.equal(m.dmShownFrom("true"), false);
  // leave-device-clean.ts removes these two at sign-out (plan §8.2): same names.
  assert.equal(m.PUSH_ASK_KEY, "vibe_push_ask_v1");
  assert.equal(m.FIRST_DM_ASK_KEY, "vibe_first_dm_ask_v1");
  // A device fact (it's on this phone's Home Screen or not): kept at sign-out.
  assert.equal(m.HOME_SCREEN_COACH_KEY, "vibe_home_screen_coach_v1");
  assert.equal(m.coachShownFrom("1"), true);
  assert.equal(m.coachShownFrom(null), false);
  assert.equal(m.coachShownFrom("yes"), false);
  assert.equal(m.SNOOZE_MS, 14 * DAY);
});

test("askPossible: no device read where no ask can ever show", () => {
  const base = { placement: "otto" as const, shell: null, standalone: false, storeUrl: null };
  // Computers away from a moment, installed or not, store URL or not; "other" never.
  for (const platform of ["desktop-chromium", "desktop-safari", "firefox", "other"] as const) {
    for (const standalone of [true, false]) {
      for (const placement of ["otto", "campus", "dm"] as const) {
        assert.equal(m.askPossible({ ...base, placement, platform, standalone, storeUrl: APP_STORE }), false, platform);
      }
      for (const placement of MOMENTS) {
        assert.equal(m.askPossible({ ...base, placement, platform, standalone }), platform !== "other", platform);
      }
    }
  }
  // In-app browsers.
  assert.equal(m.askPossible({ ...base, platform: "ios-in-app", storeUrl: APP_STORE }), false);
  assert.equal(m.askPossible({ ...base, platform: "android-other", storeUrl: PLAY }), false);
  // A phone tab before its listing exists.
  assert.equal(m.askPossible({ ...base, platform: "ios-safari" }), false);
  assert.equal(m.askPossible({ ...base, platform: "android-chrome" }), false);
  // Hydrating.
  assert.equal(m.askPossible({ ...base, platform: null, shell: "ios-app" }), false);
  // Where an ask can show.
  assert.equal(m.askPossible({ ...base, platform: "ios-app", shell: "ios-app" }), true);
  assert.equal(m.askPossible({ ...base, platform: "android-app", shell: "android-app", placement: "dm" }), true);
  assert.equal(m.askPossible({ ...base, platform: "ios-safari", standalone: true }), true);
  assert.equal(m.askPossible({ ...base, platform: "android-chrome", storeUrl: PLAY }), true);
  assert.equal(m.askPossible({ ...base, platform: "ios-other-browser", storeUrl: APP_STORE }), true);
  // Dec 9: a phone tab with no listing, at a moment (and the DM line on Android).
  for (const placement of MOMENTS) {
    for (const platform of ["android-chrome", "android-samsung", "ios-safari", "ios-other-browser"] as const) {
      assert.equal(m.askPossible({ ...base, placement, platform }), true, `${platform} ${placement}`);
    }
    assert.equal(m.askPossible({ ...base, placement, platform: "ios-in-app" }), false);
    // Dec 11: other Android browsers and computers too.
    assert.equal(m.askPossible({ ...base, placement, platform: "android-other" }), true);
    assert.equal(m.askPossible({ ...base, placement, platform: "android-other", storeUrl: PLAY }), true);
    assert.equal(m.askPossible({ ...base, placement, platform: "desktop-chromium" }), true);
  }
  assert.equal(m.askPossible({ ...base, placement: "dm", platform: "android-chrome" }), true);
  assert.equal(m.askPossible({ ...base, placement: "dm", platform: "android-other" }), true);
  assert.equal(m.askPossible({ ...base, placement: "campus", platform: "android-other" }), false);
  assert.equal(m.askPossible({ ...base, placement: "dm", platform: "ios-safari" }), false);
  assert.equal(m.askPossible({ ...base, placement: "campus", platform: "android-samsung" }), false);
});

test("moments: only a tap sends one, and the host reads only join and going", () => {
  assert.equal(m.PUSH_MOMENT_EVENT, "vibe:push-moment");
  assert.equal(m.momentFrom({ placement: "join" }), "join");
  assert.equal(m.momentFrom({ placement: "going" }), "going");
  for (const bad of [null, undefined, "join", {}, { placement: "otto" }, { placement: "dm" }, [{ placement: "join" }]]) {
    assert.equal(m.momentFrom(bad), null, JSON.stringify(bad));
  }
  assert.equal(m.isMoment("join"), true);
  assert.equal(m.isMoment("campus"), false);
  // No window under node: a no-op, never a throw.
  assert.doesNotThrow(() => m.requestPushMoment("join"));
});

test("requestPushMoment sends the event the host listens for", () => {
  const sent: Event[] = [];
  const g = globalThis as unknown as { window?: unknown };
  const before = g.window;
  g.window = { dispatchEvent: (e: Event) => (sent.push(e), true) };
  try {
    m.requestPushMoment("going");
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "vibe:push-moment");
  assert.equal(m.momentFrom((sent[0] as CustomEvent).detail), "going");
});

test("pushAskView never shows an ask askPossible rules out", () => {
  const platforms: (Platform | null)[] = [
    null, "ios-app", "android-app", "ios-safari", "ios-other-browser", "ios-in-app", "android-chrome",
    "android-samsung", "android-other", "desktop-chromium", "desktop-safari", "firefox", "other",
  ];
  for (const platform of platforms) {
    for (const shell of [null, "ios-app", "android-app"] as const) {
      for (const standalone of [true, false]) {
        for (const storeUrl of [null, APP_STORE]) {
          for (const placement of PLACEMENTS) {
            const env = { placement, shell, standalone, platform, storeUrl };
            if (m.askPossible(env)) continue;
            for (const status of ALL_STATUSES) {
              for (const permission of ["default", "granted", null] as const) {
                const over = { ...env, status, permission };
                assert.equal(kindOf(over), "none", JSON.stringify(over));
              }
            }
          }
        }
      }
    }
  }
});

test("a pending moment: shown on the first other page within 20 seconds, then gone (Dec 11)", () => {
  assert.equal(m.PENDING_MOMENT_KEY, "vibe_push_moment_pending_v1");
  assert.equal(m.PENDING_MOMENT_MS, 20_000);
  const raw = m.pendingMomentValue("join", "/c/welcome", NOW);
  assert.deepEqual(m.parsePendingMoment(raw), { placement: "join", from: "/c/welcome", at: NOW });
  // Still on the page that was tapped: wait; any other page: show.
  assert.equal(m.pendingMomentAction(raw, "/c/welcome", NOW + 500), "wait");
  assert.equal(m.pendingMomentAction(raw, "/orgs/chess-club", NOW + 1500), "show");
  assert.equal(m.pendingMomentAction(raw, "/orgs/chess-club", NOW + 20_000), "show");
  // Too old (a later page load never asks), or from the future (a clock change).
  assert.equal(m.pendingMomentAction(raw, "/orgs/chess-club", NOW + 20_001), "drop");
  assert.equal(m.pendingMomentAction(raw, "/c/welcome", NOW + 60_000), "drop");
  assert.equal(m.pendingMomentAction(raw, "/orgs/chess-club", NOW - 1), "drop");
  // Unreadable values are dropped, never shown.
  for (const bad of [
    null,
    "",
    "{",
    "[]",
    "null",
    JSON.stringify({ placement: "otto", from: "/c/x", at: NOW }),
    JSON.stringify({ placement: "join", from: 3, at: NOW }),
    JSON.stringify({ placement: "join", from: "/c/x", at: "soon" }),
    JSON.stringify({ placement: "join", from: "/c/x" }),
  ]) {
    assert.equal(m.parsePendingMoment(bad), null, String(bad));
    assert.equal(m.pendingMomentAction(bad, "/orgs/chess-club", NOW), "drop", String(bad));
  }
  assert.equal(m.pendingMomentAction(raw, "/orgs/x", Number.NaN), "drop");
  // Going can wait for a page too.
  assert.equal(m.parsePendingMoment(m.pendingMomentValue("going", "/e/1", NOW))?.placement, "going");
});

test("requestPushMomentAfterNavigation stores this page's path; a no-op without a window", () => {
  assert.doesNotThrow(() => m.requestPushMomentAfterNavigation("join"));
  const stored = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  const before = g.window;
  g.window = {
    location: { pathname: "/c/abc123" },
    sessionStorage: { setItem: (k: string, v: string) => void stored.set(k, v) },
  };
  try {
    m.requestPushMomentAfterNavigation("join");
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
  const p = m.parsePendingMoment(stored.get(m.PENDING_MOMENT_KEY) ?? null);
  assert.equal(p?.placement, "join");
  assert.equal(p?.from, "/c/abc123");
  // Storage that throws (private mode) never breaks the tap.
  g.window = { location: { pathname: "/c/x" }, sessionStorage: { setItem: () => { throw new Error("quota"); } } };
  try {
    assert.doesNotThrow(() => m.requestPushMomentAfterNavigation("join"));
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
});

test("clubLinkJoined: only a new member through a members' link counts as a join", () => {
  assert.equal(m.clubLinkJoined({ ok: true, kind: "members", handle: "x", already: false, next: "/orgs/x" }), true);
  // Already a member, a setup link (Make me the owner), a no, or anything unclear: no ask.
  assert.equal(m.clubLinkJoined({ ok: true, kind: "members", handle: "x", already: true }), false);
  assert.equal(m.clubLinkJoined({ ok: true, kind: "setup", handle: "x", already: false }), false);
  assert.equal(m.clubLinkJoined({ ok: true, declined: true }), false);
  assert.equal(m.clubLinkJoined({ ok: true, kind: "members" }), false);
  for (const bad of [null, undefined, "members", 1, []]) assert.equal(m.clubLinkJoined(bad), false);
});

test("momentLayer: the topmost open drawer, or null", () => {
  const { momentLayer, OPEN_DRAWER_SELECTOR } = m;
  const fake = (found: string[]) => ({
    querySelectorAll(selector: string) {
      assert.equal(selector, OPEN_DRAWER_SELECTOR);
      return found;
    },
  });
  assert.equal(momentLayer(fake(["club space", "sheet"])), "sheet");
  assert.equal(momentLayer(fake([])), null);
  assert.equal(momentLayer(null), null);
  assert.equal(momentLayer({ querySelectorAll: () => { throw new Error("no"); } }), null);
  assert.match(OPEN_DRAWER_SELECTOR, /data-state="open"/);
});

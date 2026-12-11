/**
 * The push ask is the next thing after onboarding, on the phone and the
 * computer (Dec 11, 2026), read as text in the push-moment-callers style:
 * shown only after Finish or Skip has saved, never in Replay, before the app
 * opens, with Turn on's prompt started first thing in the tap. The two
 * onboardings (OnboardingMobile.tsx and the static public/html/onboarding
 * .html in a frame) are pinned to each other through the event name.
 *
 * Run with:
 *   node --test src/components/push/onboarded-wiring.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const specifier = "./push-ask-view.ts";
const m = (await import(specifier)) as typeof import("./push-ask-view");

/** The text of a function or arrow from `start` up to the next top-level line starting with `end`. */
function body(src: string, start: string, end: string): string {
  const at = src.indexOf(start);
  assert.ok(at >= 0, `found ${start}`);
  const stop = src.indexOf(end, at + start.length);
  return src.slice(at, stop > at ? stop : undefined);
}

test("phone: succeed (only after the save) hands to the ask, and only the ask's end leaves", () => {
  const src = read("../mobile/OnboardingMobile.tsx");
  const succeed = body(src, "const succeed = (next: unknown) => {", "\n  };");
  assert.match(succeed, /dispatchExit\(\{ type: "saved", dest \}\)/);
  assert.doesNotMatch(succeed, /leaveThroughOtto\(/, "no leave straight from the save");
  // The tour is still queued before the ask (it runs on the next page).
  assert.ok(succeed.indexOf('"vibe_tour_pending", "campus"') < succeed.indexOf("dispatchExit("));
  // succeed only ever runs on a successful complete (Finish and Skip).
  const calls = src.match(/succeed\(r\.data\.next\)/g) ?? [];
  assert.equal(calls.length, 2);
  for (const at of [...src.matchAll(/succeed\(r\.data\.next\)/g)].map((x) => x.index ?? 0)) {
    assert.match(src.slice(at - 40, at), /if \(r\.ok\) \{\s*$/);
  }
  // The hook runs once the exit has left "steps"; its end is the only askDone.
  assert.match(src, /useOnboardedAsk\(exitPhase !== "steps", \(\) => dispatchExit\(\{ type: "askDone" \}\)\)/);
  const dispatch = body(src, "const dispatchExit = (event: OnbExitEvent) => {", "\n  };");
  assert.match(dispatch, /const dest = leaveTo\(prev, next\);\s*if \(dest !== null\) leaveThroughOtto\(dest\);/);
  // Every leaveThroughOtto: the exit's, and Replay's Finish.
  assert.equal((src.match(/leaveThroughOtto\(/g) ?? []).length, 2, "the exit's and Replay's");
});

test("phone: Replay's Finish and Skip leave at once, never through the ask", () => {
  const src = read("../mobile/OnboardingMobile.tsx");
  const finish = body(src, "const finish = async () => {", "\n  };");
  const replay = finish.slice(finish.indexOf("if (replay) {"), finish.indexOf("busyRef.current = true;"));
  assert.match(replay, /leaveThroughOtto\("\/campus"\);\s*return;/);
  assert.doesNotMatch(replay, /succeed|dispatchExit/);
  const skip = body(src, "const runSkip = async () => {", "\n  };");
  const skipReplay = skip.slice(skip.indexOf("if (replay) {"), skip.indexOf("busyRef.current = true;"));
  assert.match(skipReplay, /leave\("\/campus"\);\s*return;/);
  assert.doesNotMatch(skipReplay, /succeed|dispatchExit/);
});

test("phone: the ask is its own screen, no header, its buttons in the footer", () => {
  const src = read("../mobile/OnboardingMobile.tsx");
  assert.match(src, /\{asking \? null : \(\s*<OnbHeader/);
  assert.match(src, /if \(asking\) footer = ask\.line === null \? <OnboardedAskButtons ask=\{ask\} \/> : null;/);
  assert.match(src, /<OnboardedAskWords ask=\{ask\} titleRef=\{askTitleRef\} \/>/);
});

test("Turn on starts the prompt first thing in the tap, as PushAsk does", () => {
  const src = read("./OnboardedAsk.tsx");
  // The code only (comments may name what comes later).
  const turnOn = body(src, "const turnOn = () => {", "\n  };").replace(/\/\/.*$/gm, "");
  const first = turnOn.indexOf("turnOnDevicePush()");
  assert.ok(first > 0);
  for (const later of ["setBusy(", "await", ".then("]) {
    const at = turnOn.indexOf(later);
    assert.ok(at === -1 || at > first, `${later} comes after the prompt starts`);
  }
  // The status waits at most ONBOARDED_WAIT_MS; nothing to show goes on at once.
  assert.match(src, /withDeadline\(readDevicePush\(\), ONBOARDED_WAIT_MS, null\)/);
  assert.match(src, /if \(next\.kind === "none"\) \{\s*finish\(\);/);
  // Not now writes the shared moment snooze.
  assert.match(src, /withSnooze\(raw, "onboarded", Date\.now\(\)\)/);
});

test("computer: the frame waits for the app page's ask, then leaves; Replay doesn't ask", () => {
  const html = read("../../../public/html/onboarding.html");
  assert.match(html, new RegExp(`const ONBOARDED_PUSH_EVENT = '${m.ONBOARDED_PUSH_EVENT}';`));
  const succeed = body(html, "function succeed(next, ottoConfig) {", "\n}\n");
  assert.match(succeed, /askPushThen\(function \(\) \{ leaveForApp\(function \(\) \{ window\.__vibeTopNav\(dest\); \}\); \}\);/);
  assert.ok(succeed.indexOf("vibe_tour_pending") < succeed.indexOf("askPushThen("));
  const replay = body(html, "function replayLeave() {", "\n}\n");
  assert.doesNotMatch(replay, /askPushThen/);
  // Nobody took it (no frame, an old page): go on at once.
  const ask = body(html, "function askPushThen(go) {", "\n}\n");
  assert.match(ask, /if \(detail\.taken !== true\) once\(\);/);
  assert.match(ask, /catch \(e\) \{\s*once\(\);/);
});

test("computer: the app page's host takes the event and draws the ask over the frame", () => {
  const src = read("./PushAsk.tsx");
  const host = src.slice(src.indexOf("export function PushMomentHost("));
  assert.match(host, /addEventListener\(ONBOARDED_PUSH_EVENT, onOnboarded\)/);
  assert.match(host, /onboardedRequestFrom\(\(e as CustomEvent<unknown>\)\.detail, pathRef\.current\)/);
  assert.match(host, /<OnboardedAskScreen key=\{onboarded\.n\} onDone=\{onboarded\.done\} \/>/);
});

/**
 * How the phone onboarding ends (Dec 11, 2026): save, then the push ask,
 * then the app, with leave running exactly once (onb-exit.ts). The wiring
 * in OnboardingMobile.tsx and public/html/onboarding.html is pinned in
 * src/components/push/onboarded-wiring.test.ts.
 *
 * Run with:
 *   node --test src/components/mobile/onboarding/onb-exit.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

const specifier = "./onb-exit.ts";
const m = (await import(specifier)) as typeof import("./onb-exit");
type Ev = Parameters<typeof m.onbExit>[1];

/** Runs events from the start; returns the last state and every leave. */
function run(events: Ev[]) {
  let state = m.ONB_EXIT_START;
  const leaves: string[] = [];
  const phases: string[] = [state.phase];
  for (const e of events) {
    const next = m.onbExit(state, e);
    const dest = m.leaveTo(state, next);
    if (dest !== null) leaves.push(dest);
    state = next;
    phases.push(state.phase);
  }
  return { state, leaves, phases };
}

test("the ask comes only after a successful save, and before the app", () => {
  const r = run([{ type: "saved", dest: "/campus?welcome=1" }]);
  assert.deepEqual(r.state, { phase: "ask", dest: "/campus?welcome=1" });
  assert.deepEqual(r.leaves, [], "nothing leaves while the ask is up");
});

test("the ask ending (Turn on, Not now, Continue, the timeout, nothing to show) leaves once", () => {
  const r = run([{ type: "saved", dest: "/campus?welcome=1" }, { type: "askDone" }, { type: "askDone" }, { type: "askDone" }]);
  assert.deepEqual(r.leaves, ["/campus?welcome=1"]);
  assert.deepEqual(r.phases, ["steps", "ask", "leaving", "leaving", "leaving"]);
});

test("an ask that ends before any save does nothing (a failed save never leaves)", () => {
  const r = run([{ type: "askDone" }]);
  assert.deepEqual(r.state, { phase: "steps" });
  assert.deepEqual(r.leaves, []);
});

test("a second save keeps the first destination and asks once", () => {
  const r = run([
    { type: "saved", dest: "/campus?welcome=1" },
    { type: "saved", dest: "/elsewhere" },
    { type: "askDone" },
    { type: "saved", dest: "/again" },
  ]);
  assert.deepEqual(r.leaves, ["/campus?welcome=1"]);
  assert.equal(r.phases.filter((p) => p === "ask").length, 2, "still the one ask, never back to it after leaving");
  assert.deepEqual(r.state, { phase: "leaving", dest: "/campus?welcome=1" });
});

test("leaveTo is only the one step into leaving", () => {
  const ask = { phase: "ask", dest: "/x" } as const;
  const leaving = { phase: "leaving", dest: "/x" } as const;
  assert.equal(m.leaveTo(ask, leaving), "/x");
  assert.equal(m.leaveTo(leaving, leaving), null);
  assert.equal(m.leaveTo(m.ONB_EXIT_START, ask), null);
});

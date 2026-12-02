/**
 * The quick start's motion (quick-start-motion.ts): the timing Franky asked
 * for, the app's own springs, and the reduced-motion path, which only fades.
 *
 * Run with:
 *   node --test src/app/auth/signup/quick-start-motion.test.ts
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("quick-start-motion.test.ts needs Node >= 22.15 (module.registerHooks)");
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

const m = (await import("./quick-start-motion.ts" as string)) as typeof import("./quick-start-motion");
const springs = (await import("../../../lib/motion/springs.ts" as string)) as typeof import("../../../lib/motion/springs");

/** Every key that moves something rather than fading it. */
const MOVES = ["x", "y", "scale"] as const;
const moves = (values: Record<string, unknown>) => MOVES.filter((k) => k in values);

test("timing: a whole address moves on within about 600ms, and not in a blink", () => {
  assert.ok(m.AUTO_ADVANCE_MS <= m.AUTO_ADVANCE_LIMIT_MS, `${m.AUTO_ADVANCE_MS}ms`);
  assert.equal(m.AUTO_ADVANCE_LIMIT_MS, 600);
  // Long enough for the dot to land where it can be seen before the step goes.
  assert.ok(m.AUTO_ADVANCE_MS >= 400, `${m.AUTO_ADVANCE_MS}ms`);
});

test("the springs are the app's own, never new numbers", () => {
  assert.deepEqual(m.stepMotion(false).transition, springs.SPRING_SOFT);
  assert.deepEqual(m.dotLanding(false).transition, springs.SPRING_POP);
  assert.deepEqual(m.pillMotion(false), springs.SPRING_SNAPPY);
  const rise = m.riseIn(false, 1);
  assert.equal(rise.initial.y, springs.RISE_PX);
  assert.deepEqual({ ...rise.transition, delay: undefined }, { ...springs.SPRING_SOFT, delay: undefined });
});

test("steps glide forward one way and back the other, and only move and fade", () => {
  const { variants } = m.stepMotion(false);
  assert.equal(variants.enter(1).x, m.GLIDE_PX);
  assert.equal(variants.exit(1).x, -m.GLIDE_PX);
  assert.equal(variants.enter(-1).x, -m.GLIDE_PX);
  assert.equal(variants.exit(-1).x, m.GLIDE_PX);
  assert.deepEqual(variants.center, { opacity: 1, x: 0 });
  for (const values of [variants.enter(1), variants.exit(-1), variants.center]) {
    for (const key of Object.keys(values)) assert.ok(["opacity", "x"].includes(key), key);
  }
});

test("reduced motion: a short fade only, nothing moves, and the pill just jumps", () => {
  const step = m.stepMotion(true);
  for (const values of [step.variants.enter(1), step.variants.enter(-1), step.variants.center, step.variants.exit(1)]) {
    assert.deepEqual(moves(values), [], JSON.stringify(values));
  }
  assert.deepEqual(step.transition, { type: "tween", duration: m.REDUCED_FADE_S, ease: "easeOut" });
  assert.ok(m.REDUCED_FADE_S <= 0.2);
  const dot = m.dotLanding(true);
  for (const values of [dot.initial, dot.animate, dot.exit]) assert.deepEqual(moves(values), []);
  for (const i of [0, 3, 9]) {
    const rise = m.riseIn(true, i);
    assert.deepEqual(moves(rise.initial), []);
    assert.deepEqual(rise.transition, step.transition);
  }
  assert.deepEqual(m.pillMotion(true), { duration: 0 });
});

test("the stagger is capped, so a long form never waits", () => {
  const delay = (i: number) => (m.riseIn(false, i).transition as { delay?: number }).delay ?? 0;
  assert.equal(delay(0), 0);
  assert.ok(delay(100) === delay(4) && delay(4) <= 0.2);
});

test("the page uses this file, the brand's dot, and asks the device about reduced motion", () => {
  const page = readFileSync(new URL("./quick-start.tsx", import.meta.url), "utf8");
  assert.match(page, /useReducedMotion\(\)/);
  assert.match(page, /AUTO_ADVANCE_MS/);
  assert.match(page, /stepMotion\(reduced\)/);
  assert.match(page, /aria-live="polite"/);
  assert.ok(!/setTimeout\([^)]*\b450\b/.test(page), "no fixed timing of its own");
  const css = readFileSync(new URL("./quick-start.css", import.meta.url), "utf8");
  assert.match(css, /\.qs-dot \{[^}]*background: #ff5c35;/);
  // Move and fade only: no animated blur, and nothing here animates layout.
  assert.ok(!/transition:[^;]*(?:width|height|filter)/.test(css));
});

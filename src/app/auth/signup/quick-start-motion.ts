/**
 * The quick start's motion (quick-start.tsx), in one place so its timing and
 * its reduced-motion path can be tested (quick-start-motion.test.ts).
 *
 * The app's three springs only (src/lib/motion/springs.ts; brand guide,
 * Motion): steps glide on SOFT, the step pill slides on SNAPPY, and the dot
 * that confirms a whole school address lands on POP. Transform and opacity
 * only. With reduce motion on, everything is a short fade and nothing moves.
 *
 * Pure: no React, so the node test runner loads it.
 */

import { RISE_PX, SPRING_POP, SPRING_SNAPPY, SPRING_SOFT } from "../../../lib/motion/springs";

/**
 * From the moment a whole IU or Purdue address is typed to the next step.
 * The field settles and the dot lands inside it; then the step glides on.
 * Typing is never blocked: an edit in that time stops the move.
 */
export const AUTO_ADVANCE_MS = 520;

/** The most the confirmation may hold up the move on (Franky's brief: about 600ms in all). */
export const AUTO_ADVANCE_LIMIT_MS = 600;

/** How far a step glides in from the side, in px. Small, like a card rising in. */
export const GLIDE_PX = 28;

/** The one fade reduce motion keeps, in seconds: short, and no movement. */
export const REDUCED_FADE_S = 0.16;

/** Forward (email to account) or back. */
export type Direction = 1 | -1;

type Values = { opacity: number; x?: number; y?: number; scale?: number };
type Transition =
  | { type: "tween"; duration: number; ease: "easeOut"; delay?: number }
  | ((typeof SPRING_SOFT | typeof SPRING_SNAPPY | typeof SPRING_POP) & { delay?: number });

export type StepMotion = {
  variants: { enter: (d: Direction) => Values; center: Values; exit: (d: Direction) => Values };
  transition: Transition;
};

const FADE: Transition = { type: "tween", duration: REDUCED_FADE_S, ease: "easeOut" };

/** One step in and the other out: a glide forward, the other way back. */
export function stepMotion(reduced: boolean): StepMotion {
  if (reduced) {
    return {
      variants: { enter: () => ({ opacity: 0 }), center: { opacity: 1 }, exit: () => ({ opacity: 0 }) },
      transition: FADE,
    };
  }
  return {
    variants: {
      enter: (d) => ({ opacity: 0, x: d * GLIDE_PX }),
      center: { opacity: 1, x: 0 },
      exit: (d) => ({ opacity: 0, x: -d * GLIDE_PX }),
    },
    transition: SPRING_SOFT,
  };
}

/** The account form's parts rising in, one after another (capped). */
export function riseIn(reduced: boolean, index: number): { initial: Values; animate: Values; transition: Transition } {
  if (reduced) return { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: FADE };
  return {
    initial: { opacity: 0, y: RISE_PX },
    animate: { opacity: 1, y: 0 },
    transition: { ...SPRING_SOFT, delay: Math.min(Math.max(index, 0), 4) * 0.04 },
  };
}

/** The coral dot landing in the email field when the address is whole. */
export function dotLanding(reduced: boolean): { initial: Values; animate: Values; exit: Values; transition: Transition } {
  if (reduced) return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: FADE };
  return {
    initial: { opacity: 0, y: -10, scale: 0.4 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, scale: 0.4 },
    transition: SPRING_POP,
  };
}

/** The step pill sliding from one step to the next. Reduce motion: it just moves. */
export function pillMotion(reduced: boolean): Transition | { duration: 0 } {
  return reduced ? { duration: 0 } : SPRING_SNAPPY;
}

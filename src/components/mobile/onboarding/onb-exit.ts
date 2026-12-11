/**
 * How the phone onboarding ends (Franky, Dec 11, 2026: "have push
 * notification request be the next thing they see when finishing
 * onboarding"). Finish or Skip SAVES first; only then does the push ask
 * come (OnboardedAsk.tsx), and only when it is over does the app open
 * (leaveThroughOtto). Replay never gets here: its Finish and Skip leave
 * straight away and never save.
 *
 *   steps ──saved──▶ ask ──askDone──▶ leaving   (leave runs once, here)
 *
 * Anything else is ignored: a second save, an ask that ends twice (Turn on's
 * answer and a late timer), an ask ending before any save. `leaveTo` says
 * when to call leave: only on the one step into "leaving".
 *
 * No imports, so node tests load it under plain type stripping.
 */

export type OnbExit = { phase: "steps" } | { phase: "ask"; dest: string } | { phase: "leaving"; dest: string };

export type OnbExitEvent = { type: "saved"; dest: string } | { type: "askDone" };

export const ONB_EXIT_START: OnbExit = { phase: "steps" };

export function onbExit(state: OnbExit, event: OnbExitEvent): OnbExit {
  if (event.type === "saved") return state.phase === "steps" ? { phase: "ask", dest: event.dest } : state;
  return state.phase === "ask" ? { phase: "leaving", dest: state.dest } : state;
}

/** Where to go when this step just started leaving, else null (so leave runs exactly once). */
export function leaveTo(prev: OnbExit, next: OnbExit): string | null {
  return prev.phase !== "leaving" && next.phase === "leaving" ? next.dest : null;
}

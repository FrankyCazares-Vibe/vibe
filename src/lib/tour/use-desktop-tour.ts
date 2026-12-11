"use client";

import { useEffect, useRef } from "react";

import {
  endingOn,
  TOUR_NEXT_LABEL,
  TOUR_SEEN_KEYS,
  targetHasSize,
  tourHandoff,
  tourStartDecision,
  type CampusTourStep,
  type TourLeg,
} from "./campus-tour-steps";

/**
 * One part of Otto's tour on a computer (Dec 3, 2026): Network, Messages and
 * Otto. (Campus has its own, with first light; the profile is a static page.)
 *
 * It runs when the pending flag names this part (the part before handed
 * on), waits up to 8 s for the page to draw its targets (and 1.5 s more once
 * the first is up, so a slower second one makes it), keeps the bubbles whose
 * target is drawn, and gives the last its part's button. Done hands on to the
 * next part; Skip ends the tour. A part with nothing drawn hands straight on,
 * so the tour never stalls on a page that looks different today.
 *
 * Phones run their parts in `useMobileTour`; under 900px this does nothing.
 */
const SCRIPT_SRC = "/html/_otto-tour.js";
const PENDING_KEY = "vibe_tour_pending";
const MAX_WAIT_MS = 8000;
const SETTLE_MS = 1500;
const TICK_MS = 250;

function loadTourScript(): Promise<void> {
  if (window.OttoTour) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("otto tour failed to load")), { once: true });
      if (window.OttoTour) resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("otto tour failed to load"));
    document.head.appendChild(s);
  });
}

function stripWelcomeParam() {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("welcome")) return;
    url.searchParams.delete("welcome");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  } catch {
    /* never block the page on this */
  }
}

/** Seen either way; Done goes on to the next part (after the bubble's exit), Skip stops here. */
function finishPart(leg: TourLeg, done: boolean) {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {}
  try {
    localStorage.setItem(TOUR_SEEN_KEYS[leg], "1");
  } catch {}
  stripWelcomeParam();
  const handoff = done ? tourHandoff(leg) : null;
  if (!handoff) return;
  try {
    localStorage.setItem(PENDING_KEY, handoff.next);
  } catch {}
  window.setTimeout(() => window.location.assign(handoff.dest), 280);
}

/**
 * Run this page's part of the tour. `steps(hasSize)` gives the bubbles for
 * what is drawn now; `enabled` false (a framed or phone view) does nothing.
 */
export function useDesktopTourPart(
  leg: TourLeg,
  steps: (hasSize: (selector: string) => boolean) => CampusTourStep[],
  enabled = true,
) {
  // The latest builder, without restarting the part when the caller re-renders.
  const build = useRef(steps);
  useEffect(() => {
    build.current = steps;
  });

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    if (window.matchMedia("(max-width: 899px)").matches) return;
    let pending: string | null = null;
    let seen = false;
    try {
      pending = localStorage.getItem(PENDING_KEY);
      seen = localStorage.getItem(TOUR_SEEN_KEYS[leg]) === "1";
    } catch {}
    const welcome = new URLSearchParams(window.location.search).get("welcome") === "1";
    const decision = tourStartDecision({ leg, pending, seen, welcome });
    if (decision === "strip") stripWelcomeParam();
    if (decision !== "start") return;

    let cancelled = false;
    let timer = 0;
    const startedAt = Date.now();
    let firstAt = 0;
    void loadTourScript()
      .then(() => {
        const tick = () => {
          if (cancelled || !window.OttoTour) return;
          if (window.OttoTour.isRunning?.()) return;
          const now = Date.now();
          const drawn = build.current(targetHasSize);
          const all = build.current(() => true);
          if (drawn.length > 0 && !firstAt) firstAt = now;
          const waiting = drawn.length < all.length && now - startedAt < MAX_WAIT_MS && (!firstAt || now - firstAt < SETTLE_MS);
          if (drawn.length === 0 && now - startedAt < MAX_WAIT_MS) {
            timer = window.setTimeout(tick, TICK_MS);
            return;
          }
          if (waiting) {
            timer = window.setTimeout(tick, TICK_MS);
            return;
          }
          if (drawn.length === 0) {
            // Nothing to point at on this page today: on to the next part.
            finishPart(leg, true);
            return;
          }
          // Cleared right before starting, so a refresh mid-part doesn't start it again.
          try {
            if (localStorage.getItem(PENDING_KEY) === leg) localStorage.removeItem(PENDING_KEY);
          } catch {}
          stripWelcomeParam();
          // `leg` lets the engine count across the whole tour ("3 / 13").
          const options = {
            onDone: () => finishPart(leg, true),
            onSkip: () => finishPart(leg, false),
            leg,
          };
          window.OttoTour.start(endingOn(drawn, TOUR_NEXT_LABEL[leg]), options);
        };
        timer = window.setTimeout(tick, 600);
      })
      .catch(() => {
        /* the script didn't load: no tour this visit; Replay tour can try again */
      });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [leg, enabled]);
}

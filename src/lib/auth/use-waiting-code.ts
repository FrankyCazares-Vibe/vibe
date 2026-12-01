"use client";

import { useSyncExternalStore } from "react";

import { readWaitingRaw, type WaitingScreen } from "@/lib/auth/waiting-code";

/** Nothing else writes to this tab's sessionStorage; it is read once per render. */
function subscribeToNothing() {
  return () => {};
}

/**
 * What this tab kept for a screen that waits for a code (waiting-code.ts), as
 * stored; `parseWaiting` checks it. Null on the server and while the page
 * hydrates, so the first client render matches the HTML, and null with no
 * `screen`.
 */
export function useWaitingRaw(screen: WaitingScreen | undefined): string | null {
  return useSyncExternalStore(
    subscribeToNothing,
    () => (screen ? readWaitingRaw(screen) : null),
    () => null,
  );
}

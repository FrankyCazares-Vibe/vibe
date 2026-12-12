"use client";

import { useSyncExternalStore } from "react";

/**
 * Who Otto acts as on this device (Dec 11, 2026): "me" (an officer's own
 * desk) or a club's handle. One store, read by the phone desk, /otto, the
 * side panel and the static twin (public/html/_otto.js), and written by
 * two choices: Otto's own "Acting as" chip, and the Profile switch
 * ("Switch to.", ClubSwitcherSheet). The latest choice wins, so switching
 * the Profile to a club, or back to You, moves Otto too (Franky, Dec 11:
 * "fix otto when switching from your profile to club/org profile"). Otto's
 * chip still leaves the Profile tab alone.
 *
 * Kept in this browser only, like the Profile switch (Privacy Policy, "Kept
 * in your browser"), and cleared on sign-out (leave-device-clean.ts).
 */

export const DESK_AS_KEY = "vibe.otto-desk-as.v1";

/** Told when the pick changes (detail: the new value), in this tab. */
export const DESK_AS_EVENT = "vibe:otto-desk-as";

/**
 * Told when /otto's desk changes the desk it shows (detail: its `?club=`), so
 * the side panel beside it shows the same desk even when the page moved for a
 * pick it didn't make itself (Back, a bookmark, another tab; review, Dec 12).
 */
export const DESK_SHOWN_EVENT = "vibe:otto-desk-shown";

/** The pick on this device, or null (never chosen, or blocked storage). */
export function readDeskAs(): string | null {
  try {
    return window.localStorage.getItem(DESK_AS_KEY);
  } catch {
    return null;
  }
}

/** Remember `v` ("me" or a handle) and tell this tab. Blocked storage: the pick lasts for this visit. */
export function writeDeskAs(v: string): void {
  try {
    window.localStorage.setItem(DESK_AS_KEY, v);
  } catch {
    /* blocked storage */
  }
  try {
    window.dispatchEvent(new CustomEvent<string>(DESK_AS_EVENT, { detail: v }));
  } catch {
    /* no window */
  }
}

/** Two `?club=` values name the same desk ("me", or a handle in any case). */
export function samePick(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return a === b;
  return a.toLowerCase() === b.toLowerCase();
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === DESK_AS_KEY) onChange();
  };
  window.addEventListener(DESK_AS_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(DESK_AS_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** `readDeskAs`, kept current (this tab and others); null on the server and at hydration. */
export function useDeskAs(): string | null {
  return useSyncExternalStore(subscribe, readDeskAs, () => null);
}

/**
 * Keep `/otto`'s address naming the desk on screen (`?club=`, or none for a
 * student), so a reload, Back, or the side panel beside it opens on that
 * same desk (review, Dec 11, 2026). On /otto only: the side panel shares the
 * computer hook and must never rewrite another page's address.
 */
export function keepDeskInUrl(club: string | null): void {
  try {
    if (!window.location.pathname.startsWith("/otto")) return;
    const url = new URL(window.location.href);
    if ((url.searchParams.get("club") ?? null) === club) return announce(club);
    if (club) url.searchParams.set("club", club);
    else url.searchParams.delete("club");
    // A fresh `{}`, as putArrivalAddressBack does (use-is-mobile.ts). Not the
    // entry's own state: holding Next's notes (__NA), its patched replaceState
    // skips the router and useSearchParams keeps the old address. Not null:
    // on a first load this runs before Next patches history, and an entry
    // left holding null is ignored on Back, where `{}` reloads (review, Dec 12).
    window.history.replaceState({}, "", url.toString());
  } catch {
    /* no window: nothing to keep */
  }
  announce(club);
}

function announce(club: string | null): void {
  try {
    window.dispatchEvent(new CustomEvent<string | null>(DESK_SHOWN_EVENT, { detail: club }));
  } catch {
    /* no window */
  }
}

/**
 * The `/otto` link that opens on the pick, so the server draws that desk on
 * the first paint instead of swapping a beat later. Junk in storage is left
 * out (the same handle shape as the route's `?club=`).
 */
export function ottoHref(pick: string | null): string {
  const v = typeof pick === "string" ? pick.trim().toLowerCase() : "";
  return /^[a-z0-9_.-]{1,64}$/.test(v) ? `/otto?club=${encodeURIComponent(v)}` : "/otto";
}

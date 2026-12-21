"use client";

/**
 * The browser's side of Friends going (Dec 16, 2026; SPEC section 2).
 *
 * `useFriendsGoing(eventId)` from each event card. Every card on screen asks
 * at once, so the ids asked within one short beat go out as ONE read (up to
 * 60 a read: GET /api/events/friends-going?ids=...). Answers are kept per
 * event id; an event the read left out is kept as nobody. When the window
 * gets focus again, the events on screen are read again, at most once a
 * minute. It never throws: a failed read is nobody, and the card shows
 * nothing.
 *
 * The store is plain code (`createFriendsGoingStore`) so the tests can drive
 * it with a fake fetch and clock; the hook is a thin useSyncExternalStore.
 */
import { useEffect, useSyncExternalStore } from "react";

import { cleanFriendsGoing, FRIENDS_GOING_MAX_IDS, NO_FRIENDS_GOING, type FriendsGoing } from "./friends-going";

/** At most one refresh on focus a minute. */
export const FRIENDS_GOING_REFRESH_MS = 60_000;
/** How long the store waits for more cards to ask before reading. */
const BATCH_MS = 30;

type Fetcher = (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

export type FriendsGoingStore = {
  get: (id: string) => FriendsGoing | undefined;
  /** A card is on screen: read its event (batched) unless it's known. Returns the release. */
  watch: (id: string) => () => void;
  subscribe: (fn: () => void) => () => void;
  /** Read every watched event again, unless the last refresh was under a minute ago. */
  refresh: () => void;
  /** Wait for the reads out now (tests). */
  settle: () => Promise<void>;
};

export function createFriendsGoingStore(opts: {
  fetcher: Fetcher;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
}): FriendsGoingStore {
  const now = opts.now ?? (() => Date.now());
  const schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cache = new Map<string, FriendsGoing>();
  const watching = new Map<string, number>();
  const queued = new Set<string>();
  const inFlight = new Set<string>();
  const listeners = new Set<() => void>();
  const pending: Promise<void>[] = [];
  let timer = false;
  let lastRefresh = now();

  const emit = () => {
    for (const fn of [...listeners]) {
      try {
        fn();
      } catch {
        /* a listener's trouble is its own */
      }
    }
  };

  async function read(ids: string[]): Promise<void> {
    let events: Record<string, unknown> = {};
    try {
      const res = await opts.fetcher(`/api/events/friends-going?ids=${ids.map(encodeURIComponent).join(",")}`);
      const body = res.ok ? ((await res.json()) as { events?: unknown }) : null;
      if (body && body.events && typeof body.events === "object") events = body.events as Record<string, unknown>;
    } catch {
      /* nobody, below */
    }
    for (const id of ids) {
      cache.set(id, cleanFriendsGoing(events[id]) ?? NO_FRIENDS_GOING);
      inFlight.delete(id);
    }
    emit();
  }

  function flush() {
    timer = false;
    const ids = [...queued].filter((id) => !inFlight.has(id));
    queued.clear();
    for (let i = 0; i < ids.length; i += FRIENDS_GOING_MAX_IDS) {
      const chunk = ids.slice(i, i + FRIENDS_GOING_MAX_IDS);
      for (const id of chunk) inFlight.add(id);
      pending.push(read(chunk));
    }
  }

  function enqueue(id: string) {
    queued.add(id);
    if (timer) return;
    timer = true;
    try {
      schedule(flush, BATCH_MS);
    } catch {
      timer = false;
    }
  }

  return {
    get: (id) => cache.get(id),
    watch(id) {
      if (!id) return () => {};
      watching.set(id, (watching.get(id) ?? 0) + 1);
      if (!cache.has(id) && !inFlight.has(id)) enqueue(id);
      return () => {
        const n = (watching.get(id) ?? 1) - 1;
        if (n <= 0) watching.delete(id);
        else watching.set(id, n);
      };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh() {
      const t = now();
      if (t - lastRefresh < FRIENDS_GOING_REFRESH_MS) return;
      lastRefresh = t;
      for (const id of watching.keys()) enqueue(id);
    },
    async settle() {
      while (pending.length) await pending.shift();
    },
  };
}

let shared: FriendsGoingStore | null = null;
function store(): FriendsGoingStore {
  if (!shared) {
    shared = createFriendsGoingStore({
      fetcher: (url) => fetch(url, { cache: "no-store", credentials: "same-origin" }),
    });
    if (typeof window !== "undefined") {
      const onFocus = () => shared?.refresh();
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") onFocus();
      });
    }
  }
  return shared;
}

/**
 * The event's friends going, or null while unknown (and for no id). Pass
 * null to ask nothing (an ended event, a signed-out page).
 */
export function useFriendsGoing(eventId: string | null | undefined): FriendsGoing | null {
  const id = eventId ?? "";
  useEffect(() => (id ? store().watch(id) : undefined), [id]);
  return useSyncExternalStore(
    (fn) => store().subscribe(fn),
    () => (id ? (store().get(id) ?? null) : null),
    () => null,
  );
}

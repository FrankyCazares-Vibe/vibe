/**
 * What this browser remembers about Up next (Franky, Dec 7, 2026: "its
 * annoying seeing the up next thing all the time without being able to hide
 * it or finish it when an event has passed"). No database: two small notes
 * in localStorage, each a map of event id to when it was set.
 *
 *   hidden  this person folded Up next away for that event. Per event on
 *           purpose: when Up next moves to another event it opens again,
 *           because a new event is news.
 *   done    an officer pressed Finish on that event's card, so the steps
 *           card skips it (up-next-steps.ts pickUpNext's `finished`).
 *
 * One key per note, not one per event, so the note can be pruned in one
 * place and cleared at sign-out by name (leave-device-clean.ts lists keys
 * by name). Entries older than KEEP_MS go on every write, and the newest
 * MAX_MARKS are all that's kept, so the note never grows past a few KB.
 *
 * Never throws. With no window (the server render) or storage that refuses
 * (blocked, full, private mode), the note lives in this module's memory for
 * the rest of the page's life, so Hide and Finish still work until a reload.
 *
 * No React here, so up-next-memory.test.ts loads it under plain `node --test`.
 */

export const HIDDEN_KEY = "vibe.upnext-hidden.v1";
export const DONE_KEY = "vibe.upnext-done.v1";
export type MarkKey = typeof HIDDEN_KEY | typeof DONE_KEY;

const DAY_MS = 24 * 60 * 60 * 1000;
/** About two months: long past any event the card could still show. */
export const KEEP_MS = 60 * DAY_MS;
export const MAX_MARKS = 200;
/** An event id is a uuid; anything far longer is not ours. */
const MAX_ID_LENGTH = 100;

export type Marks = Record<string, number>;

/** The storage calls this file uses (window.localStorage fits; tests pass a fake). */
export type MarkStorage = Pick<Storage, "getItem" | "setItem">;

// ── Pure: reading and changing a note ───────────────────────────────────────

/** A stored note as a map; anything unreadable is an empty one. */
export function parseMarks(raw: string | null | undefined): Marks {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Marks = {};
  for (const [id, at] of Object.entries(data as Record<string, unknown>)) {
    if (!id || id.length > MAX_ID_LENGTH) continue;
    if (typeof at !== "number" || !Number.isFinite(at)) continue;
    out[id] = at;
  }
  return out;
}

/** The ids in a stored note, as a set the page can ask. */
export function markedIds(raw: string | null | undefined): Set<string> {
  return new Set(Object.keys(parseMarks(raw)));
}

/**
 * The note with `id` set (on) or taken off, pruned: nothing older than
 * KEEP_MS, and only the newest MAX_MARKS.
 */
export function withMark(marks: Marks, id: string, on: boolean, nowMs: number): Marks {
  const next: Marks = { ...marks };
  if (on) next[id] = nowMs;
  else delete next[id];
  const kept = Object.entries(next)
    .filter(([, at]) => nowMs - at <= KEEP_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_MARKS);
  return Object.fromEntries(kept);
}

// ── The browser's copy ──────────────────────────────────────────────────────

/** Notes written while storage refused: newer than storage's own copy. */
const memory = new Map<string, string>();
const listeners = new Set<() => void>();

function deviceStorage(): MarkStorage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Some browsers throw just for asking when storage is blocked.
    return null;
  }
}

/** The stored note as text (null: none). Stable between writes, for useSyncExternalStore. */
export function readMarksRaw(key: MarkKey, storage: MarkStorage | null = deviceStorage()): string | null {
  const held = memory.get(key);
  if (held !== undefined) return held;
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Sets or clears one event in a note and tells the page. True when storage
 * took it; false when it only lives in memory until the page reloads.
 */
export function setMark(
  key: MarkKey,
  id: string,
  on: boolean,
  nowMs: number = Date.now(),
  storage: MarkStorage | null = deviceStorage(),
): boolean {
  if (!id || id.length > MAX_ID_LENGTH) return false;
  const text = JSON.stringify(withMark(parseMarks(readMarksRaw(key, storage)), id, on, nowMs));
  let saved = false;
  if (storage) {
    try {
      storage.setItem(key, text);
      saved = true;
    } catch {
      // Full or blocked: kept in memory below.
    }
  }
  if (saved) memory.delete(key);
  else memory.set(key, text);
  notify();
  return saved;
}

function notify() {
  for (const listener of listeners) listener();
}

/**
 * For useSyncExternalStore: called on every write here, and when another tab
 * of this browser changes a note (its Hide shows here too).
 */
export function subscribeMarks(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === HIDDEN_KEY || e.key === DONE_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/**
 * The in-app badges (Dec 9, 2026, Franky's call): a NUMBER on the Messages
 * tab (unread chats and clubs) and a plain dot on Otto (unread activity). Nothing else
 * gets a badge. The counts come from GET /api/me/badge, which reads them by
 * the one rule in src/lib/push/badge.ts that every push also carries, so the
 * tab, the app icon and the push never disagree.
 *
 * One store per page load, shared by the phone tab bar, the desktop left
 * menu and the app icon (ServiceWorkerRegistrar.tsx), so they all show the
 * same answer from one read. While a bar or menu is on screen it re-reads:
 *   - when it mounts (each page mounts its own, so a page move re-reads),
 *   - when the tab comes back into view or the window gets focus,
 *   - every 60 seconds while the tab is visible,
 *   - when the service worker says a push arrived (sw.js posts
 *     PUSH_RECEIVED to every open window),
 *   - when anything dispatches BADGE_REFRESH_EVENT on window (a chat or
 *     Otto's list marking things read).
 * Reads that aren't asked for on purpose are at least 5 seconds apart, and a
 * signed-out answer (401) slows them to once a minute and stops the timer.
 *
 * The pure parts are exported for tests (badge.test.ts). No React here: the
 * components hand subscribeBadge / getBadgeSnapshot to useSyncExternalStore.
 */

export type BadgeCounts = { messages: number; activity: number; total: number };
export type BadgeLoad =
  | { kind: "ok"; counts: BadgeCounts }
  | { kind: "signed-out" }
  | { kind: "failed" };

export const BADGE_URL = "/api/me/badge";
/** How often the counts are re-read while a tab is visible. */
export const BADGE_POLL_MS = 60_000;
/** The least time between two reads nobody asked for on purpose. */
export const BADGE_MIN_GAP_MS = 5_000;
/** The same, once the server said nobody is signed in. */
export const BADGE_SIGNED_OUT_GAP_MS = 60_000;
/** Past this the number reads "99+". */
export const BADGE_CAP = 99;
/** What sw.js posts to every open window when a push arrives. */
export const PUSH_RECEIVED = "PUSH_RECEIVED";
/** Dispatch on window to re-read now: `window.dispatchEvent(new Event(BADGE_REFRESH_EVENT))`. */
export const BADGE_REFRESH_EVENT = "vibe:badge-refresh";

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

/** The counts in a /api/me/badge answer, or null when it isn't one. */
export function readBadgeCounts(body: unknown): BadgeCounts | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as { ok?: unknown; messages?: unknown; notifications?: unknown; total?: unknown };
  if (b.ok !== true) return null;
  const messages = count(b.messages);
  const activity = count(b.notifications);
  if (messages === null || activity === null) return null;
  return { messages, activity, total: count(b.total) ?? messages + activity };
}

/** The number drawn on the badge: null for none, "99+" past the cap. */
export function badgeText(n: number | null | undefined): string | null {
  const c = count(n);
  if (c === null || c === 0) return null;
  return c > BADGE_CAP ? `${BADGE_CAP}+` : String(c);
}

/**
 * What a screen reader hears after "Messages": "Messages, 3 unread". The
 * number counts unread chats AND clubs (src/lib/push/badge.ts), so the label
 * names neither (N5, Dec 10, 2026). The real number, never "99+".
 */
export function unreadMessagesLabel(n: number): string {
  return `${n} unread`;
}

/** True for the service worker's "a push arrived" message. */
export function isPushReceived(data: unknown): boolean {
  return typeof data === "object" && data !== null && (data as { type?: unknown }).type === PUSH_RECEIVED;
}

const sameCounts = (a: BadgeCounts | null, b: BadgeCounts | null): boolean =>
  a === b || (a !== null && b !== null && a.messages === b.messages && a.activity === b.activity && a.total === b.total);

export type BadgeStore = ReturnType<typeof createBadgeStore>;

/**
 * The store without the browser: `load` reads the counts, `now` tells the
 * time. A refresh asked for while one is reading joins it; a forced one
 * reads again once it lands (the first read may have started before the
 * change it is about). A failed read keeps what is on screen.
 */
export function createBadgeStore(deps: { load: () => Promise<BadgeLoad>; now: () => number }) {
  let counts: BadgeCounts | null = null;
  let signedOut = false;
  let lastAt = Number.NEGATIVE_INFINITY;
  let inflight: Promise<void> | null = null;
  let again = false;
  const listeners = new Set<() => void>();
  // Told of EVERY answer, changed or not (the app icon): a push can set the
  // icon behind the store's back (iOS declarative push writes `app_badge`
  // with no worker code), so an answer equal to the last one must still be
  // written to the icon.
  const readers = new Set<(counts: BadgeCounts) => void>();

  const set = (next: BadgeCounts | null) => {
    if (sameCounts(counts, next)) return;
    counts = next;
    for (const listener of [...listeners]) listener();
  };

  const refresh = (force = false): Promise<void> => {
    if (inflight) {
      if (force) again = true;
      return inflight;
    }
    const gap = signedOut ? BADGE_SIGNED_OUT_GAP_MS : BADGE_MIN_GAP_MS;
    if (!force && deps.now() - lastAt < gap) return Promise.resolve();
    lastAt = deps.now();
    const read = Promise.resolve()
      .then(deps.load)
      .then((res) => {
        if (res.kind === "ok") {
          signedOut = false;
          set(res.counts);
          for (const reader of [...readers]) {
            try {
              reader(res.counts);
            } catch {
              // One reader's failure never stops the others.
            }
          }
        } else if (res.kind === "signed-out") {
          signedOut = true;
          set(null);
        }
      })
      .catch(() => {})
      .finally(() => {
        inflight = null;
        if (again) {
          again = false;
          void refresh(true);
        }
      });
    inflight = read;
    return read;
  };

  return {
    get: (): BadgeCounts | null => counts,
    isSignedOut: (): boolean => signedOut,
    refresh,
    listen(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Hears every answer that lands, even one equal to the last. */
    listenReads(reader: (counts: BadgeCounts) => void): () => void {
      readers.add(reader);
      return () => {
        readers.delete(reader);
      };
    },
  };
}

// ── The page's one store ─────────────────────────────────────────────────────

async function loadFromServer(): Promise<BadgeLoad> {
  try {
    const res = await fetch(BADGE_URL, { credentials: "same-origin", cache: "no-store" });
    if (res.status === 401) return { kind: "signed-out" };
    if (!res.ok) return { kind: "failed" };
    const counts = readBadgeCounts(await res.json());
    return counts ? { kind: "ok", counts } : { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

let pageStore: BadgeStore | null = null;
const store = (): BadgeStore => (pageStore ??= createBadgeStore({ load: loadFromServer, now: () => Date.now() }));

/** How many bars and menus are on screen; the listeners below run while any is. */
let watchers = 0;
let unwire: (() => void) | null = null;

function wire(s: BadgeStore): () => void {
  const visible = () => document.visibilityState === "visible";
  const onVisibility = () => {
    if (visible()) void s.refresh();
  };
  const onFocus = () => void s.refresh();
  const onAsk = () => void s.refresh(true);
  const onWorker = (e: MessageEvent) => {
    if (isPushReceived(e.data)) void s.refresh(true);
  };
  const timer = window.setInterval(() => {
    if (visible() && !s.isSignedOut()) void s.refresh();
  }, BADGE_POLL_MS);
  const worker = "serviceWorker" in navigator ? navigator.serviceWorker : null;
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", onFocus);
  window.addEventListener(BADGE_REFRESH_EVENT, onAsk);
  worker?.addEventListener("message", onWorker);
  // Messages from the worker queue until the page starts them.
  try {
    worker?.startMessages();
  } catch {
    // Not supported here; they start on their own at load.
  }
  void s.refresh();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener(BADGE_REFRESH_EVENT, onAsk);
    worker?.removeEventListener("message", onWorker);
  };
}

/**
 * For useSyncExternalStore in a bar or menu that SHOWS the counts: listens,
 * and keeps them fresh while it is mounted.
 */
export function subscribeBadge(listener: () => void): () => void {
  const s = store();
  const stop = s.listen(listener);
  watchers += 1;
  if (watchers === 1) unwire = wire(s);
  return () => {
    stop();
    watchers -= 1;
    if (watchers === 0) {
      unwire?.();
      unwire = null;
    }
  };
}

export function getBadgeSnapshot(): BadgeCounts | null {
  return store().get();
}

/** The server and the first paint never show a badge, so hydration matches. */
export function getServerBadgeSnapshot(): BadgeCounts | null {
  return null;
}

/** Hears every new answer without keeping anything fresh. */
export function onBadgeChange(listener: (counts: BadgeCounts | null) => void): () => void {
  const s = store();
  return s.listen(() => listener(s.get()));
}

/**
 * Hears every answer that lands, equal to the last or not, without keeping
 * anything fresh: the app icon (ServiceWorkerRegistrar.tsx), which a push
 * can change without the page knowing.
 */
export function onBadgeRead(reader: (counts: BadgeCounts) => void): () => void {
  return store().listenReads(reader);
}

/** What marks every unread notification read (the desktop Otto panel's call). */
export const MARK_ACTIVITY_READ_URL = "/api/me/notifications/mark-read";

/**
 * Otto was opened: mark the student's activity read, then re-read, so the
 * Otto dot and the icon clear at once. The phone tab bar and the desktop
 * menu call it when /otto opens (the desk itself never marks anything read;
 * the desktop side panel does the same on open, OttoSidePanel.tsx).
 * `{ all: true }`, so it clears every row the badge counts, the old
 * `connection` kind included, and it is never budgeted (no record of when
 * Otto is opened, mark-read/route.ts). Quiet: nobody asked for it.
 */
export async function markActivitySeen(): Promise<void> {
  try {
    const res = await fetch(MARK_ACTIVITY_READ_URL, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    if (!res.ok) return;
  } catch {
    return;
  }
  await store().refresh(true);
}

/** Re-read now (`force`) or unless a read was just made. */
export function requestBadgeRefresh(force = false): Promise<void> {
  return store().refresh(force);
}

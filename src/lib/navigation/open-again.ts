/**
 * "Open it again" (Dec 14, 2026 repair; SPEC.md part A, "The tap").
 *
 * A notice opens `/orgs/<handle>?event=<id>`, and an event can have up to 3
 * updates, so the second one's notice often names the address Vibe is
 * already on. Nothing moves then: the service worker only brings the window
 * forward (`public/sw.js` openInApp), the store apps skip a link to where
 * they are (`NativeBridge.tsx` openPath), and a link to the same address on
 * a computer (Otto's panel) is a soft navigation that changes no search
 * param. So each of them says so here, and the page that holds the event
 * (`useOpenLinkedEvent`) opens it again, while an event already open reads
 * its updates again (`EventUpdatesBlock`).
 *
 * Three ways in, one listener:
 * - the worker posts `{ type: "OPEN_AGAIN", url }` to the window it focuses;
 * - the store apps dispatch `OPEN_AGAIN_EVENT` on `window` (`announceOpenAgain`);
 * - a plain click on a link to the address already on screen.
 *
 * No imports: node's test runner loads it bare (open-again.test.ts).
 */

/** The `window` event the store apps' bridge dispatches; `detail` is the address. */
export const OPEN_AGAIN_EVENT = "vibe:open-again";
/** The service worker's message type (public/sw.js has a hand copy). */
export const OPEN_AGAIN_MESSAGE = "OPEN_AGAIN";

/** The address in the worker's message, or null for any other message. */
export function openAgainUrl(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  return d.type === OPEN_AGAIN_MESSAGE && typeof d.url === "string" ? d.url : null;
}

/** The page's address without its hash, or null when it can't be read. */
function addressOf(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    return u.origin + u.pathname + u.search;
  } catch {
    return null;
  }
}

/** Whether `target` is the page `current` already shows (a hash doesn't count). */
export function sameAddress(target: string, current: string): boolean {
  const a = addressOf(target, current);
  return a !== null && a === addressOf(current, current);
}

/**
 * The `?event=` id (lower case) when `target` is the page `current` shows,
 * else null. What the listeners compare with the event they hold.
 */
export function eventAskedAgain(target: string, current: string): string | null {
  if (!sameAddress(target, current)) return null;
  const id = new URL(target, current).searchParams.get("event")?.trim().toLowerCase();
  return id || null;
}

/** The store apps' bridge: a link to the address already on screen. */
export function announceOpenAgain(url: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_AGAIN_EVENT, { detail: url }));
}

/** The anchor a plain, same-tab click lands on, or null. */
function plainLink(e: MouseEvent): HTMLAnchorElement | null {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!(a instanceof HTMLAnchorElement) || a.hasAttribute("download")) return null;
  return a.target && a.target !== "_self" ? null : a;
}

/**
 * Calls `fn` with the address each time something asks for the page already
 * on screen. A click is passed on a turn later, after the router has taken it.
 */
export function listenOpenAgain(fn: (url: string) => void): () => void {
  const onEvent = (e: Event) => {
    const url = (e as CustomEvent<unknown>).detail;
    if (typeof url === "string") fn(url);
  };
  const onWorker = (e: MessageEvent) => {
    const url = openAgainUrl(e.data);
    if (url) fn(url);
  };
  const onClick = (e: MouseEvent) => {
    const a = plainLink(e);
    if (a && sameAddress(a.href, window.location.href)) window.setTimeout(() => fn(a.href), 0);
  };
  const worker = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
  window.addEventListener(OPEN_AGAIN_EVENT, onEvent);
  worker?.addEventListener("message", onWorker);
  document.addEventListener("click", onClick, true);
  return () => {
    window.removeEventListener(OPEN_AGAIN_EVENT, onEvent);
    worker?.removeEventListener("message", onWorker);
    document.removeEventListener("click", onClick, true);
  };
}

"use client";

import { motion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import {
  createLinkedEventBoard,
  EVENT_NOT_LISTED,
  type LinkedSource,
  type ListReport,
  readEventParam,
} from "@/lib/calendar/calendar-key";
import { toast } from "@/lib/feedback/toast";
import { eventAskedAgain, listenOpenAgain } from "@/lib/navigation/open-again";
import { SPRING_SOFT } from "@/lib/motion/springs";

/**
 * The club page opened at one event (Oct 19, 2026, critique D13, decision
 * 13): `/orgs/<handle>?event=<id>` is where a calendar event opens until Vibe
 * has a real event page. The upcoming list and the past list each call
 * `useLinkedEvent` once their first read has answered; the one holding the
 * event scrolls it to the middle of the screen, moves focus to it and
 * flashes a coral ring around it, then opens it (`useOpenLinkedEvent`, Dec
 * 14, 2026: what a club sent about an event is read on the opened event, so
 * a notice has to land there). When neither list has it, a quiet toast
 * says "That event isn't listed anymore." A list that couldn't load says
 * `unknown`, and then nothing is said (it can't tell).
 *
 * The two lists are separate components, so they meet here, on one board
 * per page (`createLinkedEventBoard` in calendar-key.ts, where the rule is
 * tested). Only the first settled answer may toast: an officer's Cancel or
 * Delete later in the same visit takes the card out of the list, and that
 * must not replace their own result toast (Oct 19, 2026 repair).
 */

const board = createLinkedEventBoard();

/** The page's `?event=` id, or null. The lists pass it to the API as `include`. */
export function useLinkedEventParam(): string | null {
  return readEventParam(useSearchParams().get("event"));
}

/** The `data-` attribute the lists put on each event's wrapper. */
export const EVENT_ANCHOR_ATTR = "data-event-anchor";

/**
 * `ids`: the list's event ids once its first read answered, null while it
 * loads, or `"unknown"` when that read failed. Returns the linked id when
 * this list holds it (the list draws `<LinkedFlash />` on that one).
 */
export function useLinkedEvent(source: LinkedSource, ids: readonly string[] | "unknown" | null): string | null {
  const eventId = useLinkedEventParam();
  const holds = eventId !== null && Array.isArray(ids) && ids.includes(eventId);
  const report: ListReport | null = ids === null ? null : ids === "unknown" ? "unknown" : holds ? "found" : "missing";
  // Scrolled to once per link: a refresh after an RSVP doesn't move the page.
  const scrolledFor = useRef<string | null>(null);

  // This list is on the page for this link. Leaving takes its word back;
  // when both lists have left, the next visit starts over.
  useEffect(() => {
    if (!eventId) return;
    board.join(eventId, source);
    return () => board.leave(eventId, source);
  }, [eventId, source]);

  useEffect(() => {
    if (!eventId || !report) return;
    if (board.report(eventId, source, report)) {
      // Longer than an info toast's 2.4 s: the page just opened and the
      // student is still finding their place on it.
      toast({ message: EVENT_NOT_LISTED, tone: "info", durationMs: 4_500 });
    }
    if (report === "found" && scrolledFor.current !== eventId) {
      const el = document.querySelector<HTMLElement>(`[${EVENT_ANCHOR_ATTR}="${eventId}"]`);
      if (el) {
        scrolledFor.current = eventId;
        // At once, never smooth: the event opens over it, and a sheet that
        // locks the page mid-scroll would leave the row off screen under it.
        el.scrollIntoView({ block: "center", behavior: "auto" });
        // Keyboard and screen-reader users land on the event too.
        el.focus({ preventScroll: true });
        const stop = keepInView(el);
        return () => {
          // Cut short while still settling (React's dev double run, or the
          // list leaving): the next run may scroll and watch again.
          if (stop()) scrolledFor.current = null;
        };
      }
    }
  }, [eventId, report, source]);

  return holds ? eventId : null;
}

/** The mark a history entry carries once its linked event has opened. */
const OPENED_MARK = "vibeEventOpened";

/** Whether this history entry's link has opened its event already. */
export function linkAlreadyOpened(state: unknown, eventId: string): boolean {
  return typeof state === "object" && state !== null && (state as Record<string, unknown>)[OPENED_MARK] === eventId;
}

/** The entry's state with the mark added, everything else on it kept (Next's own keys too). */
export function markLinkOpened(state: unknown, eventId: string): Record<string, unknown> {
  return { ...(typeof state === "object" && state !== null ? state : {}), [OPENED_MARK]: eventId };
}

/** sessionStorage: the same mark, by the history entry's Navigation API key. */
export const OPENED_KEY_PREFIX = "vibe.eventOpened:";

/**
 * Where the "opened once" mark is kept. `history.state` alone isn't enough: a
 * router refresh (joining or following the club) writes the entry's state
 * again without it, and Back to the page would open the event again. So it is
 * kept by the entry's Navigation API key too, which a replace keeps and a new
 * entry doesn't share. Where there is no Navigation API, the state is all.
 */
export type OpenedMarks = {
  state: unknown;
  entryKey: string | null;
  storage: Pick<Storage, "getItem" | "setItem"> | null;
};

/** Whether this entry has opened `eventId` already, by either mark. */
export function linkOpenedIn(marks: OpenedMarks, eventId: string): boolean {
  if (linkAlreadyOpened(marks.state, eventId)) return true;
  if (!marks.entryKey || !marks.storage) return false;
  try {
    return marks.storage.getItem(OPENED_KEY_PREFIX + marks.entryKey) === eventId;
  } catch {
    return false;
  }
}

/** Keeps the mark by the entry's key, and returns the entry's state with it, for `replaceState`. */
export function rememberLinkOpened(marks: OpenedMarks, eventId: string): Record<string, unknown> {
  if (marks.entryKey && marks.storage) {
    try {
      marks.storage.setItem(OPENED_KEY_PREFIX + marks.entryKey, eventId);
    } catch {
      // Storage full or off: the state's mark still holds until a refresh.
    }
  }
  return markLinkOpened(marks.state, eventId);
}

/** This page's marks: the entry's state, its key, and the tab's sessionStorage. */
function pageMarks(): OpenedMarks {
  const nav = (window as unknown as { navigation?: { currentEntry?: { key?: unknown } | null } }).navigation;
  const key = nav?.currentEntry?.key;
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  return { state: window.history.state, entryKey: typeof key === "string" && key ? key : null, storage };
}

/** Anything that holds the page: the app's dialogs say aria-modal, and a vaul sheet on its way out is still a drawer. */
const MODAL_ON_SCREEN = '[aria-modal="true"], [data-vaul-drawer]';

/** How often, and how many times, to look for whatever is on screen to go (3 s in all). */
const WAIT_STEP_MS = 120;
const WAIT_TRIES = 25;

/**
 * Opens the linked event over its row, once per link (Dec 14, 2026). `heldId`
 * is what `useLinkedEvent` answered; `open` gets that id; `openedId` is the
 * event this list has open now, which `close` shuts first when a second link
 * arrives over it.
 *
 * ONCE. Closing it leaves the address at `?event=`, so a refresh of the list,
 * the row drawn again, or Back to this page from another one must not open it
 * a second time. The history entry carries a mark (`history.state`, and by
 * the entry's key in sessionStorage, which outlives a router refresh; the
 * address is untouched, since dropping `?event=` would move the tabs to
 * Posts). A notice tapped from another page is a new entry with no mark, so
 * it opens. The mark goes on before the sheet pushes its own Back entry.
 *
 * AGAIN. A notice for the address already on screen (a second update about
 * the same event) changes nothing the page can see, so the worker, the store
 * apps and a same-address link say so (src/lib/navigation/open-again.ts),
 * and the event opens again whatever the mark says. One already open stays
 * as it is (its updates read themselves again, EventUpdatesBlock).
 *
 * NEVER OVER ANOTHER LAYER. Two vaul sheets can't swap in one commit (they
 * share one body lock), and an officer may be typing in something. So it
 * waits for every modal to leave the page, and gives up after 3 s: the row is
 * still scrolled to and ringed.
 */
export function useOpenLinkedEvent({
  heldId,
  openedId,
  open,
  close,
}: {
  heldId: string | null;
  openedId: string | null;
  open: (id: string) => void;
  close: () => void;
}): void {
  const latest = useRef({ openedId, open, close });
  useEffect(() => {
    latest.current = { openedId, open, close };
  });
  // The event asked for again, until the run below takes it.
  const askedAgain = useRef<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!heldId) return;
    return listenOpenAgain((url) => {
      if (eventAskedAgain(url, window.location.href) !== heldId) return;
      askedAgain.current = heldId;
      setAgain((n) => n + 1);
    });
  }, [heldId]);
  useEffect(() => {
    if (!heldId) return;
    const forced = askedAgain.current === heldId;
    askedAgain.current = null;
    if (!forced && linkOpenedIn(pageMarks(), heldId)) return;
    let tries = 0;
    let timer = 0;
    const attempt = () => {
      const now = latest.current;
      const here = now.openedId === heldId;
      if (here || document.querySelector(MODAL_ON_SCREEN) === null) {
        window.history.replaceState(rememberLinkOpened(pageMarks(), heldId), "");
        if (!here) now.open(heldId);
        return;
      }
      // Another event's sheet from this list: it makes way, and this one opens on a later turn.
      if (now.openedId !== null) now.close();
      tries += 1;
      if (tries < WAIT_TRIES) timer = window.setTimeout(attempt, WAIT_STEP_MS);
    };
    timer = window.setTimeout(attempt, 0);
    return () => window.clearTimeout(timer);
  }, [heldId, again]);
}

/**
 * The linked event's row back on screen after its sheet closes: what drew
 * above it meanwhile (the officers' Up next) pushed it down, and iOS puts the
 * page back where it was when the sheet opened, a frame after it goes. Only
 * when the row is out of view, so it never moves a page that is fine.
 */
export function showLinkedRow(eventId: string): void {
  window.setTimeout(() => {
    const el = document.querySelector<HTMLElement>(`[${EVENT_ANCHOR_ATTR}="${CSS.escape(eventId)}"]`);
    // A "···" pick opened the next layer: the page stays where it is under it.
    if (!el || document.querySelector(MODAL_ON_SCREEN) !== null) return;
    const { top, bottom } = el.getBoundingClientRect();
    // The phone's tab bar covers the last ~100px.
    if (top < 0 || bottom > window.innerHeight - 100) el.scrollIntoView({ block: "center", behavior: "auto" });
  }, 60);
}

/** How long the page may still be settling after the first scroll. */
export const SETTLE_MS = 3_000;
/** A move smaller than this is no move (sub-pixel layout, a border). */
export const SHIFT_PX = 8;
/** What the person does that means they are scrolling themselves. */
const OWN_SCROLL_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** Did the anchor move on the page (not on the screen: a scroll isn't a move)? */
export function anchorShifted(before: number, after: number, threshold = SHIFT_PX): boolean {
  return Number.isFinite(before) && Number.isFinite(after) && Math.abs(after - before) > threshold;
}

/** The anchor's top on the page, whatever the scroll. */
function pageTop(el: HTMLElement): number {
  return el.getBoundingClientRect().top + window.scrollY;
}

/**
 * Keep the linked event centred while the page settles (Dec 10, 2026, walk
 * R25). A card that draws after the first scroll pushes the event down: the
 * officers' Up next waits for a second read and lands ~260 px tall above the
 * tabs, so a notice's event ended up below the fold. For SETTLE_MS the page's
 * size is watched; when the event has moved on the page, it is centred again
 * at once (no smooth: it is a correction). The person's own scroll, tap or
 * key ends the watch, so the page never fights them. Returns the cleanup,
 * which says whether it was still watching.
 *
 * `place` puts the anchor back; the default centres it (a linked event). The
 * club page's tab bar uses it too (OrgContent.tsx, Dec 10, 2026, re-walk N9),
 * putting the tabs back at the top of the screen.
 */
export function keepInView(
  el: HTMLElement,
  place: () => void = () => el.scrollIntoView({ block: "center", behavior: "auto" }),
): () => boolean {
  if (typeof ResizeObserver !== "function") return () => false;
  let top = pageTop(el);
  let done = false;
  const observer = new ResizeObserver(() => {
    if (done || !el.isConnected) return;
    const now = pageTop(el);
    if (!anchorShifted(top, now)) return;
    top = now;
    place();
  });
  const stop = (): boolean => {
    if (done) return false;
    done = true;
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of OWN_SCROLL_EVENTS) window.removeEventListener(type, stop);
    return true;
  };
  const timer = window.setTimeout(stop, SETTLE_MS);
  observer.observe(document.body);
  for (const type of OWN_SCROLL_EVENTS) window.addEventListener(type, stop, { passive: true });
  return stop;
}

/**
 * The linked card's focus mark (Oct 19, 2026 repair, WCAG 2.4.7). The card's
 * wrapper takes focus when the page opens at it, and the flash below fades
 * after 1.8 s, so a coral outline stays for as long as the wrapper itself
 * has focus. `:focus`, not `:focus-visible`: the wrapper is only ever focused
 * by this page (tabIndex -1), and after a mouse click on a calendar chip a
 * browser would not count the move as visible. It goes when focus moves on.
 * Each wrapper sets its own `borderRadius`, which the outline follows.
 */
export function LinkedFocusStyle() {
  return (
    <style>{`[${EVENT_ANCHOR_ATTR}]:focus{outline:2px solid var(--coral);outline-offset:3px}`}</style>
  );
}

/**
 * A coral ring that fades in around the linked event, holds, and fades out.
 * Opacity only, on the app's soft spring (src/lib/motion); with reduced
 * motion on, MotionRoot turns it into a plain fade. Put it inside a
 * `position: relative` wrapper.
 */
export function LinkedFlash({ radius = 16, inset = -4 }: { radius?: number; inset?: number | string }) {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setOn(false), 1800);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <motion.span
      aria-hidden
      initial={{ opacity: 0 }}
      animate={{ opacity: on ? 1 : 0 }}
      transition={SPRING_SOFT}
      style={{
        position: "absolute",
        inset,
        borderRadius: radius + 4,
        border: "2px solid var(--coral)",
        boxShadow: "0 0 0 4px rgba(255,92,53,0.18), 0 0 18px rgba(255,92,53,0.35)",
        pointerEvents: "none",
        zIndex: 1,
      }}
    />
  );
}

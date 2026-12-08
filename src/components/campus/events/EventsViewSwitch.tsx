"use client";

/**
 * The Events tab's two-way switch, "For you | All events · N" (direction E,
 * Dec 8 2026). Plan: handoffs/2026-12-08-events-for-you/PLAN.md §4.
 *
 * A tablist of two 44px halves. Each tab names the one panel the caller
 * draws under it (`#events-view`, which takes aria-labelledby = the picked
 * tab's id). Roving focus: only the picked tab is in the Tab order; the
 * arrow keys, Home and End move to the other tab and pick it.
 *
 * N is the one count All events shows (buildAllEvents' total), so the
 * switch, the strip and the end button agree. While N isn't known yet the
 * " · N" part isn't drawn.
 */
import { useRef, type KeyboardEvent } from "react";

import { EVENTS_COPY } from "./events-copy";

import "./events-tab.css";

export type EventsView = "for-you" | "all";
export type EventsLayout = "phone" | "desktop";

/** The panel both tabs control. The caller gives its view wrapper this id. */
export const EVENTS_VIEW_PANEL_ID = "events-view";

/** Each tab's id, for the panel's aria-labelledby. */
export const EVENTS_TAB_IDS: Readonly<Record<EventsView, string>> = {
  "for-you": "events-tab-for-you",
  all: "events-tab-all",
};

const ORDER: readonly EventsView[] = ["for-you", "all"];

/** " · 12" (the part after "All events"), from the one copy function. */
function countSuffix(n: number): string {
  const base = EVENTS_COPY.allEvents(null);
  const full = EVENTS_COPY.allEvents(n);
  return full.startsWith(base) ? full.slice(base.length) : ` · ${n}`;
}

export function EventsViewSwitch({
  value,
  onChange,
  allCount,
  lastShort,
  layout,
}: {
  value: EventsView;
  onChange: (next: EventsView) => void;
  /** All events' N; null hides " · N". */
  allCount: number | null;
  /** The strip's last day, short ("Mon 14"), for the tablist's label. */
  lastShort: string;
  layout: EventsLayout;
}) {
  const tabRefs = useRef<Record<EventsView, HTMLButtonElement | null>>({ "for-you": null, all: null });

  const pick = (next: EventsView, focus: boolean) => {
    if (focus) tabRefs.current[next]?.focus();
    // Picking the tab that's already on changes nothing.
    if (next !== value) onChange(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = ORDER.indexOf(value);
    let next: EventsView | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = ORDER[(at + 1) % ORDER.length];
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = ORDER[(at - 1 + ORDER.length) % ORDER.length];
    else if (e.key === "Home") next = ORDER[0];
    else if (e.key === "End") next = ORDER[ORDER.length - 1];
    if (next === null) return;
    e.preventDefault();
    pick(next, true);
  };

  return (
    <div
      role="tablist"
      aria-orientation="horizontal"
      aria-label={EVENTS_COPY.switchLabel(lastShort)}
      className={`ev-switch ev--${layout}`}
    >
      {ORDER.map((key) => {
        const on = key === value;
        return (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[key] = el;
            }}
            type="button"
            role="tab"
            id={EVENTS_TAB_IDS[key]}
            aria-selected={on}
            aria-controls={EVENTS_VIEW_PANEL_ID}
            tabIndex={on ? 0 : -1}
            className="ev-switch-tab vibe-press"
            onClick={() => pick(key, false)}
            onKeyDown={onKeyDown}
          >
            {key === "for-you" ? EVENTS_COPY.forYou : EVENTS_COPY.allEvents(null)}
            {key === "all" && allCount !== null ? <span className="ev-switch-n">{countSuffix(allCount)}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

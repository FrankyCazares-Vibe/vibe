"use client";

/**
 * All events' day strip: "Today · 4 on", "Wed 9 · 12 on", …, "Later · 3 on"
 * (direction E, Dec 8 2026). Plan: handoffs/2026-12-08-events-for-you/
 * PLAN.md §4 (DayStrip) and §4d.
 *
 * One row that scrolls sideways, 52px at most. Each chip is a 44px button
 * around a 36px pill; the picked one is pressed. A day with nothing on is
 * muted but still tappable (the day shows "Nothing on … yet.").
 *
 * The counts come straight from buildAllEvents' chips, the one count the
 * switch's N and the day line also read.
 *
 * Bringing the picked chip into view sets the strip's own scrollLeft. Never
 * scrollIntoView: that also scrolls the window when the strip is off
 * screen, and the page must not move.
 */
import { useEffect, useRef } from "react";

import type { DayChip } from "./all-events-view";
import { EVENTS_COPY } from "./events-copy";

import "./events-tab.css";

/** Room left beside a chip brought into view, so its edge isn't flush. */
const EDGE_ROOM = 16;

export function DayStrip({
  days,
  selected,
  onSelect,
}: {
  days: readonly DayChip[];
  /** The picked chip's key. */
  selected: string;
  onSelect: (key: string) => void;
}) {
  const stripRef = useRef<HTMLDivElement | null>(null);
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // On mount and whenever the pick changes (a tap, a deep link to day 5),
  // scroll the strip, and only the strip, so the picked chip is in view.
  useEffect(() => {
    const strip = stripRef.current;
    const chip = chipRefs.current.get(selected);
    if (!strip || !chip) return;
    const box = strip.getBoundingClientRect();
    const at = chip.getBoundingClientRect();
    if (at.left < box.left) {
      strip.scrollLeft -= box.left - at.left + EDGE_ROOM;
    } else if (at.right > box.right) {
      strip.scrollLeft += at.right - box.right + EDGE_ROOM;
    }
  }, [selected]);

  return (
    <div ref={stripRef} role="group" className="ev-strip vibe-no-scrollbar">
      {days.map((day) => {
        const on = day.key === selected;
        return (
          <button
            key={day.key}
            ref={(el) => {
              if (el) chipRefs.current.set(day.key, el);
              else chipRefs.current.delete(day.key);
            }}
            type="button"
            aria-pressed={on}
            aria-label={EVENTS_COPY.stripDaySpoken(day.short, day.long, day.count)}
            data-empty={day.count === 0 ? "true" : undefined}
            className="ev-strip-chip vibe-press"
            onClick={() => {
              // The chip that's already picked changes nothing.
              if (!on) onSelect(day.key);
            }}
          >
            <span className="ev-strip-pill">{EVENTS_COPY.stripDay(day.short, day.count)}</span>
          </button>
        );
      })}
    </div>
  );
}

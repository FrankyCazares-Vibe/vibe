"use client";

/**
 * The Clubs tab's two-way switch, "For you | All clubs · N" (direction D,
 * Dec 8 2026). The same markup, roles, keys and look as the Events tab's
 * EventsViewSwitch: it draws the `.ev-switch` rules from events-tab.css
 * unchanged, so the two tabs' switches can't drift apart. Only the ids,
 * the words and the focus ring (clubs-tab.css, ink like the button set) are
 * this tab's own.
 *
 * A tablist of two 44px halves. Each tab names the one panel the caller
 * draws under it (`#clubs-view`, aria-labelledby = the picked tab's id).
 * Roving focus: only the picked tab is in the Tab order; the arrow keys,
 * Home and End move to the other tab and pick it.
 *
 * N is the campus directory's count; while it isn't known yet the " · N"
 * part isn't drawn.
 */
import { useRef, type KeyboardEvent } from "react";

import { CLUBS_COPY } from "./clubs-copy";

import "../events/events-tab.css";
import "./clubs-tab.css";

export type ClubsView = "for-you" | "all";
export type ClubsLayout = "phone" | "desktop";

/** The panel both tabs control. The caller gives its view wrapper this id. */
export const CLUBS_VIEW_PANEL_ID = "clubs-view";

/** Each tab's id, for the panel's aria-labelledby (and focus after the end button). */
export const CLUBS_TAB_IDS: Readonly<Record<ClubsView, string>> = {
  "for-you": "clubs-tab-for-you",
  all: "clubs-tab-all",
};

const ORDER: readonly ClubsView[] = ["for-you", "all"];

/** " · 20" (the part after "All clubs"), from the one copy function. */
function countSuffix(n: number): string {
  const base = CLUBS_COPY.allClubs(null);
  const full = CLUBS_COPY.allClubs(n);
  return full.startsWith(base) ? full.slice(base.length) : ` · ${n}`;
}

export function ClubsViewSwitch({
  value,
  onChange,
  allCount,
  layout,
}: {
  value: ClubsView;
  onChange: (next: ClubsView) => void;
  /** The directory's N; null hides " · N". */
  allCount: number | null;
  layout: ClubsLayout;
}) {
  const tabRefs = useRef<Record<ClubsView, HTMLButtonElement | null>>({ "for-you": null, all: null });

  const pick = (next: ClubsView, focus: boolean) => {
    if (focus) tabRefs.current[next]?.focus();
    // Picking the tab that's already on changes nothing.
    if (next !== value) onChange(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = ORDER.indexOf(value);
    let next: ClubsView | null = null;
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
      aria-label={CLUBS_COPY.switchLabel}
      className={`ev-switch ev--${layout} cl-switch`}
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
            id={CLUBS_TAB_IDS[key]}
            aria-selected={on}
            aria-controls={CLUBS_VIEW_PANEL_ID}
            tabIndex={on ? 0 : -1}
            className="ev-switch-tab vibe-press"
            onClick={() => pick(key, false)}
            onKeyDown={onKeyDown}
          >
            {key === "for-you" ? CLUBS_COPY.forYou : CLUBS_COPY.allClubs(null)}
            {key === "all" && allCount !== null ? <span className="ev-switch-n">{countSuffix(allCount)}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

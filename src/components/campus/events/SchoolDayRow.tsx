"use client";

/**
 * One school row in "All events" (Events tab, direction E, Dec 8 2026), as
 * board A1 draws it: the time column (every folded start, stacked, or "All
 * day"), the title, a sub line ("3 times Tue · Campus Center", or the host
 * when there's no place) and the out arrow. Plan:
 * handoffs/2026-12-08-events-for-you/PLAN.md §4.
 *
 * The row is its own link to the event's calendar page, https only (the one
 * check in TonightBits' schoolHref), in a new tab, and its label says so.
 * With no https page it's plain text, never a link to nowhere. Starts only:
 * no row prints an end, so a game never shows one.
 *
 * Wrapped in a QuietBoundary, so one bad row hides itself and the day's
 * other rows stay.
 */
import type { ReactElement } from "react";

import { QuietBoundary } from "../tonight/QuietBoundary";
import { IconOut, MatchupTitle, schoolHref } from "../tonight/TonightBits";
import { foldLineOf, type DayChip, type DayRow } from "./all-events-view";

import "./events-tab.css";

/**
 * The time column's word for an all-day row (board A1). Not in events-copy
 * yet (that file belongs to another batch): move it there in the next pass
 * over the copy file. AllEventsView reads it from here for club rows too.
 */
export const ALL_DAY_WORD = "All day";

export type SchoolDayRowProps = {
  row: Extract<DayRow, { kind: "school" }>;
  /** The chip the row sits on: the fold line says "today" only when it IS today. */
  day: DayChip;
  /** The campus clock. Unused by the row today; kept so callers pass the same props as the plan. */
  now?: number;
};

/** `quiet`: hidden from screen readers because the link's own label already says it all. */
function RowBody({ row, day, quiet }: { row: SchoolDayRowProps["row"]; day: DayChip; quiet: boolean }): ReactElement {
  const fold = foldLineOf(row, day);
  const where = row.place ?? row.ev.host;
  const sub = [fold, where].filter((p): p is string => typeof p === "string" && p.trim() !== "").join(" · ");
  return (
    <>
      <span className="ev-row-time ev-school-times" aria-hidden={quiet || undefined}>
        {row.allDay ? (
          <span>{ALL_DAY_WORD}</span>
        ) : (
          row.times.map((t, i) => <span key={`${i}-${t}`}>{t}</span>)
        )}
      </span>
      <span className="ev-row-text" aria-hidden={quiet || undefined}>
        <span className="ev-row-title">
          <MatchupTitle ev={row.ev} />
        </span>
        {sub ? <span className="ev-row-meta">{sub}</span> : null}
      </span>
    </>
  );
}

function SchoolDayRowInner({ row, day }: SchoolDayRowProps): ReactElement {
  const href = schoolHref(row.ev, row.source ? [row.source] : []);
  if (!href) {
    // No page and no calendar (never expected: every source has one): plain
    // text that a screen reader reads as it is.
    return (
      <div className="ev-school">
        <RowBody row={row} day={day} quiet={false} />
      </div>
    );
  }
  // row.spoken already ends with "Opens its calendar page in a new tab."
  // whenever the row links (the model makes the same https check).
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="ev-school vibe-press"
      aria-label={row.spoken}
    >
      <RowBody row={row} day={day} quiet />
      <IconOut size={14} />
    </a>
  );
}

/** A school row of one day, or one row of "Later" (school rows never land there). */
export function SchoolDayRow(props: SchoolDayRowProps): ReactElement {
  return (
    <QuietBoundary name="school-row">
      <SchoolDayRowInner {...props} />
    </QuietBoundary>
  );
}

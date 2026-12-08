"use client";

/**
 * "All events" (Events tab, direction E, Dec 8 2026): round 1's layout A.
 * The day strip, then one day at a time: the heading ("Today." /
 * "Wednesday."), the filter chips on its right, the sub line ("Nothing on
 * today, so here's Wed." when the view moved on, then "Wednesday, Dec 9 ·
 * 4 on"), then that day's rows in time order, all-day first. The "Later"
 * chip lists its rows under small date sub-heads. Plan:
 * handoffs/2026-12-08-events-for-you/PLAN.md §4.
 *
 * EVERY NUMBER IS THE MODEL'S. The strip, the day line and the switch's
 * "· N" all read `buildAllEvents`, so nothing here counts anything.
 *
 * CLUB ROWS ARE THE CALLER'S. EventCard owns RSVP, the sheet, the officer
 * menu and the `#event-<id>` anchor, and this file may not import it at
 * runtime, so the phone and the desktop hand in `renderClub`.
 *
 * THE CHIPS NEVER LEAVE. With nothing at all to show (`model.total === 0`),
 * `emptyNode` replaces the strip and the list, but the chips stay above it,
 * so a student on "School" in an empty week can always get back to All.
 */
import type { ReactElement, ReactNode } from "react";

import type { CampusEvent } from "@/app/campus/campus-home";
import { Reveal } from "@/lib/motion/Reveal";

import { campusDay, campusLongDay } from "../tonight/campus-time";
import { EventFilterChips } from "../tonight/EventFilterChips";
import type { TonightFilter } from "../tonight/types";
import {
  shortWeekdayOf,
  spanOf,
  type AllEventsModel,
  type DayChip,
  type DayRow,
} from "./all-events-view";
import { DayStrip } from "./DayStrip";
import { EVENTS_COPY } from "./events-copy";
import { ALL_DAY_WORD, SchoolDayRow } from "./SchoolDayRow";

import "./events-tab.css";

/**
 * How a club event is drawn: EventCard with a row variant. "slot" (here)
 * gets the time column's word; "pick" (For you) gets the reason line.
 */
export type RenderClub = (
  ev: CampusEvent,
  variant: "pick" | "slot",
  reason: string | null,
  time?: string,
) => ReactNode;

export type AllEventsViewProps = {
  model: AllEventsModel;
  /** The shown chip's key (the hook already falls back to the opening day). */
  selected: string;
  onSelect: (key: string) => void;
  /** True only while "Nothing on today, so here's Wed." is still true (use-events-tab decides). */
  moved: boolean;
  filter: TonightFilter;
  onFilter: (next: TonightFilter) => void;
  /** The chips show only while the school part is on. */
  showChips: boolean;
  renderClub: RenderClub;
  layout: "phone" | "desktop";
  /** What shows when nothing at all is on (today's empty copy, by filter and visiting). */
  emptyNode: ReactNode;
};

/** Rows past the first screenful mount still (no rise), as the old grids did. */
const STILL_FROM = 8;

/** "Today." / "Wednesday." / "Later." */
function headingOf(day: DayChip): string {
  if (day.kind === "later") return EVENTS_COPY.later;
  return `${day.isToday ? EVENTS_COPY.today : day.weekday}.`;
}

function RowItem({
  row,
  day,
  index,
  renderClub,
}: {
  row: DayRow;
  day: DayChip;
  index: number;
  renderClub: RenderClub;
}): ReactElement {
  return (
    <li>
      <Reveal delayIndex={index} still={index >= STILL_FROM}>
        {row.kind === "club" ? (
          renderClub(row.ev, "slot", null, row.allDay ? ALL_DAY_WORD : row.time)
        ) : (
          <SchoolDayRow row={row} day={day} />
        )}
      </Reveal>
    </li>
  );
}

/** "Later" rows grouped by campus date, in the model's order (it already sorts by date). */
type LaterGroup = { key: string; label: string; rows: DayRow[]; /** The first row's place in the whole list (Reveal's stagger). */ from: number };

function laterGroups(rows: readonly DayRow[]): LaterGroup[] {
  const groups: LaterGroup[] = [];
  let seen = 0;
  for (const row of rows) {
    const start = spanOf(row.ev.starts_at, row.ev.ends_at)?.start;
    if (start === undefined) continue;
    const key = campusDay(start).key;
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, label: campusLongDay(start), rows: [row], from: seen });
    seen++;
  }
  return groups;
}

function DayList({
  day,
  rows,
  renderClub,
}: {
  day: DayChip;
  rows: readonly DayRow[];
  renderClub: RenderClub;
}): ReactElement {
  if (rows.length === 0) return <p className="ev-empty-day">{EVENTS_COPY.emptyDay(day.weekday)}</p>;
  if (day.kind === "later") {
    return (
      <>
        {laterGroups(rows).map((group) => (
          <div key={group.key}>
            <h3 className="ev-later-h">{group.label}</h3>
            <ul className="ev-list">
              {group.rows.map((row, i) => (
                <RowItem key={row.key} row={row} day={day} index={group.from + i} renderClub={renderClub} />
              ))}
            </ul>
          </div>
        ))}
      </>
    );
  }
  return (
    <ul className="ev-list">
      {rows.map((row, i) => (
        <RowItem key={row.key} row={row} day={day} index={i} renderClub={renderClub} />
      ))}
    </ul>
  );
}

export function AllEventsView({
  model,
  selected,
  onSelect,
  moved,
  filter,
  onFilter,
  showChips,
  renderClub,
  layout,
  emptyNode,
}: AllEventsViewProps): ReactElement {
  const rootClass = layout === "desktop" ? "ev--desktop" : "ev--phone";
  const chips = showChips ? <EventFilterChips value={filter} onChange={onFilter} /> : null;

  if (model.total === 0) {
    // The same slots as the main return below (strip, then the head with the
    // heading before the chips), with nulls where the strip and the heading
    // sit. So when the count crosses 0 React keeps the chips mounted, and
    // the chip that had keyboard or screen-reader focus keeps it.
    return (
      <div className={rootClass}>
        {null}
        {chips ? (
          <div className="ev-day-head">
            {null}
            {chips}
          </div>
        ) : null}
        {emptyNode}
      </div>
    );
  }

  // The hook already falls back to the opening day; this only guards a
  // key that vanished between its render and this one.
  const day = model.days.find((d) => d.key === selected) ?? model.days[0];
  const rows = model.rows[day.key] ?? [];

  return (
    <div className={rootClass}>
      <DayStrip days={model.days} selected={day.key} onSelect={onSelect} />
      <div className="ev-day-head">
        <h2 className="ev-day-h">{headingOf(day)}</h2>
        {chips}
      </div>
      {/* Polite, so a new day or a new chip reads its count out once. */}
      <p className="ev-day-line" aria-live="polite">
        {moved ? <span>{EVENTS_COPY.movedDay(shortWeekdayOf(day))} </span> : null}
        <span>{EVENTS_COPY.dayLine(day.dateLabel, day.count)}</span>
      </p>
      <DayList key={day.key} day={day} rows={rows} renderClub={renderClub} />
    </div>
  );
}

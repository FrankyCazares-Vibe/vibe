/**
 * "All events" (Events tab, direction E, Dec 8 2026): the pure rules behind
 * the day strip, the "All events · N" count, the day line and the end
 * button. Plan: handoffs/2026-12-08-events-for-you/PLAN.md §3b.
 *
 * ONE COUNT. The strip chips, N, the day line and the end button all read
 * `buildAllEvents`, so they can't drift apart. Everything counts occurrences
 * (a folded "3 times Tue" counts 3) and everything follows the active chip.
 *
 * DAYS FROM WALL TIME. Buckets are campus calendar days from campus-time
 * (never 24 h steps), so Nov 1 2026 (25 h) and Mar 14 2027 (23 h) are one
 * chip each.
 *
 * ONE BUCKET PER EVENT. Its start day, or today for an event already on
 * since before today. An event over 12 h, or one that began before its day,
 * is an all-day row at the top of that day. Club events after day 8 go to
 * "Later", so no club event lives only in For you.
 *
 * NEVER BY POPULARITY. `going_count` is never read here.
 *
 * PURE: type imports plus campus-time, tonight-view and events-copy, so
 * node:test loads it as is. No React.
 */
import type { CampusEvent } from "@/app/campus/campus-home";
import type { SchoolEvent, SchoolSource } from "@/lib/school-events/types";

import {
  addCampusDays,
  campusClock,
  campusDay,
  campusLongDay,
  campusShortDay,
  type CampusDay,
} from "../tonight/campus-time";
import { TONIGHT_COPY } from "../tonight/tonight-view";
import type { TonightFilter } from "../tonight/types";
import { EVENTS_COPY } from "./events-copy";

// ── Types ─────────────────────────────────────────────────────────────────

/** One chip of the strip: a campus day, or the one "Later" chip after day 8. */
export type DayChip = {
  key: string;
  kind: "day" | "later";
  /** The chip's face: "Today", "Tue 8", "Later". */
  short: string;
  /** Read aloud: "Today, Tuesday, Dec 8", "Wednesday, Dec 9", "Later". */
  long: string;
  /** The day line's date: "Tuesday, Dec 8". */
  dateLabel: string;
  /** The full weekday for the h2 and the empty line: "Tuesday". */
  weekday: string;
  isToday: boolean;
  /** Bounds in ms, end exclusive. The Later chip runs from day 8's end to Infinity. */
  start: number;
  end: number;
  /** Occurrences on this chip under the active filter (a fold of 3 counts 3). */
  count: number;
};

export type DayRow =
  | {
      kind: "club";
      key: string;
      ev: CampusEvent;
      allDay: boolean;
      /** The start's campus clock ("7:00 PM"). An all-day row prints the all-day word instead. */
      time: string;
    }
  | {
      kind: "school";
      key: string;
      /** The first occurrence: its link and its source. */
      ev: SchoolEvent;
      source: SchoolSource | null;
      allDay: boolean;
      /** Every occurrence's start clock, in time order. */
      times: string[];
      /** Occurrences folded into this row. */
      count: number;
      /** The place, only when every folded occurrence shares it; else null (print the host). */
      place: string | null;
      spoken: string;
    };

export type AllEventsModel = {
  days: DayChip[];
  /** Rows per chip key ("later" included when it has rows). */
  rows: Record<string, DayRow[]>;
  /** The sum of every chip's count: the "· N" on the switch and the end button. */
  total: number;
  /** The last day chip's face ("Mon 14"): what the switch's label reads. */
  lastShort: string;
};

// ── Constants and small helpers ───────────────────────────────────────────

const HOUR_MS = 3_600_000;
/** A twin of tonight-view's LONG_EVENT_MS (private there): strictly over this is an all-day row. */
export const LONG_EVENT_MS = 12 * HOUR_MS;
/** A twin of tonight-view's DEFAULT_LENGTH_MS: a missing or bad end means two hours. */
const DEFAULT_LENGTH_MS = 2 * HOUR_MS;
/** Today plus 7 more: the school feed reaches now + 8 days, so these 8 are always complete. */
export const STRIP_DAY_COUNT = 8;
/** The key of the one chip after the 8 days. */
export const LATER_KEY = "later";
/**
 * The fold line's word for the day it is on today ("3 times today"),
 * derived from the copy file so every word lives in events-copy.
 */
const TODAY_WORD = EVENTS_COPY.today.toLowerCase();

/**
 * Start and end in ms; null when the start doesn't parse. A twin of
 * tonight-view's private `spanOf` (same rule): an end that is missing,
 * unparseable or not after the start becomes start + 2 h.
 */
export function spanOf(
  startsAt: string | null | undefined,
  endsAt: string | null | undefined,
): { start: number; end: number } | null {
  const start = typeof startsAt === "string" ? Date.parse(startsAt) : Number.NaN;
  if (!Number.isFinite(start)) return null;
  const parsedEnd = typeof endsAt === "string" ? Date.parse(endsAt) : Number.NaN;
  const end = Number.isFinite(parsedEnd) && parsedEnd > start ? parsedEnd : start + DEFAULT_LENGTH_MS;
  return { start, end };
}

/** Code-unit order, a twin of tonight-view's: the same answer on every device. */
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** "a", "a and b", "a, b and c". */
function joinAnd(list: readonly string[]): string {
  if (list.length <= 1) return list[0] ?? "";
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** True for an https URL (the same check TonightBits' schoolHref makes before linking). */
function isHttps(href: string | null | undefined): boolean {
  if (typeof href !== "string" || href === "") return false;
  try {
    return new URL(href).protocol === "https:";
  } catch {
    return false;
  }
}

// ── Days and buckets ──────────────────────────────────────────────────────

/** Today plus the next 7 campus days, by wall date (never 24 h steps). */
export function stripDays(now: number): CampusDay[] {
  const today = campusDay(now);
  const out: CampusDay[] = [today];
  for (let i = 1; i < STRIP_DAY_COUNT; i++) out.push(addCampusDays(today, i));
  return out;
}

/**
 * Which chip an event sits on: its start day's key; today's key when it
 * began before today and is still on; "later" after the last day; null when
 * the times don't parse or it has ended (end exclusive, like isLive).
 */
export function bucketOf(start: number, end: number, days: readonly CampusDay[], now: number): string | null {
  if (!Number.isFinite(start) || !Number.isFinite(end) || days.length === 0) return null;
  if (end <= now) return null;
  const today = days[0];
  if (start < today.start) return today.key;
  for (const d of days) {
    if (start >= d.start && start < d.end) return d.key;
  }
  return start >= days[days.length - 1].end ? LATER_KEY : null;
}

/**
 * THE keep rule for a club event: its start parses and its end (spanOf's
 * rule) is after now. All events and For you both use it, so For you never
 * shows a row All events has no chip for.
 */
export function clubKept(ev: CampusEvent, now: number): boolean {
  const span = spanOf(ev.starts_at, ev.ends_at);
  return span !== null && span.end > now;
}

/** An all-day row on `day`: strictly over 12 h (tonight-view's untilTail edge), or begun before the day. */
export function isAllDayOn(start: number, end: number, day: { start: number }): boolean {
  return end - start > LONG_EVENT_MS || start < day.start;
}

/**
 * The chip a school row sits on, by the same rule as clubs minus "later":
 * its start day, or today when it began before today and is still on (a
 * 10 PM to 1 AM row at 12:30 AM). Ended rows and rows after day 8 are out.
 */
export function schoolInWindow(ev: SchoolEvent, now: number, days: readonly CampusDay[]): string | null {
  const span = spanOf(ev.starts_at, ev.ends_at);
  if (!span) return null;
  const key = bucketOf(span.start, span.end, days, now);
  return key === LATER_KEY ? null : key;
}

// ── Words a row needs from its chip ───────────────────────────────────────

/** "Tue" for a day chip ("here's Wed." in the moved line); the Later chip's own word otherwise. */
export function shortWeekdayOf(day: DayChip): string {
  if (day.kind === "later") return EVENTS_COPY.laterChip;
  return campusShortDay(day.start).split(" ")[0] ?? "";
}

/** The fold line's day: "today" only when the chip IS today, else "Tue". */
export function foldDayWord(day: DayChip): string {
  return day.isToday ? TODAY_WORD : shortWeekdayOf(day);
}

/** "3 times Tue" / "3 times today" for a folded school row; null for one occurrence or a club row. */
export function foldLineOf(row: DayRow, day: DayChip): string | null {
  if (row.kind !== "school" || row.count <= 1) return null;
  return EVENTS_COPY.foldLine(row.count, foldDayWord(day));
}

// ── Folding school repeats ────────────────────────────────────────────────

type SchoolSpan = { ev: SchoolEvent; start: number; end: number };

/**
 * One day's school events, with the same exact title (and the same all-day
 * state), folded into one row at the first time. `times` holds every start,
 * `count` the occurrences. The place prints only when every occurrence
 * shares it. The first occurrence gives the link and the source. Rows whose
 * start doesn't parse are skipped. The result is in `orderDay` order.
 */
export function foldSchoolRepeats(
  events: readonly SchoolEvent[],
  day: DayChip,
  sources: readonly SchoolSource[] = [],
): DayRow[] {
  const spans: SchoolSpan[] = [];
  for (const ev of events) {
    const span = spanOf(ev.starts_at, ev.ends_at);
    if (span) spans.push({ ev, ...span });
  }
  spans.sort((a, b) => a.start - b.start || compareText(a.ev.title, b.ev.title) || compareText(a.ev.id, b.ev.id));
  const groups = new Map<string, SchoolSpan[]>();
  for (const s of spans) {
    const allDay = isAllDayOn(s.start, s.end, day);
    const k = `${allDay ? 1 : 0}\u0000${s.ev.title}`;
    const g = groups.get(k);
    if (g) g.push(s);
    else groups.set(k, [s]);
  }
  const out: DayRow[] = [];
  for (const group of groups.values()) out.push(schoolRowOf(group, day, sources));
  return orderDay(out);
}

function schoolRowOf(group: SchoolSpan[], day: DayChip, sources: readonly SchoolSource[]): DayRow {
  const first = group[0];
  const ev = first.ev;
  const allDay = isAllDayOn(first.start, first.end, day);
  const times = group.map((s) => campusClock(s.start));
  const count = group.length;
  const places = new Set(group.map((s) => (s.ev.location ?? "").trim()));
  const only = places.size === 1 ? [...places][0] : "";
  const place = only !== "" ? only : null;
  const source = sources.find((s) => s.key === ev.source) ?? null;
  const when = allDay
    ? null
    : count > 1
      ? `${EVENTS_COPY.foldLine(count, foldDayWord(day))}: ${joinAnd(times)}`
      : times[0];
  const said = [ev.title, when, count > 1 ? null : TONIGHT_COPY.schoolTag.toLowerCase(), place ?? ev.host]
    .filter((p): p is string => typeof p === "string" && p.trim() !== "")
    .join(", ");
  const linked = isHttps(ev.url) || isHttps(source?.calendar_url);
  const spoken = linked ? `${said}. ${TONIGHT_COPY.actionSchool}` : `${said}.`;
  return { kind: "school", key: `school:${ev.id}`, ev, source, allDay, times, count, place, spoken };
}

// ── Order ─────────────────────────────────────────────────────────────────

function rowStart(row: DayRow): number {
  return spanOf(row.ev.starts_at, row.ev.ends_at)?.start ?? Number.POSITIVE_INFINITY;
}

/** All-day first, then start, then title, then key. Never by a count (a test pins it). */
export function orderDay(rows: readonly DayRow[]): DayRow[] {
  return rows
    .map((row) => ({ row, start: rowStart(row) }))
    .sort(
      (a, b) =>
        Number(b.row.allDay) - Number(a.row.allDay) ||
        (a.start === b.start ? 0 : a.start < b.start ? -1 : 1) ||
        compareText(a.row.ev.title, b.row.ev.title) ||
        compareText(a.row.key, b.row.key),
    )
    .map((x) => x.row);
}

/** "Later" lists by date (the view draws a sub-head per date), then in orderDay order within a date. */
function orderLater(rows: readonly DayRow[]): DayRow[] {
  const byDate = new Map<string, DayRow[]>();
  const keyed = rows.map((row) => ({ row, date: campusDay(rowStart(row)).key }));
  keyed.sort((a, b) => compareText(a.date, b.date));
  for (const { row, date } of keyed) {
    const list = byDate.get(date);
    if (list) list.push(row);
    else byDate.set(date, [row]);
  }
  return [...byDate.values()].flatMap((list) => orderDay(list));
}

// ── The model ─────────────────────────────────────────────────────────────

function dayChipOf(d: CampusDay, isToday: boolean): DayChip {
  const longDay = campusLongDay(d.start);
  return {
    key: d.key,
    kind: "day",
    short: isToday ? EVENTS_COPY.today : campusShortDay(d.start),
    long: isToday ? `${EVENTS_COPY.today}, ${longDay}` : longDay,
    dateLabel: longDay,
    weekday: longDay.split(",")[0] ?? longDay,
    isToday,
    start: d.start,
    end: d.end,
    count: 0,
  };
}

function laterChipOf(after: number, count: number): DayChip {
  const word = EVENTS_COPY.laterChip;
  return {
    key: LATER_KEY,
    kind: "later",
    short: word,
    long: word,
    dateLabel: word,
    weekday: word,
    isToday: false,
    start: after,
    end: Number.POSITIVE_INFINITY,
    count,
  };
}

function occurrences(rows: readonly DayRow[]): number {
  let n = 0;
  for (const row of rows) n += row.kind === "school" ? row.count : 1;
  return n;
}

/**
 * The whole All events view for one filter: 8 day chips (plus "Later" only
 * when club events fall after day 8), each day's rows folded and ordered,
 * and one total. School rows only when `schoolOn`; with it off a "school"
 * filter reads as "all" (the hook forces "all" too), so club rows never
 * vanish behind a switched-off kind.
 */
export function buildAllEvents(input: {
  clubs: readonly CampusEvent[];
  school: readonly SchoolEvent[];
  sources: readonly SchoolSource[];
  schoolOn: boolean;
  filter: TonightFilter;
  now: number;
}): AllEventsModel {
  const { now, schoolOn } = input;
  const filter: TonightFilter = !schoolOn && input.filter === "school" ? "all" : input.filter;
  const cal = stripDays(now);
  const chips = cal.map((d, i) => dayChipOf(d, i === 0));
  const chipByKey = new Map(chips.map((c) => [c.key, c]));
  const rows: Record<string, DayRow[]> = {};
  for (const c of chips) rows[c.key] = [];
  const later: DayRow[] = [];

  if (filter !== "school") {
    for (const ev of input.clubs) {
      const span = spanOf(ev.starts_at, ev.ends_at);
      if (!span) continue;
      const key = bucketOf(span.start, span.end, cal, now);
      if (key === null) continue;
      const on = key === LATER_KEY ? campusDay(span.start) : chipByKey.get(key);
      if (!on) continue;
      const row: DayRow = {
        kind: "club",
        key: `club:${ev.id}`,
        ev,
        allDay: isAllDayOn(span.start, span.end, on),
        time: campusClock(span.start),
      };
      if (key === LATER_KEY) later.push(row);
      else rows[key].push(row);
    }
  }

  if (schoolOn && filter !== "clubs") {
    const perDay = new Map<string, SchoolEvent[]>();
    for (const ev of input.school) {
      const key = schoolInWindow(ev, now, cal);
      if (key === null) continue;
      const list = perDay.get(key);
      if (list) list.push(ev);
      else perDay.set(key, [ev]);
    }
    for (const [key, list] of perDay) {
      const chip = chipByKey.get(key);
      if (chip) rows[key].push(...foldSchoolRepeats(list, chip, input.sources));
    }
  }

  let total = 0;
  for (const c of chips) {
    rows[c.key] = orderDay(rows[c.key]);
    c.count = occurrences(rows[c.key]);
    total += c.count;
  }
  const days = [...chips];
  if (later.length > 0) {
    rows[LATER_KEY] = orderLater(later);
    days.push(laterChipOf(cal[cal.length - 1].end, later.length));
    total += later.length;
  }
  return { days, rows, total, lastShort: chips[chips.length - 1].short };
}

/**
 * Where the view opens: today when it has rows; else the first day chip
 * with rows (`moved: true`, for "Nothing on today, so here's Wed."); else
 * today, not moved. "Later" is never picked on open.
 */
export function openingDay(model: AllEventsModel, todayKey?: string): { key: string; moved: boolean } {
  const dayChips = model.days.filter((d) => d.kind === "day");
  const today = dayChips.find((d) => d.key === todayKey) ?? dayChips.find((d) => d.isToday) ?? dayChips[0];
  if (!today) return { key: todayKey ?? "", moved: false };
  if (today.count > 0) return { key: today.key, moved: false };
  const next = dayChips.find((d) => d.count > 0 && d.start > today.start);
  return next ? { key: next.key, moved: true } : { key: today.key, moved: false };
}

/** The chip key holding the club event `club:<id>` (deep links), or null. */
export function dayOfEvent(model: AllEventsModel, eventId: string): string | null {
  const key = `club:${eventId}`;
  for (const day of model.days) {
    if ((model.rows[day.key] ?? []).some((row) => row.key === key)) return day.key;
  }
  return null;
}

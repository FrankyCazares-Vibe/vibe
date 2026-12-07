/**
 * The event face's words and fixed colours (round 5, "New event, one card",
 * Dec 7, 2026; the R5 boards in vibe-marketing/design-boards/2026-12-06-posting).
 *
 * The same face is the New event sheet's form, the Events card and the
 * opened event, so what a screen reader hears for the date tile and each row
 * lives here once. The tile's short words ("Thu", "14", "Jan") come from the
 * caller (src/lib/events/new-event-form.ts works them out in campus time);
 * this file only turns them into a sentence.
 *
 * PURE: no React, no DOM, so node:test can load it.
 */

/** The date tile's gold. No theme token has it: the tile is the only gold on the face. */
export const TILE_GOLD = "#F6C468";
/** The words on the gold tile (12.9:1 on the gold). */
export const TILE_ON_GOLD = "#211705";

/** What the date tile shows: weekday over day, the month under only when it's far off. */
export type FaceTile = {
  /** "Thu" */
  weekday: string;
  /** 14 */
  day: number | string;
  /** "Jan", or null when the day is close enough that the month goes without saying. */
  month: string | null;
  /** What a screen reader says instead of the words built from the three above. */
  spoken?: string;
};

export type FaceRowKind = "time" | "place" | "details";

/** The noun a filled row is read with: "Time: 7 to 8 PM. Change it". */
export const FACE_ROW_NOUN: Record<FaceRowKind, string> = {
  time: "Time",
  place: "Place",
  details: "Details",
};

export const FACE_COPY = {
  /** The empty tile's one word. */
  tileEmpty: "Day",
  /** The empty tile's button name. */
  tilePick: "Pick the day and time",
  /** Added after the date on the set tile's button. */
  tileChange: "Change the day and time",
  /** Added after a filled row's words when it's a button. */
  rowChange: "Change it",
} as const;

const WEEKDAYS: Record<string, string> = {
  sun: "Sunday",
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
};

const MONTHS: Record<string, string> = {
  jan: "January",
  feb: "February",
  mar: "March",
  apr: "April",
  may: "May",
  jun: "June",
  jul: "July",
  aug: "August",
  sep: "September",
  oct: "October",
  nov: "November",
  dec: "December",
};

/** "Thu" → "Thursday"; anything it doesn't know is read as written. */
function fullName(short: string, names: Record<string, string>): string {
  const key = short.trim().slice(0, 3).toLowerCase();
  return names[key] ?? short.trim();
}

/**
 * The tile as one spoken date: "Thursday, January 14" when the month shows,
 * "Thursday 14" when it doesn't (the tile itself leaves the month off then).
 */
export function tileSpoken(tile: FaceTile): string {
  if (tile.spoken && tile.spoken.trim()) return tile.spoken.trim();
  const weekday = fullName(tile.weekday, WEEKDAYS);
  const day = String(tile.day).trim();
  if (tile.month && tile.month.trim()) return `${weekday}, ${fullName(tile.month, MONTHS)} ${day}`;
  return `${weekday} ${day}`;
}

/** The date tile's button name: what's set and what a tap does. */
export function tileButtonLabel(tile: FaceTile | null): string {
  return tile ? `${tileSpoken(tile)}. ${FACE_COPY.tileChange}` : FACE_COPY.tilePick;
}

/** A filled row's button name: "Place: The Lantern Bridge. Change it". */
export function rowButtonLabel(kind: FaceRowKind, text: string): string {
  const words = text.trim().replace(/\s+/g, " ");
  const end = /[.!?…]$/.test(words) ? "" : ".";
  return `${FACE_ROW_NOUN[kind]}: ${words}${end} ${FACE_COPY.rowChange}`;
}

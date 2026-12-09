/**
 * When and where a club meets, as fields (the Clubs tab, direction D, Dec 8
 * 2026): the weekday, the start time and the place, stored in
 * `orgs.meeting_day` (0 = Sunday .. 6 = Saturday), `orgs.meeting_start_min`
 * (minutes after midnight, campus wall time) and `orgs.meeting_place` ('' for
 * none), migration 20261208100000. The club page shows "Thursdays · 7 PM ·
 * the Lantern Room"; the Clubs tab says "Meets Thu 7 PM" and lists the next
 * meeting under "Walk in this week.". The free line (`orgs.meeting_time`,
 * meeting-time.ts) stays as "Anything else?".
 *
 * PURE ON PURPOSE: no imports, so the Edit page (client), the route, the
 * Clubs tab and `meeting-schedule.test.ts` (plain `node --test`) share one
 * rule. The word filter is the route's job (`checkChangedText`); this file
 * checks only shape. The place is cleaned exactly as meeting-time.ts cleans
 * the free line (copied, not imported, to keep both files import-free).
 */

/** Matches the CHECK `orgs_meeting_place_len`: at most 60 characters (code points). */
export const MEETING_PLACE_MAX = 60;
/** The last minute of a day: `orgs_meeting_start_range` is 0..1439. */
export const MEETING_START_MAX = 24 * 60 - 1;

/** Weekday names in `meeting_day` order (JavaScript's getDay, Postgres's dow). */
export const MEETING_DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export type MeetingScheduleCode = "meeting_schedule_invalid";
export type MeetingPlaceCode = "meeting_place_invalid";

export type MeetingNumberCheck =
  | { ok: true; value: number | null }
  | { ok: false; code: MeetingScheduleCode; message: string };
export type MeetingPlaceCheck =
  | { ok: true; value: string }
  | { ok: false; code: MeetingPlaceCode; message: string };
export type MeetingPairCheck = { ok: true } | { ok: false; code: MeetingScheduleCode; message: string };

/** The pairing rule's words (`orgs_meeting_start_needs_day`). */
export const PICK_A_DAY_FIRST = "Pick a day first.";

function scheduleRefusal(message: string): { ok: false; code: MeetingScheduleCode; message: string } {
  return { ok: false, code: "meeting_schedule_invalid", message };
}

/**
 * The day from a request body or the Edit page: an integer 0..6, or null
 * (no set day). `null` clears it; nothing else is accepted.
 */
export function normalizeMeetingDay(raw: unknown): MeetingNumberCheck {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 6) {
    return { ok: true, value: raw };
  }
  return scheduleRefusal("Pick a day of the week.");
}

/**
 * The start time: whole minutes after midnight, 0..1439, or null (no set
 * time). A wall time in campus time; no time zone travels with it.
 */
export function normalizeMeetingStart(raw: unknown): MeetingNumberCheck {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= MEETING_START_MAX) {
    return { ok: true, value: raw };
  }
  return scheduleRefusal("Pick a time of day.");
}

/**
 * The rule the database keeps (`orgs_meeting_start_needs_day`), checked on
 * the values the row will hold after a save: a start time needs a day.
 */
export function checkMeetingPair(day: number | null, startMin: number | null): MeetingPairCheck {
  if (startMin !== null && day === null) return scheduleRefusal(PICK_A_DAY_FIRST);
  return { ok: true };
}

/* ── The place: meeting-time.ts's cleaning, copied ───────────────────────── */

/** Format characters except the zero-width joiner that joined emoji need. */
const INVISIBLE_OR_BIDI = /(?!‍)\p{Cf}/gu;
/** Any control character left once whitespace became spaces. */
const CONTROL = /\p{Cc}/gu;
/** Letters that draw nothing, used to fake an empty line. */
const HANGUL_FILLERS = /[ᅟᅠㅤﾠ]/gu;

function placeRefusal(message: string): MeetingPlaceCheck {
  return { ok: false, code: "meeting_place_invalid", message };
}

/**
 * Where the club meets, from a request body or the Edit page's input. Line
 * breaks, tabs and runs of spaces become one space; hidden and
 * direction-flipping characters and other controls go; the ends are
 * trimmed. Empty (or blank) is allowed and clears it. Counted in code points
 * as Postgres's char_length counts, so the CHECK never sees a value this
 * passed. It needs a letter or a number, and no tower of stacked marks.
 */
export function normalizeMeetingPlace(raw: unknown): MeetingPlaceCheck {
  if (typeof raw !== "string") return placeRefusal("Where you meet is one line of text.");
  const value = raw
    .replace(INVISIBLE_OR_BIDI, "")
    .replace(HANGUL_FILLERS, "")
    .replace(/\s+/g, " ")
    .replace(CONTROL, "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (Array.from(value).length > MEETING_PLACE_MAX) {
    return placeRefusal(`Keep it to ${MEETING_PLACE_MAX} characters.`);
  }
  if (value && !/[\p{L}\p{N}]/u.test(value)) return placeRefusal("Say where you meet in words or numbers.");
  if (/\p{M}{4,}/u.test(value)) return placeRefusal("Say where you meet in words or numbers.");
  return { ok: true, value };
}

/* ── Reading a stored row ────────────────────────────────────────────────── */

/** A stored day as it may be used: 0..6, or null (no set day, or no column). */
export function storedMeetingDay(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 6 ? raw : null;
}

/** A stored start as it may be used: 0..1439, or null. */
export function storedMeetingStart(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= MEETING_START_MAX
    ? raw
    : null;
}

/** A stored place as it may be shown: trimmed, '' when there is none. */
export function storedMeetingPlace(raw: unknown): string {
  return typeof raw === "string" ? raw.trim() : "";
}

/* ── Words ───────────────────────────────────────────────────────────────── */

/**
 * "7 PM", "6:30 AM", "12 PM" (noon), "12 AM" (midnight): 12-hour, the
 * minutes only when they aren't :00. The New event form's `minutesLabel`
 * style, copied to keep this file import-free.
 */
export function meetingTimeLabel(startMin: number): string {
  const m = ((Math.floor(startMin) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const min = m % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const suffix = h24 < 12 ? "AM" : "PM";
  return min === 0 ? `${h12} ${suffix}` : `${h12}:${String(min).padStart(2, "0")} ${suffix}`;
}

/**
 * The club page's line: "Thursdays · 7 PM", or "Thursdays" with no start
 * time; null with no day (show the free line instead).
 */
export function meetingLine(day: number | null, startMin: number | null): string | null {
  const d = storedMeetingDay(day);
  if (d === null) return null;
  const s = storedMeetingStart(startMin);
  const days = `${MEETING_DAY_NAMES[d]}s`;
  return s === null ? days : `${days} · ${meetingTimeLabel(s)}`;
}

/**
 * The short form for a list row: "Thu 7 PM", or "Thu" with no start time;
 * null with no day. The Clubs tab puts "Meets " in front.
 */
export function meetingShort(day: number | null, startMin: number | null): string | null {
  const d = storedMeetingDay(day);
  if (d === null) return null;
  const s = storedMeetingStart(startMin);
  return s === null ? SHORT_DAY[d] : `${SHORT_DAY[d]} ${meetingTimeLabel(s)}`;
}

/* ── The Edit page's time input (`<input type="time">`) ──────────────────── */

/** 1140 → "19:00", the value an `<input type="time">` takes; null → "". */
export function startMinToTimeInput(startMin: number | null): string {
  const s = storedMeetingStart(startMin);
  if (s === null) return "";
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * "19:00" (or "19:00:30", seconds dropped) → 1140; "" → null. Anything else
 * → undefined, so the form can say the time is not one it can read.
 */
export function timeInputToStartMin(value: string): number | null | undefined {
  const v = value.trim();
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(v);
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  return h * 60 + min;
}

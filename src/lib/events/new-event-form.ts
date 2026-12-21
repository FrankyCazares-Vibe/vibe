/**
 * The New event sheet's rules (round 5, "New event, one card", Dec 7, 2026;
 * the R5 boards in vibe-marketing/design-boards/2026-12-06-posting): the day
 * and time picker's choices, the words the card prints ("7 to 8 PM", "Thu"
 * over "14"), "Post one again", what an edit sends, and where a refusal goes.
 *
 * WHY CAMPUS TIME. The Events list, Tonight and Up next already read days in
 * campus time (campus-time.ts), so the form does too: "Today", "Thu 14" and
 * "In 3 days" agree on every screen, even for an officer travelling.
 *
 * WHY THE SERVER STILL DECIDES. POST/PATCH /api/events check every length,
 * word and time; this file only mirrors their numbers (manage.ts) so the key
 * stays off until the event could pass, and keeps the one rule the server
 * can't see: GET /api/events lists 60 days ahead, so "Other day" stops one
 * day short of that (any start on the last day stays inside the 60).
 *
 * PURE: no React, no DOM (campus-time is pure), so node:test can load it.
 */
import {
  addCampusDays,
  campusClock,
  campusDay,
  campusHour,
  campusLongDay,
  campusShortDay,
  isCampusMidnight,
  wallToMs,
} from "@/components/campus/tonight/campus-time";
import { visibilityHint, type EventVisibility } from "@/components/events/members-only";
import { INVITED_CLUBS_MAX, type EventAdmission } from "@/lib/events/admission";
import { REQUEST_COPY } from "@/lib/events/request-copy";
import type { VibeFailure } from "@/lib/feedback/request";

import { EVENT_MAX_DURATION_DAYS, EVENT_START_GRACE_MS } from "./manage";

/** 25 of 27 real events kept the old form's 2 hours (ROUND5.md). */
export const DEFAULT_LENGTH_MIN = 120;
export const LENGTH_STEP_MIN = 30;
/** Client-only: the server allows an end equal to the start. */
export const MIN_LENGTH_MIN = 30;
export const MAX_LENGTH_MIN = EVENT_MAX_DURATION_DAYS * 24 * 60;
/** The start chips, 5 PM to 9 PM: every real event started on the hour, most in the evening. */
export const START_CHIP_HOURS: readonly number[] = [17, 18, 19, 20, 21];
/** How many day chips: today and the five days after it. */
export const DAY_CHIP_COUNT = 6;
/** The tile prints the month once the day is this many days away or more. */
export const MONTH_FROM_DAYS = 14;
/**
 * GET /api/events lists events starting within 60 x 24 hours of now: a later
 * one would be posted but missing from Events and Tonight for a while. Day 60
 * itself would run past that line by evening, so the last day is day 59.
 */
export const OTHER_DAY_MAX_DAYS = 59;
/** GET /api/events' window (route.ts WINDOW_DAYS), in ms. */
export const LIST_HORIZON_MS = 60 * 86_400_000;

const MIN_MS = 60_000;
const DAY_MS = 86_400_000;

/** The When picker's state: a campus day ("2026-01-14"), minutes after its midnight, and the length. */
export type DraftWhen = {
  dayKey: string | null;
  startMin: number | null;
  lengthMin: number;
  /** The officer moved the end: a new start no longer drags it along. */
  endTouched: boolean;
};

export const EMPTY_WHEN: DraftWhen = { dayKey: null, startMin: null, lengthMin: DEFAULT_LENGTH_MIN, endTouched: false };

function parseKey(key: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** The instant of a campus wall time on a campus day; NaN for a bad key. */
export function campusInstant(dayKey: string, minutes: number): number {
  const p = parseKey(dayKey);
  if (!p) return Number.NaN;
  return wallToMs(p[0], p[1], p[2], Math.floor(minutes / 60), minutes % 60);
}

/**
 * Minutes after campus midnight at `ms`, by the wall clock. The campus zone's
 * offset is whole hours, so the UTC minute is the wall minute.
 */
export function campusMinutes(ms: number): number {
  return campusHour(ms) * 60 + new Date(ms).getUTCMinutes();
}

/** Whole campus days from `nowMs`'s day to `atMs`'s (by wall date, DST-safe). */
export function campusDaysFrom(nowMs: number, atMs: number): number {
  const index = (t: number) => {
    const [y, m, d] = campusDay(t).key.split("-").map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
  };
  return index(atMs) - index(nowMs);
}

/** "7 PM", "7:30 PM". */
export function shortClock(ms: number): string {
  return campusClock(ms).replace(":00 ", " ");
}

export type DayChip = { key: string; label: string; dayNumber: number; spoken: string };

/** Six equal day chips: "Today", then "Tue", "Wed"… with the day number under each. */
export function dayChips(nowMs: number): DayChip[] {
  const today = campusDay(nowMs);
  const out: DayChip[] = [];
  for (let i = 0; i < DAY_CHIP_COUNT; i += 1) {
    const day = i === 0 ? today : addCampusDays(today, i);
    const [weekday, num] = campusShortDay(day.start).split(" ");
    const long = campusLongDay(day.start).split(",")[0];
    out.push({
      key: day.key,
      label: i === 0 ? "Today" : weekday,
      dayNumber: Number(num),
      spoken: i === 0 ? `Today, ${long} ${num}` : `${long} ${num}`,
    });
  }
  return out;
}

/** "Other day"'s bounds for a native date input: today to today + 59. */
export function otherDayBounds(nowMs: number): { min: string; max: string } {
  const today = campusDay(nowMs);
  return { min: today.key, max: addCampusDays(today, OTHER_DAY_MAX_DAYS).key };
}

/** A day key the picker may take (today to today + 59). */
export function dayAllowed(dayKey: string, nowMs: number): boolean {
  const { min, max } = otherDayBounds(nowMs);
  return parseKey(dayKey) !== null && dayKey >= min && dayKey <= max;
}

/** "Sat, Jan 23": a picked day that isn't one of the six chips. */
export function dayLabel(dayKey: string): string {
  const at = campusInstant(dayKey, 12 * 60);
  return Number.isFinite(at) ? campusDay(at).label : dayKey;
}

export type StartChoice = { min: number; label: string; disabled: boolean };

/** A start the server would refuse as past (its 5-minute grace included). */
export function startIsPast(dayKey: string, min: number, nowMs: number): boolean {
  return campusInstant(dayKey, min) < nowMs - EVENT_START_GRACE_MS;
}

/** "7 PM", "6:30 AM" for minutes after midnight (a wall time, no instant needed). */
export function minutesLabel(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const h12 = h % 12 || 12;
  return `${m === 0 ? h12 : `${h12}:${String(m).padStart(2, "0")}`} ${h >= 12 ? "PM" : "AM"}`;
}

/**
 * False for a wall time the clocks skip (2:00 and 2:30 AM on the March change):
 * the instant would land an hour earlier, so the chip and the card would disagree.
 */
export function wallTimeExists(dayKey: string, min: number): boolean {
  const ms = campusInstant(dayKey, min);
  return Number.isFinite(ms) && campusMinutes(ms) === min;
}

/**
 * A start past GET /api/events' window. Day 59 is inside it except in the
 * first half hour after midnight in the autumn, when the clocks going back
 * push day 59's 11:30 PM just past the line.
 */
export function startTooFar(dayKey: string, min: number, nowMs: number): boolean {
  return campusInstant(dayKey, min) > nowMs + LIST_HORIZON_MS;
}

function choice(dayKey: string | null, min: number, nowMs: number): StartChoice {
  const off = dayKey
    ? startIsPast(dayKey, min, nowMs) || startTooFar(dayKey, min, nowMs) || !wallTimeExists(dayKey, min)
    : false;
  return { min, label: minutesLabel(min), disabled: off };
}

/** The five start chips; on today, the ones already past are off. */
export function startChoices(dayKey: string | null, nowMs: number): StartChoice[] {
  return START_CHIP_HOURS.map((h) => choice(dayKey, h * 60, nowMs));
}

/** "Other time": every half hour of the day, minus any the clocks skip that day. */
export function halfHours(dayKey: string | null, nowMs: number): StartChoice[] {
  const out: StartChoice[] = [];
  for (let min = 0; min < 1440; min += 30) {
    if (dayKey && !wallTimeExists(dayKey, min)) continue;
    out.push(choice(dayKey, min, nowMs));
  }
  return out;
}

// ── The draft's two instants, and moving them ───────────────────────────────

/** The start and end the draft means, or null until it has a day and a start. */
export function whenToInstants(w: DraftWhen): { startMs: number; endMs: number } | null {
  if (!w.dayKey || w.startMin === null) return null;
  const startMs = campusInstant(w.dayKey, w.startMin);
  if (!Number.isFinite(startMs)) return null;
  return { startMs, endMs: startMs + w.lengthMin * MIN_MS };
}

/**
 * A saved event as a draft (edit mode). Odd starts and lengths (6:45, 45
 * minutes) are kept as they are, never snapped to the chips.
 */
export function whenFromEvent(startsAt: string, endsAt: string): DraftWhen {
  const s = Date.parse(startsAt);
  const e = Date.parse(endsAt);
  if (!Number.isFinite(s)) return { ...EMPTY_WHEN };
  const length = Number.isFinite(e) && e >= s ? Math.round((e - s) / MIN_MS) : DEFAULT_LENGTH_MIN;
  return { dayKey: campusDay(s).key, startMin: campusMinutes(s), lengthMin: length, endTouched: false };
}

function lengthOk(min: number): boolean {
  return min >= MIN_LENGTH_MIN && min <= MAX_LENGTH_MIN;
}

/**
 * A new start. An untouched end follows it (the length stays, ROUND5's fix
 * for today's form, whose end stayed put). An end the officer moved stays
 * where it is, unless that would leave under 30 minutes or over 14 days;
 * then the length is kept instead.
 */
export function setStart(w: DraftWhen, min: number): DraftWhen {
  if (!w.endTouched || w.startMin === null) return { ...w, startMin: min };
  const length = w.lengthMin + (w.startMin - min);
  return lengthOk(length) ? { ...w, startMin: min, lengthMin: length } : { ...w, startMin: min };
}

/** A new day: the event moves whole, its start and length kept. */
export function setDay(w: DraftWhen, dayKey: string): DraftWhen {
  return { ...w, dayKey };
}

/** The end's minus and plus: 30-minute steps, between 30 minutes and 14 days. */
export function stepEnd(w: DraftWhen, dir: 1 | -1): DraftWhen {
  const next = Math.min(MAX_LENGTH_MIN, Math.max(MIN_LENGTH_MIN, w.lengthMin + dir * LENGTH_STEP_MIN));
  return { ...w, lengthMin: next, endTouched: true };
}

export function canShorten(w: DraftWhen): boolean {
  return w.lengthMin > MIN_LENGTH_MIN;
}

export function canLengthen(w: DraftWhen): boolean {
  return w.lengthMin < MAX_LENGTH_MIN;
}

// ── Words on the card ───────────────────────────────────────────────────────

function meridiem(ms: number): "AM" | "PM" {
  return campusHour(ms) >= 12 ? "PM" : "AM";
}

function weekdayOf(ms: number): string {
  return campusShortDay(ms).split(" ")[0];
}

/** The end reads "midnight" when it is the midnight right after the start's day. */
function endsAtMidnight(startMs: number, endMs: number): boolean {
  return isCampusMidnight(endMs) && campusDaysFrom(startMs, endMs) === 1;
}

/**
 * The time row: "7 to 8 PM", "7:30 to 9 PM", "11 AM to 1 PM", "9 PM to
 * midnight", and across days "Fri 7 PM to Sun 2 PM".
 */
export function timeRange(startMs: number, endMs: number): string {
  if (!Number.isFinite(startMs)) return "";
  const s = shortClock(startMs);
  if (!Number.isFinite(endMs) || endMs <= startMs) return s;
  if (endsAtMidnight(startMs, endMs)) return `${s} to midnight`;
  const e = shortClock(endMs);
  if (campusDay(startMs).key === campusDay(endMs).key) {
    return meridiem(startMs) === meridiem(endMs) ? `${s.replace(/ (AM|PM)$/, "")} to ${e}` : `${s} to ${e}`;
  }
  const far = campusDaysFrom(startMs, endMs) > 6;
  const day = (ms: number) => (far ? campusDay(ms).label : weekdayOf(ms));
  return `${day(startMs)} ${s} to ${day(endMs)} ${e}`;
}

/** "30 min", "1 hour", "2 hours 30 min", "3 days", "1 day 2 hours". */
export function lengthWords(min: number): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (min < 60) return `${min} min`;
  if (min < 1440) {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return m ? `${plural(h, "hour")} ${m} min` : plural(h, "hour");
  }
  const d = Math.floor(min / 1440);
  const h = Math.round((min % 1440) / 60);
  return h ? `${plural(d, "day")} ${plural(h, "hour")}` : plural(d, "day");
}

/** The end line's parts: { end: "8 PM", length: "1 hour" } ("Ends 8 PM · 1 hour"). */
export function endsLine(w: DraftWhen): { end: string; length: string } | null {
  const at = whenToInstants(w);
  if (!at) return null;
  const { startMs, endMs } = at;
  let end = shortClock(endMs);
  if (endsAtMidnight(startMs, endMs)) end = "midnight";
  else if (campusDay(startMs).key !== campusDay(endMs).key) end = `${weekdayOf(endMs)} ${end}`;
  return { end, length: lengthWords(w.lengthMin) };
}

/** The date tile: "Thu" over 14, with "Jan" under once the day is two weeks away or more. */
export function dateTile(startMs: number, nowMs: number): { weekday: string; day: number; month: string | null } {
  const [weekday, num] = campusShortDay(startMs).split(" ");
  const month = campusDay(startMs).label.split(", ")[1]?.split(" ")[0] ?? null;
  return { weekday, day: Number(num), month: campusDaysFrom(nowMs, startMs) >= MONTH_FROM_DAYS ? month : null };
}

/**
 * The posted card's right-hand words: "Tonight" (from 5 PM), "Today",
 * "Tomorrow", "In 3 days". Null for an event that began on an earlier day and
 * is still running (Events lists it until it ends): "Tonight" beside last
 * Friday's tile would be false, and the tile already says the day.
 */
export function relativeDay(startMs: number, nowMs: number): string | null {
  const days = campusDaysFrom(nowMs, startMs);
  if (days < 0) return null;
  if (days === 0) return campusHour(startMs) >= 17 ? "Tonight" : "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}

/**
 * "14 going · 6 interested.", or null when there's nothing to say. Officers
 * see exact counts; everyone else sees a count only from `floor` up, as
 * Tonight does (the server sends exact counts; the floor is the screens').
 */
export function countsLine(going: number, interested: number, exact: boolean, floor = 5): string | null {
  const shown = (n: number) => {
    const v = Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
    return exact || v >= floor ? v : 0;
  };
  const parts: string[] = [];
  if (shown(going)) parts.push(`${shown(going).toLocaleString("en-US")} going`);
  if (shown(interested)) parts.push(`${shown(interested).toLocaleString("en-US")} interested`);
  return parts.length ? `${parts.join(" · ")}.` : null;
}

// ── Post one again ──────────────────────────────────────────────────────────

/** One of the club's past events, as GET /api/events/recent sends it. */
export type RecentEvent = { title: string; starts_at: string; ends_at: string; location: string | null };

export type AgainRow = {
  title: string;
  /** "7 to 8 PM · The Lantern Bridge": what a tap copies. */
  line: string;
  /** "Post Thursday night run again: 7 to 8 PM, The Lantern Bridge. You pick the day." */
  spoken: string;
  source: RecentEvent;
};

const fold = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** What a past event's hours read as on its row: "7 to 8 PM", or "7 PM · 2 days" when it ran past a day. */
function againHours(r: RecentEvent): string {
  const s = Date.parse(r.starts_at);
  const e = Date.parse(r.ends_at);
  if (!Number.isFinite(s)) return "";
  if (!Number.isFinite(e) || e <= s) return shortClock(s);
  if (campusDay(s).key === campusDay(e).key || endsAtMidnight(s, e)) return timeRange(s, e);
  return `${shortClock(s)} · ${lengthWords(Math.round((e - s) / MIN_MS))}`;
}

/** Up to `max` rows, newest first as given, one per title (case and spaces ignored). */
export function againRows(list: readonly RecentEvent[], max = 2): AgainRow[] {
  const seen = new Set<string>();
  const out: AgainRow[] = [];
  for (const r of list) {
    const title = (r.title ?? "").trim();
    if (!title || seen.has(fold(title)) || !Number.isFinite(Date.parse(r.starts_at))) continue;
    seen.add(fold(title));
    const hours = againHours(r);
    const place = (r.location ?? "").trim();
    const line = [hours, place].filter(Boolean).join(" · ");
    out.push({ title, line, spoken: `Post ${title} again: ${[hours, place].filter(Boolean).join(", ")}. You pick the day.`, source: r });
    if (out.length >= max) break;
  }
  return out;
}

/** The club's last places, one tap away under the place field: up to `max`, distinct. */
export function recentPlaces(list: readonly RecentEvent[], max = 3): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of list) {
    const place = (r.location ?? "").trim();
    if (!place || seen.has(fold(place))) continue;
    seen.add(fold(place));
    out.push(place);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * What "Post one again" fills in: the title, the start's time of day, the
 * length and the place. The DAY stays empty, so last week's date can't go
 * out by mistake (ROUND5.md).
 */
export function copyAgain(r: RecentEvent): { title: string; when: DraftWhen; location: string } {
  const s = Date.parse(r.starts_at);
  const e = Date.parse(r.ends_at);
  const raw = Number.isFinite(e) && e >= s ? Math.round((e - s) / MIN_MS) : DEFAULT_LENGTH_MIN;
  return {
    title: (r.title ?? "").trim(),
    when: { dayKey: null, startMin: campusMinutes(s), lengthMin: Math.min(MAX_LENGTH_MIN, Math.max(MIN_LENGTH_MIN, raw)), endTouched: false },
    location: (r.location ?? "").trim(),
  };
}

// ── Post again (Dec 16, 2026, launch call 9) ────────────────────────────────

/** How far ahead the copied start must be: a start in the next half hour is no time to tell anyone. */
export const AGAIN_LEAD_MS = 30 * MIN_MS;
const WEEK_MS = 7 * DAY_MS;

/**
 * What the event menu's "Post again" fills in for the date: the same
 * weekday and wall time one week on, with the same length. Franky's answer
 * (Dec 16) names "same time next week", so unlike "Post one again" above the
 * day is filled, for this button only.
 *
 * It steps by CAMPUS CALENDAR DAYS (addCampusDays), never by 24-hour blocks:
 * 7 PM on Thursday Oct 29 is 7 PM on Thursday Nov 5, across the clocks going
 * back. An event from weeks ago moves on in whole weeks until its start is
 * at least 30 minutes ahead of `nowMs`.
 *
 * The day comes back null (the officer picks, as the sheet does for "Post
 * one again") when the wall time doesn't exist that day (2:30 AM on the
 * March change) or the day is past what the picker allows (today + 59, the
 * events list's window). A start that can't be read is an empty draft.
 */
export function nextWeekSameTime(startIso: string, endIso: string, nowMs: number): DraftWhen {
  const s = Date.parse(startIso);
  if (!Number.isFinite(s) || !Number.isFinite(nowMs)) return { ...EMPTY_WHEN };
  const e = Date.parse(endIso);
  const raw = Number.isFinite(e) && e >= s ? Math.round((e - s) / MIN_MS) : DEFAULT_LENGTH_MIN;
  const lengthMin = Math.min(MAX_LENGTH_MIN, Math.max(MIN_LENGTH_MIN, raw));
  const startMin = campusMinutes(s);
  const target = nowMs + AGAIN_LEAD_MS;
  // Jump straight to about the right week (a wall time drifts at most an hour
  // from s + k weeks), then step a week at a time: one or two steps at most.
  const weeks = Math.max(1, Math.floor((target - s) / WEEK_MS));
  let day = addCampusDays(campusDay(s), 7 * weeks);
  for (let i = 0; i < 4 && campusInstant(day.key, startMin) < target; i += 1) day = addCampusDays(day, 7);
  const ok =
    campusInstant(day.key, startMin) >= target &&
    wallTimeExists(day.key, startMin) &&
    dayAllowed(day.key, nowMs) &&
    !startTooFar(day.key, startMin, nowMs);
  return { dayKey: ok ? day.key : null, startMin, lengthMin, endTouched: false };
}

// ── The key, and what an edit sends ─────────────────────────────────────────

/** Title, day and start: the event. Everything else can be skipped. */
export function canPost(title: string, w: DraftWhen): boolean {
  return title.trim().length > 0 && w.dayKey !== null && w.startMin !== null;
}

export type EventFormValues = {
  title: string;
  description: string;
  location: string;
  startMs: number | null;
  endMs: number | null;
  visibility: EventVisibility;
  /** "By request" (Dec 11, 2026); omitted = "open". */
  admission?: EventAdmission;
  /** The invited clubs' ids (only read under "invited"); omitted = none. */
  invitedOrgIds?: readonly string[];
};

/** The same ids in one order, without repeats: an invite list compares as a set. */
export function sortedIds(ids: readonly string[] | undefined): string[] {
  return [...new Set(ids ?? [])].sort();
}

function sameIds(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const x = sortedIds(a);
  const y = sortedIds(b);
  return x.length === y.length && x.every((id, i) => id === y[i]);
}

/**
 * What an edit sends: only what changed. Times compare as instants, and the
 * sheet passes the stored ones until the officer touches the When picker,
 * so an untouched start (maybe already past, an event under way) is never
 * sent back and re-checked.
 */
export function editChanges(initial: EventFormValues, draft: EventFormValues): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  if (draft.title.trim() !== initial.title.trim()) out.title = draft.title.trim();
  if (draft.description.trim() !== initial.description.trim()) out.description = draft.description.trim();
  if (draft.location.trim() !== initial.location.trim()) out.location = draft.location.trim();
  if (draft.startMs !== null && draft.startMs !== initial.startMs) out.starts_at = new Date(draft.startMs).toISOString();
  if (draft.endMs !== null && draft.endMs !== initial.endMs) out.ends_at = new Date(draft.endMs).toISOString();
  if (draft.visibility !== initial.visibility) out.visibility = draft.visibility;
  // By request and the invite list (Dec 11, 2026, design 4.1): only what
  // changed. The list goes whole (the route replaces it as a set), and only
  // under "invited": leaving "invited" is the visibility change alone.
  const admission = draft.admission ?? "open";
  if (admission !== (initial.admission ?? "open")) out.admission = admission;
  if (draft.visibility === "invited" && (initial.visibility !== "invited" || !sameIds(initial.invitedOrgIds, draft.invitedOrgIds))) {
    out.invited_org_ids = sortedIds(draft.invitedOrgIds);
  }
  return out;
}

// ── Who can see it, By request, invited clubs (Dec 11, 2026, design 4.1) ────

type Audience = Pick<EventFormValues, "visibility" | "invitedOrgIds">;

/**
 * Whether an edit takes people out of who can see the event (design 2.3):
 * the server then takes their RSVPs and requests off, so the line says so.
 * Everyone to Members only or Clubs you invite, Clubs you invite to Members
 * only, or an invited club taken off the list. Widening takes nobody off.
 */
export function audienceNarrows(initial: Audience, draft: Audience): boolean {
  if (draft.visibility === "everyone") return false;
  if (initial.visibility === "everyone") return true;
  if (draft.visibility === "members") return initial.visibility === "invited"; // fail-open-scan: ok composer state, both sides exact
  if (initial.visibility !== "invited") return false;
  const kept = new Set(draft.invitedOrgIds ?? []);
  return (initial.invitedOrgIds ?? []).some((id) => !kept.has(id));
}

/** The quiet line under "Who can see it": today's two lines, and the invited one. */
export function audienceHint(p: { visibility: EventVisibility; clubName: string | null | undefined; narrowing: boolean }): string {
  if (p.visibility === "members") return visibilityHint(p.clubName, p.narrowing); // fail-open-scan: ok composer state: the picked choice
  if (p.visibility === "invited") {
    const line = REQUEST_COPY.invitedHint(p.clubName?.trim() || "the club");
    return p.narrowing ? `${line} ${REQUEST_COPY.invitedFlip}` : line;
  }
  return `${REQUEST_COPY.everyone} can see it.`;
}

/**
 * The line under the By request switch. Under Members only the switch is
 * off and says why; on an edit that flips it, what happens to people.
 * `initial` is null for a new event.
 */
export function admissionHint(p: {
  visibility: EventVisibility;
  admission: EventAdmission;
  initial: EventAdmission | null;
  clubName: string | null | undefined;
}): string {
  if (p.visibility === "members") return REQUEST_COPY.byRequestMembersOnly; // fail-open-scan: ok composer state: the picked choice
  const line = REQUEST_COPY.byRequestHint(p.clubName?.trim() || "the club");
  if (p.initial === "open" && p.admission === "request") return `${line} ${REQUEST_COPY.flipToRequest}`;
  if (p.initial === "request" && p.admission === "open") return `${line} ${REQUEST_COPY.flipToOpen}`;
  return line;
}

/** Members only events are never By request (members never ask; the CHECK refuses the pair). */
export function admissionFor(visibility: EventVisibility, admission: EventAdmission): EventAdmission {
  return visibility === "members" ? "open" : admission; // fail-open-scan: ok composer state: the picked choice
}

/** "Clubs you invite" needs 1 to 10 clubs before the key turns on. */
export function inviteListOk(visibility: EventVisibility, ids: readonly string[]): boolean {
  if (visibility !== "invited") return true;
  const n = sortedIds(ids).length;
  return n >= 1 && n <= INVITED_CLUBS_MAX;
}

/** The parts of the card a refusal can point at; "times" is the When row and the tile. */
export type EventFormField = "title" | "description" | "location" | "times" | "cover" | "audience";

/**
 * The line and the part for a refused create or edit (moved from
 * campus-home.tsx, unchanged). The events routes' 400s carry their own
 * sentence ("End time must be after start"), which describeFailure only
 * keeps for a few routes, so it is read here; anything else is
 * describeFailure's line. `field` comes from the word filter's `field` and
 * from the code for the length and time checks.
 */
export function eventFormFailure(r: VibeFailure): { message: string; field: EventFormField | null } {
  const field: EventFormField | null =
    r.code === "content_blocked"
      ? r.field === "title" || r.field === "description" || r.field === "location"
        ? r.field
        : null
      : r.code === "invalid_times"
        ? "times"
        : r.code === "title_required" || r.code === "title_too_long"
          ? "title"
          : r.code === "description_too_long"
            ? "description"
            : r.code === "location_too_long"
              ? "location"
              : r.code === "invalid_cover" || r.code === "picture_removed"
                ? "cover"
                : r.code === "invalid_visibility" || r.code === "invalid_admission" || r.code === "invalid_invited" || r.code === "invited_unavailable"
                  ? "audience"
                  : null;
  // A cover moderators took down is a 422 (Oct 23, 2026), which describeFailure
  // would say as "Couldn't save… Try again.": trying again changes nothing,
  // so its own sentence ("…Choose a different one.") is kept too.
  const serverLine =
    (r.status === 400 && r.code !== "invalid_json") || (r.status === 422 && r.code === "picture_removed")
      ? r.error?.trim()
      : "";
  const message = serverLine ? (/[.!?]$/.test(serverLine) ? serverLine : `${serverLine}.`) : r.message;
  return { message, field };
}

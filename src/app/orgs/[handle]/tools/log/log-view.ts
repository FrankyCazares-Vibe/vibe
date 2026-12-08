/**
 * The Club log page's pure helpers (Dec 7, 2026; design shots/L_Club_Log.png):
 * the day headers ("Today", "Yesterday", "Mon, Jan 4"), the time at the right
 * of a line ("7:40 PM"), the initials on an officer's disc, and grouping the
 * route's lines by day. All in CAMPUS time (`CAMPUS_TIME_ZONE`), as the log's
 * own words are (src/lib/club-log/words.ts), so "was 6 PM" and the line's
 * "7:40 PM" read on one clock wherever the officer's phone is.
 *
 * PURE: no React, so `node --test` loads it (log-view.test.ts). Every
 * function takes `now` where it matters, and a date that can't be read
 * answers "" rather than "Invalid Date".
 */

import { FORMER_OFFICER, UNSEEN_OFFICER } from "@/lib/club-log/words";
import { CAMPUS_TIME_ZONE } from "@/lib/push/event-notice";

/** One line as GET /api/orgs/[slug]/log sends it (no user ids). */
export type LogLine = {
  id: string;
  at: string;
  actor_label: string;
  line: string;
  sub: string | null;
  kind: string;
};

export type DayGroup = { key: string; label: string; lines: LogLine[] };

const DAY_MS = 86_400_000;

const KEY_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: CAMPUS_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const CLOCK_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: CAMPUS_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

function parse(iso: string | Date | null | undefined): Date | null {
  if (iso instanceof Date) return Number.isFinite(iso.getTime()) ? iso : null;
  if (typeof iso !== "string" || iso.trim() === "") return null;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d : null;
}

/** The campus calendar day of a moment, "2027-01-04"; "" when unreadable. */
export function campusDayKey(iso: string | Date | null | undefined): string {
  const d = parse(iso);
  if (!d) return "";
  const parts = KEY_FORMAT.formatToParts(d);
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function keyToUtc(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/**
 * A day header: "Today", "Yesterday", then "Mon, Jan 4" (", 2026" added when
 * it isn't this campus year). A line stamped a little ahead of the phone's
 * clock reads as Today, never as a day in the future.
 */
export function dayHeader(iso: string | Date | null | undefined, now: Date): string {
  const then = keyToUtc(campusDayKey(iso));
  const today = keyToUtc(campusDayKey(now));
  if (then === null || today === null) return "";
  const days = Math.round((today - then) / DAY_MS);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  const at = new Date(then);
  const sameYear = at.getUTCFullYear() === new Date(today).getUTCFullYear();
  const weekday = at.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const date = at.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "UTC",
  });
  return `${weekday}, ${date}`;
}

/** "7:40 PM", campus time. ICU's narrow space before AM/PM becomes a plain one. */
export function clockLabel(iso: string | Date | null | undefined): string {
  const d = parse(iso);
  if (!d) return "";
  return CLOCK_FORMAT.format(d).replace(/[  ]/g, " ");
}

/** A line's actor isn't a named person: their disc shows no initials. */
export function isNamelessActor(label: string): boolean {
  return label === FORMER_OFFICER || label === UNSEEN_OFFICER;
}

/**
 * The disc's letters: "Casey" → "CA", "Mary Ann" → "MA", "@jordan_r" → "JO".
 * "" for "A former officer" and "An officer" (a neutral disc).
 */
export function actorInitials(label: string): string {
  if (isNamelessActor(label)) return "";
  const clean = label.trim().replace(/^@/, "");
  const words = clean.split(/[\s._-]+/u).filter(Boolean);
  if (words.length === 0) return "";
  const letters =
    words.length >= 2
      ? Array.from(words[0])[0] + Array.from(words[1])[0]
      : Array.from(words[0]).slice(0, 2).join("");
  return letters.toUpperCase();
}

/**
 * The route's lines (newest first, across every page loaded) under their day
 * headers, in the order they came. A line whose date can't be read joins the
 * group before it rather than making a blank header.
 */
export function groupByDay(lines: readonly LogLine[], now: Date): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const line of lines) {
    const key = campusDayKey(line.at);
    const last = groups[groups.length - 1];
    if (last && (key === "" || last.key === key)) {
      last.lines.push(line);
      continue;
    }
    groups.push({ key, label: dayHeader(line.at, now), lines: [line] });
  }
  return groups;
}

/** Add a page under the lines already showing, skipping any already there. */
export function appendLines(prev: readonly LogLine[], more: readonly LogLine[]): LogLine[] {
  const seen = new Set(prev.map((l) => l.id));
  return [...prev, ...more.filter((l) => !seen.has(l.id))];
}

/** Keep only well-formed lines from the route's answer. */
export function toLines(raw: unknown): LogLine[] {
  if (!Array.isArray(raw)) return [];
  const out: LogLine[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.at !== "string" || typeof o.line !== "string") continue;
    out.push({
      id: o.id,
      at: o.at,
      actor_label: typeof o.actor_label === "string" && o.actor_label ? o.actor_label : UNSEEN_OFFICER,
      line: o.line,
      sub: typeof o.sub === "string" && o.sub ? o.sub : null,
      kind: typeof o.kind === "string" ? o.kind : "",
    });
  }
  return out;
}

/**
 * "This term" for who came (Dec 11, 2026; call 14, design 2.8): fixed dates
 * in Indianapolis time, no school calendar (open call 2's default). A term
 * starts Aug 1 for August to December and Jan 1 for January to July, at
 * local midnight in America/Indiana/Indianapolis.
 *
 * Pure: no imports (Intl is built in), so `node --test` loads it (term.test.ts).
 */

const TERM_ZONE = "America/Indiana/Indianapolis";

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TERM_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** The zone's wall clock at `ms`, as numbers. */
function wallClock(ms: number): { y: number; mo: number; d: number; h: number; mi: number; s: number } {
  const out: Record<string, number> = {};
  for (const p of partsFormat.formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return { y: out.year, mo: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second };
}

/** Local time minus UTC at `ms`, in ms (negative in Indiana: -5 h or -4 h). */
function zoneOffsetMs(ms: number): number {
  const w = wallClock(ms);
  const asUtc = Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The UTC instant of local midnight on `y`-`month`-01 in Indianapolis. */
function localMidnightMs(y: number, month: number): number {
  const guess = Date.UTC(y, month - 1, 1);
  let ms = guess - zoneOffsetMs(guess);
  // A second pass settles a guess that landed across a clock change.
  ms = guess - zoneOffsetMs(ms);
  return ms;
}

function termStartParts(nowMs: number): { y: number; month: 1 | 8 } {
  const w = wallClock(nowMs);
  return { y: w.y, month: w.mo >= 8 ? 8 : 1 };
}

/** When the term holding `nowMs` began: local midnight of Aug 1 or Jan 1, as UTC ms. */
export function termStartMs(nowMs: number): number {
  const { y, month } = termStartParts(nowMs);
  return localMidnightMs(y, month);
}

/** The term's first day for a screen: "Aug 1" or "Jan 1". */
export function termStartLabel(nowMs: number): string {
  return termStartParts(nowMs).month === 8 ? "Aug 1" : "Jan 1";
}

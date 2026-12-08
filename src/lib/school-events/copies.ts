/**
 * The day rule for school events that run on more than one day, on its own
 * so the screens can use it. PURE, and only a type import: Tonight loads this
 * file on the client, and sources.ts carries the feed table with the feed
 * addresses, which the route keeps off the screens on purpose. sources.ts
 * re-exports what's here, so the server side reads it from one place.
 */
import type { SchoolEvent } from "./types";

/**
 * Two rows with one id: which one to keep. The same start is the same
 * occurrence listed twice (one event in both IU groups): the Featured copy
 * wins, else the first. Different starts are one event on several days
 * (LiveWhale writes a row per day, all with the same id): the day that is on
 * now or comes next wins, and once every day is over, the last one. So day 2
 * of a three-evening fair shows on day 2, not day 1's finished copy. The
 * merge only ever hands it same-start pairs now; oneCopyPerEvent uses the
 * day rule.
 */
export function preferCopy(had: SchoolEvent, ev: SchoolEvent, now: number): SchoolEvent {
  const hadStart = Date.parse(had.starts_at);
  const evStart = Date.parse(ev.starts_at);
  if (hadStart === evStart) return ev.featured && !had.featured ? ev : had;
  const hadOver = Date.parse(had.ends_at) <= now;
  const evOver = Date.parse(ev.ends_at) <= now;
  if (hadOver !== evOver) return hadOver ? ev : had;
  if (hadOver) return evStart > hadStart ? ev : had;
  return evStart < hadStart ? ev : had;
}

/**
 * What joins a day's own id: "iu:777" on Wednesday is "iu:777#2026-11-04T23:00:00.000Z".
 * "#", not "@": a link-less IU row's id already ends in "@<start>".
 */
export const DAY_COPY_MARK = "#";

/** The id every day of one event shares: the day mark and start taken off, if there. */
export function schoolEventBaseId(ev: Pick<SchoolEvent, "id" | "starts_at">): string {
  const tail = `${DAY_COPY_MARK}${ev.starts_at}`;
  return ev.id.endsWith(tail) && ev.id.length > tail.length ? ev.id.slice(0, -tail.length) : ev.id;
}

/**
 * The merged rows with each event once: of a multi-day event (one base id),
 * the day that is on now or comes next, else the last day (preferCopy's day
 * rule). The order is the input's. For lists that name an event once, like
 * Tonight and "Next up this week"; All events and the week tiles want every
 * day and don't use it.
 */
export function oneCopyPerEvent(events: readonly SchoolEvent[], now: number): SchoolEvent[] {
  const pick = new Map<string, SchoolEvent>();
  for (const ev of events) {
    const base = schoolEventBaseId(ev);
    const had = pick.get(base);
    pick.set(base, had ? preferCopy(had, ev, now) : ev);
  }
  return events.filter((ev) => pick.get(schoolEventBaseId(ev)) === ev);
}

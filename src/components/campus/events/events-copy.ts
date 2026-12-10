/**
 * Every new word on the Events tab, direction E: "For you" | "All events"
 * (Dec 8 2026). Plan: handoffs/2026-12-08-events-for-you/PLAN.md §3a.
 *
 * One place for the words, so a scan of this file is the word check:
 * no banned words here (see §8), not even in comments.
 *
 * The second view is "All events" (5 of 5 fresh viewers picked it over the
 * boards' old name). The filter chip "From clubs" lives in
 * ../tonight/tonight-view.ts (TONIGHT_COPY.filters.clubs), the chips' owner.
 *
 * Pure: no imports, no React.
 */
export const EVENTS_COPY = {
  forYou: "For you",
  /** The switch's right half and the end button. N hides while it isn't known yet. */
  allEvents: (n: number | null): string => (n === null ? "All events" : `All events · ${n}`),
  /** The switch's tablist label: "How to see events, today to Mon 14". */
  switchLabel: (lastShort: string): string => `How to see events, today to ${lastShort}`,

  // For you shelves (h2s).
  yourClubs: "Your clubs.",
  tonight: "Tonight.",
  moreFromClubs: "More from clubs.",
  /** The "Later" chip's list heading in All events. */
  later: "Later.",

  // A pick row's reason line: only the viewer's own tie to the club.
  reasonMember: "Your club",
  reasonFollow: (club: string): string => `You follow ${club}`,

  endLine: "That's all for you.",
  noPicks: "Join or follow a club and its events show up here.",
  findClubs: "Find clubs",

  // All events, the day heading's sub line.
  /** "Nothing on today, so here's Wed." when today is empty and the view opened on a later day. */
  movedDay: (shortWeekday: string): string => `Nothing on today, so here's ${shortWeekday}.`,
  /** "Tuesday, Dec 8 · 12 on" */
  dayLine: (dateLabel: string, n: number): string => `${dateLabel} · ${n} on`,
  emptyDay: (weekday: string): string => `Nothing on ${weekday} yet.`,

  // The day strip.
  today: "Today",
  laterChip: "Later",
  /** The chip's face: "Tue 8 · 12 on", "Today · 0 on", "Later · 3 on". */
  stripDay: (short: string, n: number): string => `${short} · ${n} on`,
  /**
   * The chip's spoken label. It starts with the chip's face, so the name a
   * voice-control user reads off the screen works (WCAG 2.5.3), then adds
   * the long date when it says more: "Tue 8 · 12 on, Tuesday, Dec 8",
   * "Today · 4 on, Tuesday, Dec 8" (the long day's own "Today, " is not
   * said twice), "Later · 3 on" (long and short are the same word).
   */
  stripDaySpoken: (short: string, long: string, n: number): string => {
    const face = `${short} · ${n} on`;
    if (long === short) return face;
    const more = long.startsWith(`${short}, `) ? long.slice(short.length + 2) : long;
    return `${face}, ${more}`;
  },

  /**
   * A folded school repeat: "3 times Tue". The caller passes "today" only
   * when the day IS today, so another day never reads "today".
   */
  foldLine: (n: number, day: string): string => `${n} times ${day}`,
} as const;

export type EventsCopy = typeof EVENTS_COPY;

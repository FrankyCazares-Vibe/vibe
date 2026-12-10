/**
 * The Events tab's decisions (direction E, Dec 8 2026), pure so they are
 * unit-tested: which view and day the tab opens on (locked once, plan C9),
 * which day is shown when the chosen one is gone, when the "Nothing on
 * today, so here's Wed." line may show, what a deep link changes
 * (`planReveal`), and what "All in Events" changes (`planOpenAll`).
 * `use-events-tab.ts` only holds the state and calls these.
 *
 * Plan: handoffs/2026-12-08-events-for-you/PLAN.md §4a and §6 (batch 2C).
 *
 * PRECEDENCE. The student's (or a deep link's) choice is kept apart from
 * the locked default: `chosen ?? locked`. So a deep link always beats the
 * default, and the default never overwrites a deep link, whichever lands
 * first.
 *
 * PURE: type imports plus ./all-events-view and ./for-you-view. No React.
 */
import { buildAllEvents, dayOfEvent, openingDay, type AllEventsModel } from "./all-events-view";
import { defaultView, forYouCounts, type ForYouModel } from "./for-you-view";
import type { TonightFilter } from "../tonight/types";

export type EventsView = "for-you" | "all";

/** The default, set once per campus mount on the first ready render (C9). */
export type LockedDefaults = { view: EventsView; day: string; moved: boolean };

/** The student's own choices (and a deep link's). Null means "use the locked default". */
export type Chosen = { view: EventsView | null; day: string | null };

/** The default view and opening day, from the model and picks at the first ready render. */
export function lockDefaults(input: { model: AllEventsModel; picks: ForYouModel }): LockedDefaults {
  // Called only once ready, so defaultView never answers null here.
  // Dec 10, 2026: an event that fits the viewer's kinds also opens For you,
  // so a brand-new student with no follows sees their picks first.
  const view = defaultView({ ready: true, ...forYouCounts(input.picks) }) ?? "all";
  const open = openingDay(input.model);
  return { view, day: open.key, moved: open.moved };
}

/** The view on screen: the student's choice, else the locked default, else null (not ready). */
export function resolveView(chosen: Chosen, locked: LockedDefaults | null): EventsView | null {
  return chosen.view ?? locked?.view ?? null;
}

/**
 * The day on screen: the chosen day, else the locked opening day; when that
 * key isn't a chip of the model any more (the clock crossed midnight, "Later"
 * left under a filter, its only event was cancelled), the opening day now.
 */
export function shownDay(input: { chosen: Chosen; locked: LockedDefaults | null; model: AllEventsModel }): string {
  const { chosen, locked, model } = input;
  const want = chosen.day ?? locked?.day ?? null;
  if (want !== null && model.days.some((d) => d.key === want)) return want;
  return openingDay(model).key;
}

/**
 * "Nothing on today, so here's Wed." shows only while the student hasn't
 * picked a day, the shown day is the locked opening day, that day isn't
 * today, and today has nothing under the current filter. Computed live, so
 * it never sits over a today that a chip change just filled.
 */
export function movedNow(input: {
  chosen: Chosen;
  locked: LockedDefaults | null;
  shownKey: string;
  model: AllEventsModel;
}): boolean {
  const { chosen, locked, shownKey, model } = input;
  if (chosen.day !== null || locked === null || shownKey !== locked.day) return false;
  const today = model.days.find((d) => d.isToday);
  return today !== undefined && today.key !== shownKey && today.count === 0;
}

/** What a deep link to a club event changes. `next` null means "leave the tab as it is". */
export type RevealPlan = {
  found: boolean;
  next: { view: "all"; filter: TonightFilter; day: string } | null;
};

/** True when For you draws that event's row (Your clubs or More from clubs). */
function inPicks(picks: ForYouModel, id: string): boolean {
  return picks.yours.some((p) => p.ev.id === id) || picks.more.some((p) => p.ev.id === id);
}

/**
 * The one way to make a club event's `#event-<id>` anchor exist:
 * 1. On For you with the event in its lists: no change.
 * 2. Otherwise All events, on the event's day. A "School" filter would hide
 *    it, so it becomes "All"; "From clubs" keeps it, so it stays.
 * 3. An id in neither view: not found, no change (the caller still reports
 *    the highlight as done).
 * `modelFor(filter)` gives the All events model under a filter (the hook
 * reuses its current one when the filter matches).
 */
export function planReveal(input: {
  id: string;
  view: EventsView | null;
  filter: TonightFilter;
  picks: ForYouModel;
  modelFor: (filter: TonightFilter) => AllEventsModel;
}): RevealPlan {
  const { id, view, picks } = input;
  if (view === "for-you" && inPicks(picks, id)) return { found: true, next: null };
  const filter: TonightFilter = input.filter === "school" ? "all" : input.filter;
  const day = dayOfEvent(input.modelFor(filter), id);
  if (day === null) return { found: false, next: null };
  return { found: true, next: { view: "all", filter, day } };
}

/**
 * "All in Events" (the phone's Tonight sheet): All events, the "All" chip,
 * on the opening day as on load, so an empty today moves on to the next
 * day with rows and says so. The student asked for this, so the locked
 * opening day is re-taken from the "All" model; the locked view is kept.
 * Before the lock there is nothing to re-take: the lock will land there.
 */
export function planOpenAll(input: {
  locked: LockedDefaults | null;
  modelAll: AllEventsModel;
}): { chosen: Chosen; filter: TonightFilter; locked: LockedDefaults | null } {
  const { locked, modelAll } = input;
  const open = openingDay(modelAll);
  return {
    chosen: { view: "all", day: null },
    filter: "all",
    locked: locked === null ? null : { view: locked.view, day: open.key, moved: open.moved },
  };
}

/** The All events model for one filter (re-exported for the hook, so it has one import path). */
export function modelOf(input: Omit<Parameters<typeof buildAllEvents>[0], "filter">, filter: TonightFilter): AllEventsModel {
  return buildAllEvents({ ...input, filter });
}

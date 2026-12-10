"use client";

/**
 * useEventsTab(): one brain for the phone and desktop Events tabs
 * (direction E, Dec 8 2026). It holds the state; every decision lives in
 * the pure ./events-tab-state.ts. Plan: PLAN.md §4a.
 *
 * - `ready`: events loaded, the relations read settled (a failure counts),
 *   school answered and the clock hydrated. Nothing is decided before it.
 * - LOCK (C9): on the first ready render the default view and opening day
 *   are set DURING RENDER (React's "adjust state while rendering"), never in
 *   an effect, so they exist before any deep-link effect runs. The student's
 *   choices and `reveal` write `chosen`, which always wins over the lock.
 * - RESET: a new `resetKey` (the phone's campus URL) clears the choices, the
 *   lock and the filter during render. The desktop remounts instead.
 * - `reveal(id)` is identity-stable: it reads the latest state through a
 *   ref, so an effect that calls it isn't re-run (and its rAFs aren't
 *   cancelled) by the re-render its own setState causes.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { CampusEvent } from "@/app/campus/campus-home";

import type { AllEventsModel } from "./all-events-view";
import {
  lockDefaults,
  modelOf,
  movedNow,
  planOpenAll,
  planReveal,
  resolveView,
  shownDay,
  type Chosen,
  type EventsView,
  type LockedDefaults,
} from "./events-tab-state";
import { splitForYou, type ClubRelations, type ForYouModel } from "./for-you-view";
import { useViewerKinds } from "../use-viewer-kinds";
import type { SchoolEventsState, TonightFilter } from "../tonight/types";

export type UseEventsTabInput = {
  /** The club events read; null while it hasn't answered. */
  events: CampusEvent[] | null;
  school: SchoolEventsState;
  relations: ClubRelations;
  /** useCampusNow(300_000): 0 before hydration. */
  now: number;
  /** Changes with the campus on screen (the phone's events URL); a constant on desktop. */
  resetKey: string;
};

export type EventsTab = {
  ready: boolean;
  /** Null until ready. */
  view: EventsView | null;
  setView: (view: EventsView) => void;
  /** "all" whenever school is off. */
  filter: TonightFilter;
  setFilter: (filter: TonightFilter) => void;
  /** The day chip on screen (a key of `model.days`). */
  day: string;
  setDay: (key: string) => void;
  /** True while "Nothing on today, so here's Wed." is still true. */
  moved: boolean;
  model: AllEventsModel;
  picks: ForYouModel;
  /** The relations read answered: only then may For you say "no picks". */
  picksKnown: boolean;
  /** The "· N" on the switch and the end button; null until ready. */
  allCount: number | null;
  /** Make a club event's `#event-<id>` anchor exist. False when it's in neither view. */
  reveal: (id: string) => boolean;
  /** All events, the "All" chip, the opening day (the Tonight sheet's "All in Events"). */
  openAll: () => void;
};

const NO_CHOICE: Chosen = { view: null, day: null };
const NO_EVENTS: CampusEvent[] = [];

export function useEventsTab({ events, school, relations, now, resetKey }: UseEventsTabInput): EventsTab {
  const [chosen, setChosen] = useState<Chosen>(NO_CHOICE);
  const [locked, setLocked] = useState<LockedDefaults | null>(null);
  const [filterState, setFilterState] = useState<TonightFilter>("all");
  const [keyFor, setKeyFor] = useState(resetKey);

  // Another campus: start again. Adjusted during render, in the same commit
  // as the caller's own campus reset (which empties `events`), so nothing is
  // locked from the last campus's rows.
  let resetting = false;
  if (keyFor !== resetKey) {
    setKeyFor(resetKey);
    setChosen(NO_CHOICE);
    setLocked(null);
    setFilterState("all");
    resetting = true;
  }

  // The student's own kinds (owner-only read): "More from clubs" puts clubs
  // that fit them first, and a fit can open For you. Waited for (a failed
  // read counts as settled, with none) so the lock below sees them.
  const viewer = useViewerKinds();
  const ready =
    events !== null && relations.status !== "loading" && school.status === "ready" && now !== 0 && viewer.known;
  const filter: TonightFilter = school.on ? filterState : "all";
  const clubs = events ?? NO_EVENTS;

  const base = useMemo(
    () => ({ clubs, school: school.events, sources: school.sources, schoolOn: school.on, now }),
    [clubs, school.events, school.sources, school.on, now],
  );
  const model = useMemo(() => modelOf(base, filter), [base, filter]);
  const viewerKinds = viewer.kinds;
  const picks = useMemo(
    () => splitForYou(clubs, relations, now, { viewerKinds }),
    [clubs, relations, now, viewerKinds],
  );

  // The lock (C9): once, on the first ready render, during render.
  let lockedNow = resetting ? null : locked;
  if (!resetting && ready && locked === null) {
    lockedNow = lockDefaults({ model, picks });
    setLocked(lockedNow);
  }

  const view = ready ? resolveView(chosen, lockedNow) : null;
  const day = shownDay({ chosen, locked: lockedNow, model });
  const moved = ready && view === "all" && movedNow({ chosen, locked: lockedNow, shownKey: day, model });

  // The latest state for the stable callbacks. Written in a layout effect,
  // which runs before every passive effect (a deep-link effect included).
  const latest = useRef({ view, filter, picks, model, base, locked: lockedNow });
  useLayoutEffect(() => {
    latest.current = { view, filter, picks, model, base, locked: lockedNow };
  });

  const reveal = useCallback((id: string): boolean => {
    const cur = latest.current;
    const plan = planReveal({
      id,
      view: cur.view,
      filter: cur.filter,
      picks: cur.picks,
      modelFor: (f) => (f === cur.filter ? cur.model : modelOf(cur.base, f)),
    });
    if (plan.next) {
      const next = plan.next;
      setChosen({ view: next.view, day: next.day });
      setFilterState(next.filter);
    }
    return plan.found;
  }, []);

  const openAll = useCallback(() => {
    const cur = latest.current;
    const modelAll = cur.filter === "all" ? cur.model : modelOf(cur.base, "all");
    const plan = planOpenAll({ locked: cur.locked, modelAll });
    setChosen(plan.chosen);
    setFilterState(plan.filter);
    if (plan.locked) setLocked(plan.locked);
  }, []);

  const setView = useCallback((v: EventsView) => setChosen((c) => ({ ...c, view: v })), []);
  const setDay = useCallback((key: string) => setChosen((c) => ({ ...c, day: key })), []);
  const setFilter = useCallback((f: TonightFilter) => setFilterState(f), []);

  return {
    ready,
    view,
    setView,
    filter,
    setFilter,
    day,
    setDay,
    moved,
    model,
    picks,
    picksKnown: relations.status === "ready",
    allCount: ready ? model.total : null,
    reveal,
    openAll,
  };
}

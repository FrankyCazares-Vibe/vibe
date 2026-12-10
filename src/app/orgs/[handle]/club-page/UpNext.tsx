"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type Ref } from "react";

import { EventCard, type CampusEvent } from "@/app/campus/campus-home";
import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import { CHECKIN_ERRORS } from "@/lib/events/event-checkin";
import { vibeRequest } from "@/lib/feedback/request";
import { toast } from "@/lib/feedback/toast";
import { AskVerifyButton } from "@/components/orgs/AskVerifyButton";
import { vbButton } from "@/components/ui/vibe-button";

import { SectionHead } from "./ClubHeader";
import { useClubEvents } from "./ClubEventsProvider";
import { DONE_KEY, HIDDEN_KEY, markedIds, readMarksRaw, setMark, subscribeMarks, type MarkKey } from "./up-next-memory";
import { pickUpNext, upNextFoldedLine, type UpNextPick } from "./up-next-steps";
import { UpNextSteps } from "./UpNextSteps";

/**
 * "Up next" (the club's view, wave 2, C9 item 7): the club's first upcoming
 * event, pinned above the tabs and drawn with the campus EventCard. It reads
 * the page's one events list (ClubEventsProvider), so an RSVP, an edit or a
 * cancel here shows in the Events tab too, and the other way round.
 *
 * Nothing while the list loads or when its read failed (the Events tab says
 * so), and nothing when no event is coming up, except a quiet line for the
 * officers who can post one with + (`officerHint`). No `data-event-anchor`
 * here: a `?event=` link scrolls to the Events tab's copy.
 *
 * THE OFFICERS' CARD (Oct 23, 2026; wave 3, B1). With `officerHint` (the
 * owner and officers of a club that isn't hidden) Up next is one card for
 * the whole night instead (UpNextSteps.tsx): the event the night is about,
 * which of its five steps it is on, and the next thing to do. Which event
 * is up-next-steps.ts's pick from this list and the officers' past read;
 * `latestPostAt` (the club's newest post) tells it a thank-you went up.
 * Members and visitors keep the event card above, unchanged.
 *
 * HIDE AND FINISH (Franky, Dec 7, 2026: "annoying seeing the up next thing
 * all the time without being able to hide it or finish it"). Anyone who
 * sees Up next can fold it to one line with Hide, per event: when Up next
 * moves to another event it opens again, since that is news. Officers also
 * get Finish on the steps card once the event has started, which skips
 * that event so the card moves on. Both are notes in this browser
 * (up-next-memory.ts), no database.
 */
export function UpNext({
  officerHint,
  canPostEvents,
  latestPostAt,
  orgId,
  orgHandle,
}: {
  officerHint: boolean;
  canPostEvents: boolean;
  /** The club's newest post's `created_at`; null when it has none. */
  latestPostAt?: string | null;
  /** The club, for the officers' past read; else read off its events. */
  orgId?: string;
  orgHandle?: string;
}) {
  const { events } = useClubEvents();
  if (events === null) return null;
  if (officerHint) {
    return (
      <OfficerUpNext
        events={events}
        canPostEvents={canPostEvents}
        latestPostAt={latestPostAt}
        orgId={orgId}
        orgHandle={orgHandle}
      />
    );
  }
  const next = events[0];
  return next ? <UpNextEventCard next={next} /> : null;
}

/** The members' and visitors' Up next: the campus event card. */
function UpNextEventCard({ next, sectionRef }: { next: CampusEvent; sectionRef?: Ref<HTMLElement> }) {
  const { refresh, remove, update, rev, rsvpAtHomeOnly } = useClubEvents();
  const now = useCampusNow(60_000);
  return (
    <UpNextSection ev={next} nowMs={now} sectionRef={sectionRef}>
      <EventCard
        // Keyed on the Events tab's changes (`rev.upnext`), so an RSVP made
        // there redraws this copy from the fresh list.
        key={`${next.id}:${rev.upnext}`}
        ev={next}
        onMutate={() => void refresh("upnext")}
        onRemoved={remove}
        onUpdated={(n) => update(n, "upnext")}
        visiting={rsvpAtHomeOnly}
        // The club page is Night in both looks.
        night
      />
    </UpNextSection>
  );
}

/** The ids in one of this browser's Up next notes; empty on the server and while hydrating. */
function useMarkedIds(key: MarkKey): Set<string> {
  const raw = useSyncExternalStore(
    subscribeMarks,
    () => readMarksRaw(key),
    () => null,
  );
  return useMemo(() => markedIds(raw), [raw]);
}

/**
 * Up next's frame: the "Up next." heading with Hide at its right, over the
 * card. Hidden, the row becomes one quiet line ("Up next · Blitz Night · Thu
 * 7 PM") and the button says Show. The card stays mounted under `hidden`,
 * so the toggle keeps focus and aria-controls always points at something.
 * It waits for the clock before it folds (0 on the server and while
 * hydrating), so the server's HTML and the first render agree.
 */
function UpNextSection({
  ev,
  nowMs,
  sectionRef,
  children,
}: {
  ev: { id: string; title: string; starts_at: string };
  nowMs: number;
  sectionRef?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  const hiddenIds = useMarkedIds(HIDDEN_KEY);
  const folded = nowMs > 0 && hiddenIds.has(ev.id);
  const bodyId = useId();
  return (
    // tabIndex -1: Finish hands focus here when the card it was on goes away.
    <section ref={sectionRef} tabIndex={-1} aria-label="Up next" style={{ marginTop: 18, outline: "none" }}>
      <div style={{ ...headRowStyle, marginBottom: folded ? 0 : 10 }}>
        {folded ? (
          <span style={foldedLineStyle}>{upNextFoldedLine(ev, nowMs)}</span>
        ) : (
          // The house heading (Dec 9, 2026, cohesion 2.2), not "UP NEXT".
          <SectionHead title="Up next." style={{ flex: "1 1 auto" }} />
        )}
        <button
          type="button"
          className={vbButton({ variant: "quiet", size: "sm" })}
          // The visible word first, so voice control still finds it (WCAG 2.5.3).
          aria-label={folded ? "Show Up next" : "Hide Up next"}
          aria-expanded={!folded}
          aria-controls={bodyId}
          onClick={() => setMark(HIDDEN_KEY, ev.id, !folded)}
          // Pulled out by its own padding, so the row stays the heading's
          // height and the word lines up with the card's right edge.
          style={{ margin: "-9px -8px -9px 0", flexShrink: 0 }}
        >
          {folded ? "Show" : "Hide"}
        </button>
      </div>
      <div id={bodyId} hidden={folded}>
        {children}
      </div>
    </section>
  );
}

const headRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
  minHeight: 28,
};

const foldedLineStyle: CSSProperties = {
  minWidth: 0,
  fontSize: 13,
  lineHeight: 1.4,
  color: "var(--ink-muted)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
};

function NoEventHint({
  canPostEvents,
  handle,
  landingRef,
}: {
  canPostEvents: boolean;
  /** The club's handle, for "Ask Vibe to verify"; null leaves the button out. */
  handle: string | null;
  landingRef?: Ref<HTMLElement>;
}) {
  const alone = canPostEvents || !handle;
  const line = (
    <p
      ref={landingRef as Ref<HTMLParagraphElement> | undefined}
      tabIndex={-1}
      style={{
        outline: "none",
        margin: alone ? "18px 0 0" : 0,
        padding: "12px 14px",
        borderRadius: 14,
        border: "1px dashed var(--hairline)",
        color: "var(--ink-2)",
        fontSize: 13.5,
        lineHeight: "19px",
      }}
    >
      {/* Only a club Vibe verified can post events (the + sheet's New event
          is off otherwise): review F6. */}
      {canPostEvents ? "No event coming up. Post one with +." : "No event coming up. Events need a verified club."}
    </p>
  );
  if (canPostEvents || !handle) return line;
  // "Ask Vibe to verify" under the line (Dec 10, 2026, walk R16): a club
  // started from the Clubs tab has no setup list, so this is where its
  // officers learn they need Vibe. The button reads its own state (asked
  // today, verified) and draws nothing for anyone the route won't answer.
  // On desktop the tools panel can show its own button beside this one; an
  // ask from either moves both (VERIFY_ASKED_EVENT in AskVerifyButton.tsx).
  return (
    <div style={{ display: "grid", gap: 10, marginTop: 18 }}>
      {line}
      <AskVerifyButton slug={handle} />
    </div>
  );
}

/**
 * The owner's and officers' Up next. It waits for the clock (0 until the
 * page is live in the browser) and for the past read's first answer, so the
 * card never opens on Going and jumps to Thank-you a moment later. The
 * minute clock moves it on by itself: Going becomes Check-in an hour before
 * the start, Thank-you an hour after the end.
 */
function OfficerUpNext({
  events,
  canPostEvents,
  latestPostAt,
  orgId,
  orgHandle,
}: {
  events: CampusEvent[];
  canPostEvents: boolean;
  latestPostAt: string | null | undefined;
  orgId: string | undefined;
  orgHandle: string | undefined;
}) {
  const { refresh } = useClubEvents();
  const now = useCampusNow(60_000);
  // The pick a dialog was opened on (review, Oct 23, 2026). While the event
  // form, the attendee list or the thank-you is open, the card stays on that
  // event though the clock or a re-read moves the night on: a new pick would
  // remount the card and throw the officer's draft away. Let go on close.
  const [held, setHeld] = useState<UpNextPick<CampusEvent> | null>(null);
  // The page's club, else the one its events belong to (every club event
  // carries it). With neither, there is no past read: nothing has ended.
  const clubId = orgId ?? events.find((e) => e.org_id)?.org_id ?? null;
  const { past, reread } = usePastEvents(clubId, events);
  // Events an officer finished in this browser: the pick skips them.
  const finished = useMarkedIds(DONE_KEY);
  // Finish takes away the card its button was on; focus lands on Up next
  // (or the hint) instead of falling to the page's top.
  const landingRef = useRef<HTMLElement | null>(null);
  const focusAfterFinish = useRef(false);
  useEffect(() => {
    if (!focusAfterFinish.current) return;
    focusAfterFinish.current = false;
    landingRef.current?.focus({ preventScroll: true });
  });

  const finish = useCallback((eventId: string) => {
    setMark(DONE_KEY, eventId, true);
    // No dialog is open when Finish is pressed; let go of any pick all the same.
    setHeld(null);
    focusAfterFinish.current = true;
    toast({
      // "Finished", the button's own word: the badge and the picker already say "Done".
      message: "Finished. Up next moves on.",
      button: {
        label: "Undo",
        onPress: () => {
          // The toast's button is about to go: focus comes back to Up next with the card.
          focusAfterFinish.current = true;
          setMark(DONE_KEY, eventId, false);
        },
      },
    });
  }, []);

  const changed = useCallback(() => {
    reread();
    void refresh("upnext");
  }, [reread, refresh]);

  // Back from the door screen with the browser's Back button: the page comes
  // back from the back-forward cache with the counts it left with.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) changed();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [changed]);

  if (now === 0 || past === null) return null;
  const pick = held ?? pickUpNext({ upcoming: events, past, nowMs: now, latestPostAt, finished });
  if (!pick) return <NoEventHint canPostEvents={canPostEvents} handle={orgHandle ?? null} landingRef={landingRef} />;
  const handle = orgHandle ?? pick.event.org?.handle ?? null;
  // Every club event names its club; without one the card has no link to
  // share or page to post on, so the plain card stands in.
  // It still skips what was finished, and still gives Finish's focus a place to land.
  if (!handle) {
    const plain = events.find((e) => !finished.has(e.id));
    return plain ? <UpNextEventCard next={plain} sectionRef={landingRef} /> : null;
  }
  return (
    <UpNextSection ev={pick.event} nowMs={now} sectionRef={landingRef}>
      {/* Keyed on the event: another event's card starts with no dialog open. */}
      <UpNextSteps
        key={pick.event.id}
        pick={pick}
        nowMs={now}
        handle={handle}
        onChanged={changed}
        onHold={(on) => setHeld(on ? pick : null)}
        onFinish={() => finish(pick.event.id)}
      />
    </UpNextSection>
  );
}

/**
 * The club's events that ended in the last 30 days, newest first (the
 * officers' read OrgPastEvents makes, five rows: the card only looks back
 * three days). Null until the first answer; a failed first read is an
 * empty list (the card still has the upcoming events), a failed re-read
 * keeps what it had. Read again whenever the upcoming list changes (an
 * event that ended while the page was open has left it by then) and on
 * `reread`. Only the newest read lands.
 */
function usePastEvents(
  orgId: string | null,
  upcoming: CampusEvent[],
): { past: CampusEvent[] | null; reread: () => void } {
  const [past, setPast] = useState<CampusEvent[] | null>(null);
  const [key, setKey] = useState(0);
  const seqRef = useRef(0);

  // The state is set in the answer's callback, never in the effect's own turn.
  useEffect(() => {
    if (!orgId) return;
    const seq = ++seqRef.current;
    void vibeRequest<{ events?: CampusEvent[] }>(
      `/api/events?org_id=${encodeURIComponent(orgId)}&when=past&limit=5`,
      { cache: "no-store", quiet: true, failure: CHECKIN_ERRORS.request_failed },
    ).then((r) => {
      if (seq !== seqRef.current) return;
      if (r.ok && Array.isArray(r.data.events)) setPast(r.data.events);
      else setPast((prev) => prev ?? []);
    });
    return () => {
      // Leaving, or a newer read: an answer still out is dropped.
      seqRef.current += 1;
    };
  }, [orgId, upcoming, key]);

  const reread = useCallback(() => setKey((k) => k + 1), []);
  return { past: orgId ? past : [], reread };
}

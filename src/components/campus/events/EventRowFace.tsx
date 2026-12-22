"use client";

/**
 * A club event as one compact row (Events tab, direction E, Dec 8 2026;
 * plan handoffs/2026-12-08-events-for-you/PLAN.md §4 and §4c).
 *
 * PRESENTATIONAL, rendered only by EventCard (campus-home.tsx), which stays
 * the one owner of the RSVP, the opened event, the officer menu and the
 * `#event-<id>` anchor. Everything live arrives here as a node or a string.
 *
 * Two shapes:
 * - "pick" (For you): the thumb (48, or 52 on the computer), then the club's
 *   name over the title, the when and place line, the reason ("Your club",
 *   "You follow Climbing Club") and the going line, then Going at the right.
 * - "slot" (All events, one day): a 64px time column, a 40px thumb, the text,
 *   then Going. The time is in its column, so the meta line is the place.
 *   An officer's check-in gets its own cell under the text and Going, so
 *   the pill isn't squeezed into the narrow text column on a 375px phone.
 *
 * The title is a button inside a `[data-face-title]` element, as on the
 * event face, so EventCard's `focusCard` puts focus back on it when the
 * opened event closes. A tap anywhere on the row that isn't one of its own
 * controls opens the event; the RSVP and check-in stop their own taps.
 *
 * No hooks, no state, no fetch. Type imports only from the app's pages.
 */
import type { ReactElement, ReactNode } from "react";

import { EventModeChips } from "@/components/events/EventModeChips";
import { MembersOnlyChip } from "@/components/events/MembersOnlyChip";

import "./events-tab.css";

export type EventRowVariant = "pick" | "slot";

export type EventRowFaceProps = {
  variant: EventRowVariant;
  /** The cover cropped square, the club's mark, or (no club) the event's icon tile. */
  thumb: ReactNode;
  /** The club's name over the title, or the maker's `@handle` on a legacy event with no club. */
  club: ReactNode | null;
  title: string;
  /** "Tomorrow · 8 to 10 PM", "Thu 14 · 6:30 PM". */
  when: string;
  place: string | null;
  /** The viewer's own tie to the club ("Your club"), on For you picks only. */
  reason?: string | null;
  /** "14 going" (from 5 up, or exact for the event's officers), or null. */
  goingLine?: string | null;
  /** The slot's time column: "8:00 PM", "All day". */
  time?: string;
  membersOnly: boolean;
  /** The By request / invited chips' words (`eventModeChipWords`, Dec 11, 2026); none or empty draws nothing. */
  modes?: readonly string[];
  /** The Going pill, the same element the card's footer draws. */
  rsvp: ReactNode;
  /** The one check-in node EventCard builds (it stops its own taps). Null draws nothing. */
  checkin: ReactNode;
  /** "RSVP works at home" while visiting another campus, else null. */
  awayNote: string | null;
  /** Friends going (Dec 21, 2026, SPEC section 2): EventCard's FriendsGoingForEvent, which draws nothing when nobody shows. */
  friends?: ReactNode;
  onOpen: () => void;
  /** The row's spoken name: the title and, when there is one, the club. */
  spoken: string;
};

export function EventRowFace(props: EventRowFaceProps): ReactElement {
  const { variant, thumb, club, title, when, place, reason, goingLine, time, membersOnly, modes, rsvp, checkin, awayNote, friends, onOpen, spoken } = props;
  const slot = variant === "slot";
  // The slot's time sits in its own column, so its meta line is the place;
  // a pick says when and where on one line.
  const meta = slot ? place : [when, place].filter((part): part is string => Boolean(part)).join(" · ");

  return (
    <article
      className={`ev-row ${slot ? "ev-row--slot" : "ev-row--pick"}`}
      aria-label={spoken}
      data-event-row={variant}
      onClick={onOpen}
    >
      {slot ? (
        <span className="ev-row-time">{time ?? ""}</span>
      ) : null}
      <span className="ev-row-thumb">{thumb}</span>
      <div className="ev-row-text">
        {club ? <div className="ev-row-club">{club}</div> : null}
        <h3 data-face-title="" className="ev-row-title">
          <button type="button" onClick={onOpen}>
            {title}
          </button>
        </h3>
        {meta ? <p className="ev-row-meta">{meta}</p> : null}
        {reason ? <p className="ev-row-why">{reason}</p> : null}
        {goingLine ? <p className="ev-row-meta">{goingLine}</p> : null}
        {awayNote ? <p className="ev-row-meta">{awayNote}</p> : null}
        {friends ?? null}
        {membersOnly ? (
          <div>
            <MembersOnlyChip size="row" style={{ marginTop: 4 }} />
          </div>
        ) : null}
        {modes && modes.length > 0 ? (
          <div>
            <EventModeChips words={modes} size="row" style={{ marginTop: 4 }} />
          </div>
        ) : null}
        {slot ? null : checkin}
      </div>
      {/* Its own taps never open the event: a tap on the pill's 44px hit
          area (the CSS's ::after) or the wrapper around it stops here. */}
      <div className="ev-row-rsvp" onClick={(e) => e.stopPropagation()}>
        {rsvp}
      </div>
      {slot && checkin ? <div className="ev-row-checkin">{checkin}</div> : null}
    </article>
  );
}

"use client";

/**
 * "For you" (Events tab, direction E, Dec 8 2026): three short lists of
 * compact rows, then the way out to All events.
 *
 *   Your clubs.        events from clubs you're in, then clubs you follow,
 *                      each with its honest reason ("Your club", "You follow X")
 *   Tonight.           the `tonight` slot (TonightSection, compact)
 *   More from clubs.   every other club event on campus (hidden when empty),
 *                      clubs that fit the viewer's own kinds first, with
 *                      "Fits Sports & fitness" (for-you-view.ts `reasonText`)
 *   That's all for you. [All events · N →]
 *
 * The "no picks" card shows only when the relations read answered
 * (`picksKnown`): after a failed read the no-picks line
 * could be false for a member, so neither the shelf nor the card shows.
 *
 * Club rows come from `renderClub` (EventCard with variant "pick"), so
 * EventCard stays the one owner of RSVP, the sheet, the officer menu and the
 * `#event-<id>` anchor; this file never imports it at runtime. Every club
 * event here is also in All events (one keep rule, for-you-view.ts).
 *
 * Plan: handoffs/2026-12-08-events-for-you/PLAN.md §4.
 */
import { useId, type ReactNode } from "react";

import type { CampusEvent } from "@/app/campus/campus-home";
import { Reveal } from "@/lib/motion/Reveal";

import { EVENTS_COPY } from "./events-copy";
import { reasonText, type ForYouModel, type Pick } from "./for-you-view";

import "./events-tab.css";

/** How a host draws one club row (EventCard in its compact variants). */
export type RenderClub = (
  ev: CampusEvent,
  variant: "pick" | "slot",
  reason: string | null,
  time?: string,
) => ReactNode;

export type ForYouViewProps = {
  picks: ForYouModel;
  /** The relations read answered ("ready"); only then may the no-picks card show. */
  picksKnown: boolean;
  /** TonightSection variant="compact" (it draws its own "Tonight." h2), or null. */
  tonight: ReactNode;
  /** The "· N" on the end button; null hides it. */
  allCount: number | null;
  onSeeAll: () => void;
  onFindClubs: () => void;
  renderClub: RenderClub;
  layout: "phone" | "desktop";
};

/** Rows past the first screenful mount as they are (no rise). */
const STILL_FROM = 8;

function Shelf({
  title,
  list,
  renderClub,
}: {
  title: string;
  list: readonly Pick[];
  renderClub: RenderClub;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="ev-shelf-h">
        {title}
      </h2>
      <ul className="ev-list">
        {list.map((pick, i) => (
          <li key={pick.ev.id}>
            <Reveal delayIndex={i} still={i >= STILL_FROM}>
              {renderClub(pick.ev, "pick", reasonText(pick))}
            </Reveal>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoPicks({ onFindClubs }: { onFindClubs: () => void }) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="ev-shelf-h">
        {EVENTS_COPY.yourClubs}
      </h2>
      <div className="ev-nopicks">
        <p>{EVENTS_COPY.noPicks}</p>
        <button type="button" className="ev-nopicks-btn vibe-press" onClick={onFindClubs}>
          {EVENTS_COPY.findClubs}
        </button>
      </div>
    </section>
  );
}

export function ForYouView({
  picks,
  picksKnown,
  tonight,
  allCount,
  onSeeAll,
  onFindClubs,
  renderClub,
  layout,
}: ForYouViewProps) {
  const label = EVENTS_COPY.allEvents(allCount);
  let yours: ReactNode = null;
  if (picksKnown) {
    yours =
      picks.yours.length > 0 ? (
        <Shelf title={EVENTS_COPY.yourClubs} list={picks.yours} renderClub={renderClub} />
      ) : (
        <NoPicks onFindClubs={onFindClubs} />
      );
  }
  return (
    <div className={`ev--${layout}`}>
      {yours}
      {tonight}
      {picks.more.length > 0 ? (
        <Shelf title={EVENTS_COPY.moreFromClubs} list={picks.more} renderClub={renderClub} />
      ) : null}
      <div className="ev-end">
        <p>{EVENTS_COPY.endLine}</p>
        <button type="button" className="ev-end-btn vibe-press" aria-label={label} onClick={onSeeAll}>
          {label} <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  );
}

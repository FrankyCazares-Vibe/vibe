"use client";

/**
 * "For you" on the Clubs tab (direction D, Dec 8 2026). Build spec: the
 * clubs-tab SPEC.md, "For you (order)".
 *
 *   You're invited.      (only with invites) Accept invite / Decline
 *   Your clubs.      2   phone: square tiles + "Start a club"
 *                        computer: the side card (YourClubsAside), not here
 *   Walk in this week.   N by Mon 14
 *   Anyone can come. From clubs you don't follow.
 *     event rows (the host's EventCard) and weekly meeting rows (Follow),
 *     clubs that fit the viewer's own kinds first ("Fits Arts & music")
 *     [6 more this week ⌄]
 *   That's your week.  [All clubs · 20 →]
 *
 * Walk-ins stay a still 2-row skeleton until the viewer's relations, the
 * events, the directory and the clock are all known (walk-ins.ts), so the
 * list never shows a club they follow under "From clubs you don't follow".
 * Event rows come from `renderWalkInEvent`, so EventCard stays the one owner
 * of Going, its counts, the visiting rules and the event sheet; this folder
 * never imports it.
 */
import { useId, useState, type ReactElement, type ReactNode } from "react";

import { LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { vbButton } from "@/components/ui/vibe-button";
import type { CampusEvent } from "@/app/campus/campus-home";
import { fitsLine } from "@/components/campus/events/for-you-view";
import { Reveal } from "@/lib/motion/Reveal";
import { inviteSubText, type OrgControlChange, type OrgDisplayState, type OrgRelation } from "@/lib/orgs/join-copy";
import { orgAssetProxyUrl } from "@/lib/org-asset-url";

import { ClubRow, ClubRowSkeleton } from "./ClubRow";
import { ClubTile, ClubTileSkeleton, StartClubTile } from "./ClubTile";
import { CLUBS_COPY } from "./clubs-copy";
import type { ClubsLayout } from "./ClubsViewSwitch";
import { MeetingRow } from "./MeetingRow";
import type { ClubInviteRow, ClubListRow } from "./types";
import { capWalkIns, type WalkInModel } from "./walk-ins";

import "./clubs-tab.css";

/** Rows past the first screenful mount as they are (no rise). */
const STILL_FROM = 8;

/** Which list a tap came from: a walk-in meeting's follow pins its row. */
export type RowChangeFrom = "walk-in" | "row";
export type RowChange = (orgId: string, prevState: OrgDisplayState, next: OrgControlChange, from: RowChangeFrom) => void;

export type ForYouClubsProps = {
  layout: ClubsLayout;
  isHome: boolean;
  /** The invites that still get an Accept row (already narrowed), null while loading. */
  invites: ClubInviteRow[] | null;
  invitesFailure: LoadFailure | null;
  inviteRelation: (row: ClubInviteRow) => OrgRelation;
  /** The phone's tiles; also the computer's when the host passes no side card. */
  showTiles: boolean;
  /** The tiles, members first; null while loading. */
  tiles: ClubListRow[] | null;
  tilesFailure: LoadFailure | null;
  /** "Thu 10" per club id, from the loaded events. */
  tileDays: ReadonlyMap<string, string>;
  walkIns: WalkInModel;
  rowRelation: (club: ClubListRow) => OrgRelation;
  onRowChange: RowChange;
  /**
   * Draws a walk-in event row. `reason` is "Fits Sports & fitness" when the
   * club matches one of the viewer's own kinds (walk-ins.ts `fit`), else null.
   */
  renderWalkInEvent: (ev: CampusEvent, reason: string | null) => ReactNode;
  allCount: number | null;
  onSeeAll: () => void;
  onStartClub: () => void;
  onRetry: () => void;
};

function Heading({ id, title, right }: { id: string; title: string; right?: string | null }): ReactElement {
  return (
    <div className="cl-head">
      <h2 id={id} className="cl-h">
        {title}
      </h2>
      {right ? <span className="cl-head-n">{right}</span> : null}
    </div>
  );
}

function Invites({ layout, invites, inviteRelation, onRowChange }: Pick<ForYouClubsProps, "layout" | "inviteRelation" | "onRowChange"> & { invites: ClubInviteRow[] }) {
  const headingId = useId();
  return (
    <section className="cl-section" aria-labelledby={headingId}>
      <Heading id={headingId} title={CLUBS_COPY.invited} />
      <ul className="cl-list">
        {invites.map((r, i) => (
          <li key={r.id}>
            <Reveal delayIndex={i} still={i >= STILL_FROM}>
              <ClubRow
                layout={layout}
                club={{
                  id: r.org.id,
                  handle: r.org.handle,
                  name: r.org.name ?? r.org.handle,
                  // The inbox sends the raw stored key: proxied here, once.
                  logo_url: orgAssetProxyUrl(r.org.handle, r.org.logo_url, "logo"),
                  verified: r.org.verified,
                }}
                meta={inviteSubText(r.invited_by?.name ?? null, r.expires_at)}
                relation={inviteRelation(r)}
                inviteId={r.id}
                onChange={(prev, next) => onRowChange(r.org.id, prev, next, "row")}
              />
            </Reveal>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tiles({ isHome, tiles, tilesFailure, tileDays, onStartClub, onRetry }: Pick<ForYouClubsProps, "isHome" | "tiles" | "tilesFailure" | "tileDays" | "onStartClub" | "onRetry">) {
  const headingId = useId();
  const start = isHome ? <StartClubTile shape="tile" onStart={onStartClub} /> : null;
  let body: ReactNode;
  if (tiles === null && tilesFailure) {
    body = <LoadFailed failure={tilesFailure} onRetry={onRetry} compact />;
  } else if (tiles === null) {
    body = (
      <div className="cl-tiles" role="status" aria-busy="true">
        <span className="cl-vh">{CLUBS_COPY.loading}</span>
        <ClubTileSkeleton />
        <ClubTileSkeleton />
      </div>
    );
  } else {
    body = (
      <>
        {tiles.length === 0 ? <p className="cl-sub">{CLUBS_COPY.yourClubsEmpty}</p> : null}
        {tiles.length > 0 || start ? (
          <ul className="cl-tiles">
            {tiles.map((c) => (
              <li key={c.id}>
                <ClubTile club={c} day={tileDays.get(c.id) ?? null} />
              </li>
            ))}
            {start ? <li>{start}</li> : null}
          </ul>
        ) : null}
      </>
    );
  }
  return (
    <section className="cl-section" aria-labelledby={headingId}>
      <Heading id={headingId} title={CLUBS_COPY.yourClubs} right={tiles && tiles.length > 0 ? String(tiles.length) : null} />
      {body}
    </section>
  );
}

function Chevron(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function WalkIns({ layout, walkIns, rowRelation, onRowChange, renderWalkInEvent, onRetry }: Pick<ForYouClubsProps, "layout" | "walkIns" | "rowRelation" | "onRowChange" | "renderWalkInEvent" | "onRetry">) {
  const headingId = useId();
  const listId = useId();
  const [opened, setOpened] = useState(false);

  let right: string | null = null;
  let body: ReactNode;
  if (walkIns.status === "failed") {
    body = <LoadFailed failure={{ message: CLUBS_COPY.walkInFailed }} onRetry={onRetry} compact />;
  } else if (walkIns.status === "loading") {
    body = (
      <div role="status" aria-busy="true">
        <span className="cl-vh">{CLUBS_COPY.loading}</span>
        <ClubRowSkeleton />
        <ClubRowSkeleton />
      </div>
    );
  } else if (walkIns.rows.length === 0) {
    body = <p className="cl-line">{CLUBS_COPY.walkInNone(walkIns.window.lastShort)}</p>;
  } else {
    right = CLUBS_COPY.walkInCount(walkIns.rows.length, walkIns.window.lastShort);
    const { shown, more } = capWalkIns(walkIns.rows, opened);
    const foldable = walkIns.rows.length > capWalkIns(walkIns.rows, false).shown.length;
    body = (
      <>
        <ul id={listId} className="cl-list cl-walk-list">
          {shown.map((row, i) => (
            <li key={row.clubId}>
              <Reveal delayIndex={i} still={i >= STILL_FROM}>
                {row.kind === "event" ? (
                  renderWalkInEvent(row.ev, fitsLine(row.fit))
                ) : (
                  <MeetingRow
                    layout={layout}
                    row={row}
                    relation={rowRelation(row.club)}
                    onChange={(prev, next) => onRowChange(row.clubId, prev, next, "walk-in")}
                  />
                )}
              </Reveal>
            </li>
          ))}
        </ul>
        {/* Opens the rest in place, once: no cap after opening, so the
            button goes (focus moves to the first row it opened). */}
        {foldable && !opened ? (
          <div className="cl-more">
            <button
              type="button"
              className={vbButton({ variant: "quiet", size: "sm", className: "cl-more-btn" })}
              aria-expanded={false}
              aria-controls={listId}
              onClick={() => {
                setOpened(true);
                requestAnimationFrame(() => {
                  const first = document.getElementById(listId)?.children[capWalkIns(walkIns.rows, false).shown.length];
                  first?.querySelector<HTMLElement>("a, button")?.focus({ preventScroll: false });
                });
              }}
            >
              {CLUBS_COPY.walkInMore(more)}
              <Chevron />
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section className="cl-section" aria-labelledby={headingId} aria-busy={walkIns.status === "loading" || undefined}>
      <Heading id={headingId} title={CLUBS_COPY.walkIn} right={right} />
      <p className="cl-sub">{CLUBS_COPY.walkInSub}</p>
      {body}
    </section>
  );
}

/** The For you view's main column. On the computer, "Your clubs." is the side card instead. */
export function ForYouClubs(props: ForYouClubsProps): ReactElement {
  const { layout, invites, invitesFailure, allCount, onSeeAll, onRetry } = props;
  const label = CLUBS_COPY.allClubs(allCount);
  return (
    <div className={`cl-tab cl--${layout}`}>
      {invites && invites.length > 0 ? (
        <Invites layout={layout} invites={invites} inviteRelation={props.inviteRelation} onRowChange={props.onRowChange} />
      ) : invites === null && invitesFailure ? (
        <LoadFailed failure={invitesFailure} onRetry={onRetry} compact />
      ) : null}
      {props.showTiles ? <Tiles {...props} /> : null}
      <WalkIns {...props} />
      <div className="cl-end">
        <p>{CLUBS_COPY.endLine}</p>
        <button
          type="button"
          className={vbButton({ variant: "secondary", className: "cl-end-btn" })}
          aria-label={label}
          onClick={onSeeAll}
        >
          {label} <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  );
}

/**
 * The computer's side card: the host's YourClubsPanel (each club's newest
 * Board line), drawn with this tab's head (`YourClubsAsideHeading`) and,
 * at its foot inside the card, "Start a club" (`YourClubsAsideFoot`).
 */
export function YourClubsAside({ panel }: { panel: ReactNode }): ReactElement {
  return (
    <aside className="cl-aside cl--desktop" aria-label={CLUBS_COPY.yourClubs}>
      {panel}
    </aside>
  );
}

/** The side card's head: "Your clubs." and, once known, the count at right. */
export function YourClubsAsideHeading({ count }: { count: number | null }): ReactElement {
  return (
    <div className="cl-head">
      <h2 className="cl-h">{CLUBS_COPY.yourClubs}</h2>
      {count ? <span className="cl-head-n">{count}</span> : null}
    </div>
  );
}

/** The side card's foot: "Start a club" at home, nothing while visiting (null: no foot). */
export function yourClubsAsideFoot(isHome: boolean, onStartClub: () => void): ReactNode {
  return isHome ? <StartClubTile shape="row" onStart={onStartClub} /> : null;
}

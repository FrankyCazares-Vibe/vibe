"use client";

/**
 * "Your clubs." on the phone (Clubs tab, direction D, Dec 8 2026): one
 * square tile per club, in a sideways row. Build spec: the clubs-tab
 * SPEC.md, "For you" item 2.
 *
 *   [56px mark]
 *   Sixty-Four      (name, up to 2 lines, centred)
 *   Chess
 *   Thu 10          (the club's next event in the loaded list, if any)
 *
 * A tile opens the club's page (not its Board: that is the Feed's
 * YourClubsRow). No unread dot: knowing what is new needs a read this tab
 * doesn't make. The dashed "Start a club" tile (home campus only) is the
 * last in the row; the computer's side card draws a row of the same shape.
 */
import Link from "next/link";
import type { ReactElement } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";

import { clubHref } from "./ClubRow";
import { CLUBS_COPY } from "./clubs-copy";

import "./clubs-tab.css";

export function ClubTile({
  club,
  day,
}: {
  club: { id: string; handle: string; name: string; logo_url: string | null };
  /** "Thu 10" / "Dec 24", or null when the club has nothing coming. */
  day: string | null;
}): ReactElement {
  return (
    <Link href={clubHref(club.handle)} className="cl-tile vibe-press" aria-label={day ? `${club.name}, ${day}` : club.name}>
      <ClubMark org={club} size={56} radius={14} />
      <span className="cl-tile-name" aria-hidden="true">
        {club.name}
      </span>
      {day ? (
        <span className="cl-tile-day" aria-hidden="true">
          {day}
        </span>
      ) : null}
    </Link>
  );
}

/** The plus, drawn with the stroke icons' weight. */
function PlusIcon(): ReactElement {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

/** The dashed "Start a club" tile (phone) or row (the computer's side card). */
export function StartClubTile({ onStart, shape }: { onStart: () => void; shape: "tile" | "row" }): ReactElement {
  if (shape === "row") {
    return (
      <button type="button" className="cl-start-row vibe-press" onClick={onStart}>
        <span className="cl-tile-add">
          <PlusIcon />
        </span>
        {CLUBS_COPY.startClub}
      </button>
    );
  }
  return (
    <button type="button" className="cl-tile vibe-press" onClick={onStart}>
      <span className="cl-tile-add">
        <PlusIcon />
      </span>
      <span className="cl-tile-name">{CLUBS_COPY.startClub}</span>
    </button>
  );
}

/** A loading tile: the mark's square, still. */
export function ClubTileSkeleton(): ReactElement {
  return (
    <span className="cl-tile" aria-hidden="true">
      <span className="cl-skel-tile" />
      <span className="cl-skel-bar" style={{ width: 48 }} />
    </span>
  );
}

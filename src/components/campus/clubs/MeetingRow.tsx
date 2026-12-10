"use client";

/**
 * A club's weekly meeting as a walk-in row (Clubs tab, "Walk in this
 * week.", direction D, Dec 8 2026). Build spec: the clubs-tab SPEC.md, "For
 * you" item 3, the MEETING row.
 *
 *   [mark] Latino Student Association (wraps)          [Follow]
 *          Weekly meeting
 *          Thu 10 · 7 PM · Campus Center 409   (plain meta, like event rows)
 *
 * No Going on a weekly meeting (call 4): the one action is Follow, the club
 * button's own follow slot (`OrgJoinControl` variant "follow_only"). After a
 * follow the row stays, showing "Following ✓", until the host reloads (the
 * tab pins it; walk-ins.ts `pinned`). The club's name opens its page; the
 * link stretches over the row, under the button.
 */
import Link from "next/link";
import type { ReactElement } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { OrgJoinControl } from "@/components/orgs/OrgJoinControl";
import type { OrgControlChange, OrgDisplayState, OrgRelation } from "@/lib/orgs/join-copy";

import { fitsLine } from "@/components/campus/events/for-you-view";

import { clubHref } from "./ClubRow";
import { CLUBS_COPY } from "./clubs-copy";
import type { ClubsLayout } from "./ClubsViewSwitch";
import type { WalkInMeetingRow } from "./walk-ins";

import "./clubs-tab.css";

export type MeetingRowProps = {
  layout: ClubsLayout;
  row: WalkInMeetingRow;
  relation: OrgRelation;
  onChange: (prevState: OrgDisplayState, next: OrgControlChange) => void;
};

export function MeetingRow({ layout, row, relation, onChange }: MeetingRowProps): ReactElement {
  const { club } = row;
  const rest = [row.time, row.place].filter((p) => p !== "");
  // "Fits <kind>" from the viewer's own picks (Dec 10, 2026), as event rows say it.
  const why = fitsLine(row.fit);
  return (
    <article className="cl-row" aria-label={CLUBS_COPY.meetingSpoken(club.name, row.meta)} data-walk-in="meeting">
      <span className="cl-row-mark">
        <ClubMark org={club} size={layout === "desktop" ? 52 : 48} radius={12} />
      </span>
      <div className="cl-row-text">
        <h3 className="cl-row-name">
          <Link href={clubHref(club.handle)} className="cl-row-link">
            {club.name}
          </Link>
          <ClubSeal verified={club.verified} size={13} />
        </h3>
        <p className="cl-row-title">{CLUBS_COPY.weeklyMeeting}</p>
        <p className="cl-row-meta">
          <span className="cl-row-day">{row.day}</span>
          {rest.length > 0 ? `${CLUBS_COPY.sep}${rest.join(CLUBS_COPY.sep)}` : null}
        </p>
        {why ? <p className="cl-row-why">{why}</p> : null}
      </div>
      <div className="cl-row-actions">
        <OrgJoinControl
          relation={relation}
          variant="follow_only"
          source="discover"
          onChange={(next) => onChange(relation.state, next)}
        />
      </div>
    </article>
  );
}

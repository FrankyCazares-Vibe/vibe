"use client";

/**
 * The Clubs tab, phone and computer (direction D, Dec 8 2026). Build spec:
 * the clubs-tab SPEC.md, "Shared component API". The host (CampusMobile on
 * the phone, campus-home's TabBody on the computer) reads the lists, the
 * events, the relations and the clock, and draws the walk-in event rows;
 * this file decides what shows where:
 *
 *   [ For you | All clubs · 20 ]
 *   For you:   You're invited. · Your clubs. · Walk in this week. · the end
 *   All clubs: search · chips · A to Z with letter headings
 *
 * It keeps its own fresher answers from taps (a follow repaints in place;
 * Join, Request, Accept and Decline also go up through `onClubChange`, and
 * the host reloads) until the lists come back changed. Nothing here reads
 * the network: no follower counts, nothing about other people.
 *
 * Default view: For you, except when the viewer has no invites, no clubs
 * and nothing to walk into, then All clubs. Decided once, after the data is
 * known; never flips after the student picks.
 */
import { useMemo, useState, type ReactElement, type ReactNode } from "react";

import type { CampusEvent } from "@/app/campus/campus-home";
import type { LoadFailure } from "@/components/feedback/LoadFailed";
import type { OrgControlChange, OrgDisplayState } from "@/lib/orgs/join-copy";

import { AllClubs, type ClubsSearch } from "./AllClubs";
import {
  acceptableInvites,
  clubRelationFor,
  inviteRelationFor,
  localRelationOf,
  narrowToCampus,
  yourClubs,
  type ClubChip,
} from "./all-clubs";
import { CLUBS_TAB_IDS, CLUBS_VIEW_PANEL_ID, ClubsViewSwitch, type ClubsView } from "./ClubsViewSwitch";
import { ForYouClubs, YourClubsAside, type RowChangeFrom } from "./ForYouClubs";
import type { ClubInviteRow, ClubListRow, ClubLocal, ClubRelations, OrgChange } from "./types";
import { buildWalkIns, clubsOnThisWeek, nextEventDays } from "./walk-ins";
import { useViewerKinds } from "../use-viewer-kinds";

import "./clubs-tab.css";

/** A list's failure: the host's LoadFailure (keeps "Back home" and Review Terms), or a plain line. */
export type ClubsLoadError = LoadFailure | string | null | undefined;

export type ClubsTabProps = {
  layout: "phone" | "desktop";
  /** Short campus name for "at Indianapolis". */
  campusLabel: string | null;
  /** False while visiting: no Start a club. */
  isHome: boolean;
  /**
   * The campus on screen while visiting (narrows following and invites to its
   * clubs). Optional: without it, a visit narrows to the clubs in `directory`.
   */
  campusId?: string | null;
  /** /api/orgs?filter=discover rows (null = loading). */
  directory: ClubListRow[] | null;
  /** /api/orgs?filter=following rows. */
  following: ClubListRow[] | null;
  /** /api/me/org-invites rows. */
  invites: ClubInviteRow[] | null;
  errors: { directory?: ClubsLoadError; following?: ClubsLoadError; invites?: ClubsLoadError };
  onRetry: () => void;
  /** The same facts OrgJoinControl reports today (became a member: bump the chat key). */
  onClubChange: (change: OrgChange) => void;
  /** /api/events?limit=200 for this campus. */
  events: CampusEvent[] | null;
  /** From useClubRelations. */
  relations: ClubRelations;
  /** Campus clock ms (useCampusNow); 0 = not hydrated, walk-ins stay loading. */
  now: number;
  /** EventCard variant "pick", anchorless; `reason` is "Fits <kind>" from the viewer's own picks, else null. */
  renderWalkInEvent: (ev: CampusEvent, reason: string | null) => ReactNode;
  onStartClub: () => void;
  search: ClubsSearch;
  /**
   * Desktop only: the host's <YourClubsPanel …/>, drawn with
   * `heading={(n) => <YourClubsAsideHeading count={n} />}` and
   * `foot={yourClubsAsideFoot(isHome, onStartClub)}` (ForYouClubs.tsx).
   */
  yourClubsPanel?: ReactNode;
};

function failureOf(e: ClubsLoadError): LoadFailure | null {
  if (!e) return null;
  return typeof e === "string" ? { message: e } : e;
}

/** What the lists say, as one string: a reload that changes nothing keeps the taps' answers. */
function listsKey(directory: ClubListRow[] | null, following: ClubListRow[] | null): string {
  const one = (rows: ClubListRow[] | null) =>
    rows === null ? "-" : rows.map((r) => `${r.id}:${r.join_state}:${r.org_follow_state ?? ""}:${r.role ?? ""}`).join(",");
  return `${one(directory)}|${one(following)}`;
}

const NO_LOCAL: Readonly<Record<string, ClubLocal>> = Object.freeze({});
const NO_PINS: ReadonlySet<string> = new Set();

export function ClubsTab(props: ClubsTabProps): ReactElement {
  const { layout, campusLabel, isHome, campusId, directory, following, invites, errors, onRetry, onClubChange, events, relations, now, renderWalkInEvent, onStartClub, search, yourClubsPanel } = props;

  const [picked, setPicked] = useState<ClubsView | null>(null);
  const [chip, setChip] = useState<ClubChip>("all");
  const [local, setLocal] = useState<Readonly<Record<string, ClubLocal>>>(NO_LOCAL);
  const [pinned, setPinned] = useState<ReadonlySet<string>>(NO_PINS);

  // Lists that came back changed carry the taps' answers: drop ours (and the
  // walk-in rows a follow kept on screen). Adjusted during render, so no
  // frame shows the stale paint.
  const key = listsKey(directory, following);
  const [seenKey, setSeenKey] = useState(key);
  if (seenKey !== key) {
    setSeenKey(key);
    setLocal(NO_LOCAL);
    setPinned(NO_PINS);
  }

  const localRel = (orgId: string) => localRelationOf(local[orgId]);
  const narrowed = narrowToCampus(!isHome, campusId ?? null, directory, following, invites);
  const inviteRows = narrowed.invites ? acceptableInvites(narrowed.invites, directory, following) : null;
  const tiles = yourClubs(narrowed.following, directory, localRel);
  const tileDays = useMemo(() => nextEventDays(events, now), [events, now]);
  const onThisWeek = useMemo(() => clubsOnThisWeek(events, directory, now), [events, directory, now]);
  // A failed directory read still lets the event walk-ins show (no meeting
  // rows then), never a skeleton that waits forever.
  const walkInClubs = directory ?? (errors.directory ? [] : null);
  // The student's own kinds (owner-only read): clubs that fit them walk in
  // first, with "Fits <kind>". Empty until read (or on a failed read).
  const { kinds: viewerKinds } = useViewerKinds();
  const walkIns = buildWalkIns({ events, clubs: walkInClubs, relations, now, local: localRel, pinned, viewerKinds });
  const allCount = directory ? directory.length : null;

  // The default view, once everything For you needs has answered.
  const ready =
    (following !== null || !!errors.following) &&
    (invites !== null || !!errors.invites) &&
    walkIns.status !== "loading";
  const nothingForYou =
    following !== null &&
    invites !== null &&
    (inviteRows?.length ?? 0) === 0 &&
    (tiles?.length ?? 0) === 0 &&
    walkIns.status === "ready" &&
    walkIns.rows.length === 0;
  if (picked === null && ready) setPicked(nothingForYou ? "all" : "for-you");
  const view: ClubsView = picked ?? "for-you";

  const onRowChange = (orgId: string, prevState: OrgDisplayState, next: OrgControlChange, from: RowChangeFrom) => {
    setLocal((l) => ({
      ...l,
      [orgId]: { state: next.state, following: next.state === "member" || next.following, role: next.role },
    }));
    if (from === "walk-in") setPinned((p) => new Set(p).add(orgId));
    onClubChange({ orgId, prevState, next });
  };
  const rowRelation = (club: ClubListRow) => clubRelationFor(club, local[club.id]);
  const inviteRelation = (row: ClubInviteRow) => inviteRelationFor(row, local[row.org.id]);

  const seeAll = () => {
    setPicked("all");
    // The All tab is already mounted: focus moves there, where the list starts.
    document.getElementById(CLUBS_TAB_IDS.all)?.focus();
  };

  const desktop = layout === "desktop";
  const sidePanel = desktop && yourClubsPanel != null;
  const panel =
    view === "for-you" ? (
      <ForYouClubs
        layout={layout}
        isHome={isHome}
        invites={inviteRows}
        invitesFailure={failureOf(errors.invites)}
        inviteRelation={inviteRelation}
        showTiles={!sidePanel}
        tiles={tiles}
        tilesFailure={failureOf(errors.following)}
        tileDays={tileDays}
        walkIns={walkIns}
        rowRelation={rowRelation}
        onRowChange={onRowChange}
        renderWalkInEvent={renderWalkInEvent}
        allCount={allCount}
        onSeeAll={seeAll}
        onStartClub={onStartClub}
        onRetry={onRetry}
      />
    ) : (
      <AllClubs
        layout={layout}
        isHome={isHome}
        campusLabel={campusLabel}
        directory={directory}
        directoryFailure={failureOf(errors.directory)}
        search={search}
        chip={chip}
        onChip={setChip}
        onThisWeek={onThisWeek}
        rowRelation={rowRelation}
        onRowChange={onRowChange}
        onStartClub={onStartClub}
        onRetry={onRetry}
      />
    );

  const main = (
    <>
      <ClubsViewSwitch value={view} onChange={setPicked} allCount={allCount} layout={layout} />
      <div id={CLUBS_VIEW_PANEL_ID} role="tabpanel" aria-labelledby={CLUBS_TAB_IDS[view]}>
        {panel}
      </div>
    </>
  );

  if (!desktop) return <div className="cl-tab cl--phone">{main}</div>;
  return (
    <div className="cl-desk cl--desktop">
      <div className="cl-main">{main}</div>
      {view === "for-you" && sidePanel ? (
        <YourClubsAside panel={yourClubsPanel} />
      ) : null}
    </div>
  );
}

"use client";

/**
 * "All clubs" on the Clubs tab (direction D, Dec 8 2026). Build spec: the
 * clubs-tab SPEC.md, "All clubs".
 *
 *   [ Search 20 clubs              × ]
 *   (All) (On this week) (Open to join)
 *   B
 *   [mark] Biology Club                          [Follow] (desktop: [Join])
 *          Meets Tue 6 PM · 34 members
 *   …                                                         A … Z index (> 30)
 *   Asking to join also follows the club.   (desktop, once)
 *   That's all 20 clubs at Indianapolis.
 *   [Don't see yours? Start a club]          (home campus only)
 *
 * Search is the host's: the server's `q` search, debounced and pinned to the
 * campus on screen. An empty query shows the loaded directory. The chips
 * narrow whichever list is shown. Rows rise in for the first screenful only.
 */
import { useId, useRef, type ReactElement, type ReactNode } from "react";

import { LoadFailed, type LoadFailure } from "@/components/feedback/LoadFailed";
import { vbButton } from "@/components/ui/vibe-button";
import { Reveal } from "@/lib/motion/Reveal";
import type { OrgRelation } from "@/lib/orgs/join-copy";

import {
  clubMetaLine,
  filterClubs,
  groupByLetter,
  showLetterIndex,
  type ClubChip,
} from "./all-clubs";
import { ClubRow, ClubRowSkeleton } from "./ClubRow";
import { CLUBS_COPY } from "./clubs-copy";
import type { ClubsLayout } from "./ClubsViewSwitch";
import type { RowChange } from "./ForYouClubs";
import type { ClubListRow } from "./types";

import "../tonight/tonight.css";
import "../tonight/tonight-events.css";
import "./clubs-tab.css";

/** Rows past the first screenful mount as they are (no rise). */
const STILL_FROM = 8;

const CHIP_ORDER: readonly ClubChip[] = ["all", "week", "open"];
const CHIP_WORDS: Readonly<Record<ClubChip, string>> = {
  all: CLUBS_COPY.chips.all,
  week: CLUBS_COPY.chips.onThisWeek,
  open: CLUBS_COPY.chips.open,
};
const LETTERS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", CLUBS_COPY.otherLetter];

export type ClubsSearch = { q: string; setQ: (q: string) => void; results: ClubListRow[] | null; loading: boolean };

export type AllClubsProps = {
  layout: ClubsLayout;
  isHome: boolean;
  campusLabel: string | null;
  directory: ClubListRow[] | null;
  directoryFailure: LoadFailure | null;
  search: ClubsSearch;
  chip: ClubChip;
  onChip: (chip: ClubChip) => void;
  /** Clubs with an event or a meeting anyone can walk into this week. */
  /** Null while the events or the clock load: the "On this week" chip shows the skeleton. */
  onThisWeek: ReadonlySet<string> | null;
  rowRelation: (club: ClubListRow) => OrgRelation;
  onRowChange: RowChange;
  onStartClub: () => void;
  onRetry: () => void;
};

function SearchIcon(): ReactElement {
  return (
    <svg className="cl-search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true">
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5L14 14" />
    </svg>
  );
}

function SearchField({ search, count }: { search: ClubsSearch; count: number | null }): ReactElement {
  const input = useRef<HTMLInputElement | null>(null);
  const words = CLUBS_COPY.search(count);
  return (
    <div className="cl-search" role="search">
      <SearchIcon />
      <input
        ref={input}
        type="search"
        className="cl-search-input"
        value={search.q}
        onChange={(e) => search.setQ(e.target.value)}
        placeholder={words}
        aria-label={words}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
      />
      {search.q !== "" ? (
        <button
          type="button"
          className="cl-search-clear"
          aria-label={CLUBS_COPY.searchClear}
          onClick={() => {
            search.setQ("");
            input.current?.focus();
          }}
        >
          <span aria-hidden="true">×</span>
        </button>
      ) : null}
    </div>
  );
}

function Chips({ value, onChange }: { value: ClubChip; onChange: (c: ClubChip) => void }): ReactElement {
  return (
    <div role="group" aria-label={CLUBS_COPY.chips.label} className="tonight-chips cl-chips">
      {CHIP_ORDER.map((key) => {
        const on = key === value;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            className="tonight-chip vibe-press vibe-toggle"
            onClick={() => {
              if (!on) onChange(key);
            }}
          >
            {CHIP_WORDS[key]}
          </button>
        );
      })}
    </div>
  );
}

function Skeleton(): ReactElement {
  return (
    <div role="status" aria-busy="true">
      <span className="cl-vh">{CLUBS_COPY.loading}</span>
      <ClubRowSkeleton />
      <ClubRowSkeleton />
      <ClubRowSkeleton />
    </div>
  );
}

/** The list a query shows: the server's answer, or (if that read gave nothing) the directory by name. */
function searched(q: string, search: ClubsSearch, directory: ClubListRow[] | null): ClubListRow[] | null {
  if (search.results) return search.results;
  if (search.loading || !directory) return null;
  const needle = q.toLocaleLowerCase();
  return directory.filter((r) => r.name.toLocaleLowerCase().includes(needle));
}

function LetterIndex({ present, idOf }: { present: ReadonlySet<string>; idOf: (letter: string) => string }): ReactElement {
  return (
    <nav aria-label={CLUBS_COPY.letterIndex}>
      <ul className="cl-index">
        {LETTERS.map((letter) => (
          <li key={letter}>
            <button
              type="button"
              className="cl-index-btn"
              disabled={!present.has(letter)}
              onClick={() => {
                const heading = document.getElementById(idOf(letter));
                if (!heading) return;
                heading.scrollIntoView({ block: "start" });
                heading.focus({ preventScroll: true });
              }}
            >
              {letter}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function AllClubs(props: AllClubsProps): ReactElement {
  const { layout, isHome, campusLabel, directory, directoryFailure, search, chip, onChip, onThisWeek, rowRelation, onRowChange, onStartClub, onRetry } = props;
  const base = useId();
  const idOf = (letter: string) => `${base}-letter-${letter === CLUBS_COPY.otherLetter ? "other" : letter}`;
  const q = search.q.trim();
  const count = directory ? directory.length : null;
  const startLink = (words: string) =>
    isHome ? (
      <button type="button" className={vbButton({ variant: "quiet", size: "sm", className: "cl-start-link" })} onClick={onStartClub}>
        {words}
      </button>
    ) : null;

  // First load failed: the line and Retry in the list's place. A failed
  // refresh keeps the loaded list (the host never wipes it).
  if (!directory && directoryFailure) {
    return (
      <div className={`cl-tab cl--${layout}`}>
        <LoadFailed failure={directoryFailure} onRetry={onRetry} />
      </div>
    );
  }
  // A campus with no clubs at all: no search, no chips, one line.
  if (directory && directory.length === 0 && q === "") {
    return (
      <div className={`cl-tab cl--${layout}`}>
        <p className="cl-line">{CLUBS_COPY.noneHere}</p>
        {isHome ? (
          <div>
            <button type="button" className={vbButton({ variant: "secondary" })} onClick={onStartClub}>
              {CLUBS_COPY.startClub}
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  const shownBase = q === "" ? directory : searched(q, search, directory);
  const weekLoading = chip === "week" && onThisWeek === null;
  const shown = shownBase && !weekLoading ? filterClubs(shownBase, chip, onThisWeek ?? new Set<string>()) : null;

  let body: ReactNode;
  if (!shown) {
    body = <Skeleton />;
  } else if (shown.length === 0) {
    const line = q !== "" ? CLUBS_COPY.noMatch(q) : chip === "week" ? CLUBS_COPY.noneOnThisWeek : CLUBS_COPY.noneOpen;
    body = <p className="cl-line">{line}</p>;
  } else {
    const groups = groupByLetter(shown);
    const indexed = showLetterIndex(shown.length);
    let at = 0;
    body = (
      <div className={indexed ? "cl-all-body cl-all-body--indexed" : "cl-all-body"}>
        <div>
          {groups.map((g) => (
            <section key={g.letter} className="cl-group" aria-labelledby={idOf(g.letter)}>
              <h2 id={idOf(g.letter)} className="cl-letter" tabIndex={-1}>
                {g.letter}
              </h2>
              <ul className="cl-list">
                {g.rows.map((club) => {
                  const i = at++;
                  return (
                    <li key={club.id}>
                      <Reveal delayIndex={i} still={i >= STILL_FROM}>
                        <ClubRow
                          layout={layout}
                          club={club}
                          meta={clubMetaLine(club)}
                          relation={rowRelation(club)}
                          onChange={(prev, next) => onRowChange(club.id, prev, next, "row")}
                        />
                      </Reveal>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {layout === "desktop" ? <p className="cl-note">{CLUBS_COPY.joinAlsoFollows}</p> : null}
        </div>
        {indexed ? <LetterIndex present={new Set(groups.map((g) => g.letter))} idOf={idOf} /> : null}
      </div>
    );
  }

  const atEnd = shown && shown.length > 0 && q === "" && chip === "all" && count !== null;
  return (
    <div className={`cl-tab cl--${layout}`}>
      <SearchField search={search} count={count} />
      <Chips value={chip} onChange={onChip} />
      {body}
      {atEnd ? (
        <div className="cl-end">
          <p>{CLUBS_COPY.allEnd(count, campusLabel)}</p>
          {startLink(`${CLUBS_COPY.dontSeeYours} ${CLUBS_COPY.startClub}`)}
        </div>
      ) : null}
    </div>
  );
}


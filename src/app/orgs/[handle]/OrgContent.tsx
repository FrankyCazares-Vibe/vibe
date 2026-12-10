"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import "@/components/campus/events/events-tab.css";

import { keepInView } from "./linked-event";

export type ClubTab = "posts" | "events" | "board";

const TABS: ReadonlyArray<{ id: ClubTab; label: string }> = [
  { id: "posts", label: "Posts" },
  { id: "events", label: "Events" },
  { id: "board", label: "Board" },
];

/**
 * The tab the address asks for (the club's view, wave 2, C9):
 * `?tab=posts|events|board`, and `?event=<id>` (a calendar link; Oct 19,
 * 2026, critique D13) always means Events, or the card it scrolls to would
 * be hidden. Anything else opens on Posts.
 */
export function tabFromAddress(tab: string | null, event: string | null): ClubTab {
  if (event) return "events";
  return tab === "events" || tab === "board" ? tab : "posts";
}

/**
 * The tab a link asked for by name, which the page then brings into view
 * (Dec 10, 2026, re-walk N9): `?tab=board` from a Board notice or push, and
 * `?tab=events` from Club tools' "Past events and who came". The club's
 * header (Up next, the event card) is tall enough that on a phone the tabs
 * opened under the bottom bar. Null for no `?tab=`, for Posts (the page's
 * own start) and for an `?event=` link, which scrolls to its card itself
 * (linked-event.tsx).
 */
export function tabToShow(tab: string | null, event: string | null): ClubTab | null {
  if (event) return null;
  return tab === "events" || tab === "board" ? tab : null;
}

/** Below this the page counts as opened at its top. */
export const OPENED_AT_TOP_PX = 40;

/**
 * Whether to bring the tabs up now. The page's first address does so only
 * when the page opened at its top: if the browser itself put the person back
 * lower down (its own scroll restoration, as on a reload or a page from the
 * back-forward cache), that place stays. A later move on the same page (a
 * tap on a link to `?tab=…`) always does.
 *
 * App Router Back is not covered: Next does not restore the scroll there, so
 * the page opens at 0 and Back to a `?tab=board` address lands on the tabs,
 * not on the person's old place.
 */
export function shouldShowTabs(target: ClubTab | null, openedAtTop: boolean, addressMoved: boolean): boolean {
  return target !== null && (openedAtTop || addressMoved);
}

/**
 * The switch's track and lit third in Night's values. events-tab.css sets
 * them on :root from the app's look, so in Light they would be cream; the
 * club page is a night island in both looks, so they are set here, where
 * `--scrim-rgb` is already the island's.
 */
const NIGHT_SWITCH: CSSProperties = {
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  marginTop: 22,
  ["--ev-seg" as string]: "rgba(var(--scrim-rgb), 0.07)",
  ["--ev-seg-on" as string]: "rgba(var(--scrim-rgb), 0.10)",
  ["--ev-seg-ring" as string]: "rgba(var(--scrim-rgb), 0.42)",
  // A little air above the tabs when a link brings them to the top.
  scrollMarginTop: 12,
};

/**
 * The club page's tabs, Posts | Events | Board, on phone and desktop alike.
 * Since Dec 9, 2026 (cohesion 2.11) they are the Events and Clubs tabs' own
 * switch, `.ev-switch` from events-tab.css (one pill track, the picked third
 * lit), in place of the old underline tabs. The panels are handed in
 * as ReactNodes so the server page renders them with its full data context;
 * this shell owns only which one shows.
 *
 * Every panel stays mounted and the others are `hidden`, at every width: the
 * Events tab's two lists both answer a `?event=` link (linked-event.tsx),
 * and a switch back keeps a list where the student left it. The address
 * picks the first tab; a later move to `?tab=…` on the same page (Club
 * tools' "Past events and who came") switches it too.
 *
 * "Report this club" lived in the old About column; it is in More about us
 * now (club-page/MoreAboutUs.tsx), with the same rules.
 */
export function OrgContent({
  posts,
  events,
  board,
}: {
  posts: ReactNode;
  events: ReactNode;
  board: ReactNode;
}) {
  const params = useSearchParams();
  const wanted = tabFromAddress(params.get("tab"), params.get("event"));
  const [seen, setSeen] = useState<ClubTab>(wanted);
  const [tab, setTab] = useState<ClubTab>(wanted);
  if (wanted !== seen) {
    setSeen(wanted);
    setTab(wanted);
  }
  const baseId = useId();
  const tabRefs = useRef<Partial<Record<ClubTab, HTMLButtonElement | null>>>({});

  // A link that names the Board or Events brings the tabs to the top of the
  // screen, with the panel under them (re-walk N9). Instant, then held there
  // while Up next and the lists draw above (keepInView), until the person
  // scrolls, taps or presses a key themselves.
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const target = tabToShow(params.get("tab"), params.get("event"));
  const opened = useRef<{ target: ClubTab | null; atTop: boolean | null; moved: boolean }>({
    target,
    atTop: null,
    moved: false,
  });
  useEffect(() => {
    const o = opened.current;
    // Read once, at the first run (React's dev double run reads the same).
    if (o.atTop === null) o.atTop = window.scrollY <= OPENED_AT_TOP_PX;
    if (target !== o.target) o.moved = true;
    const el = tablistRef.current;
    if (!el || !shouldShowTabs(target, o.atTop, o.moved)) return;
    const place = () => el.scrollIntoView({ block: "start", behavior: "auto" });
    place();
    const stop = keepInView(el, place);
    return () => void stop();
  }, [target]);

  // Arrow keys move along the tabs (WAI-ARIA tabs, automatic activation).
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = TABS.findIndex((t) => t.id === tab);
    let to = -1;
    if (e.key === "ArrowRight") to = (at + 1) % TABS.length;
    else if (e.key === "ArrowLeft") to = (at - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = TABS.length - 1;
    if (to < 0) return;
    e.preventDefault();
    const next = TABS[to].id;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const panels: Record<ClubTab, ReactNode> = { posts, events, board };
  return (
    <div className="vibe-org-content" data-tab={tab}>
      <div ref={tablistRef} role="tablist" aria-label="Club page" className="ev-switch" style={NIGHT_SWITCH}>
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              tabRefs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${baseId}-${t.id}-tab`}
            aria-selected={tab === t.id}
            aria-controls={`${baseId}-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            className="ev-switch-tab vibe-press"
            onClick={() => setTab(t.id)}
            onKeyDown={onKeyDown}
          >
            {t.label}
          </button>
        ))}
      </div>
      {TABS.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${baseId}-${t.id}`}
          aria-labelledby={`${baseId}-${t.id}-tab`}
          hidden={tab !== t.id}
          className="vibe-club-panel"
          // `display` follows `hidden` too, so an inline flex never shows a
          // panel the attribute hides.
          style={{
            marginTop: 16,
            display: tab === t.id ? "flex" : "none",
            flexDirection: "column",
            gap: 16,
            minWidth: 0,
          }}
        >
          {panels[t.id]}
        </div>
      ))}
    </div>
  );
}

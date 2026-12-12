"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";

import { activeMobileTab, isClubPath, type MobileTabHref } from "@/components/mobile/mobile-tab-active";
import { ClubSwitcherSheet } from "@/components/orgs/ClubSwitcherSheet";
import { OttoPlanet } from "@/components/otto/planet/OttoPlanet";
import { ClubLogo } from "@/components/profile/ClubFlair";
import { useLongPress } from "@/lib/hooks/use-long-press";
import { glideMarker } from "@/lib/motion/nav-glide";
import { navTransitionTypes, StayPut } from "@/lib/motion/page-transition";
import { SPRING_SNAPPY } from "@/lib/motion/springs";
import { sameHandle, setSwitchedClub, useClubsYouRun, useSwitchedClub } from "@/lib/orgs/club-switch";
import { ottoHref, useDeskAs } from "@/lib/otto/desk-as";
import {
  badgeText,
  getBadgeSnapshot,
  getServerBadgeSnapshot,
  markActivitySeen,
  subscribeBadge,
  unreadMessagesLabel,
} from "@/lib/pwa/badge";

/**
 * Bottom tab bar — the only mobile chrome. Renders from any mobile page
 * (MobileShell wraps every forked route; CampusAppShell also renders it
 * for the routes that still use the legacy shell-with-media-query path
 * during the migration to per-route forks).
 *
 * iOS-native pattern: per-screen headers live inside each page so they
 * can match that page's vibe (e.g. campus's crimson banner, otto's
 * hero, profile's cover). No top brand bar, no slide-in hamburger sheet
 * — those were holdover web patterns. Settings + Admin are reached
 * from the Profile tab.
 *
 * Visibility is owned by the `.vibe-mobile-tabbar` class — `display:
 * none` by default, `display: grid` only inside @media (max-width:
 * 899px). Desktop never shows it. Server pages can render it
 * directly: it is `display: none` above 899px, so it needs no
 * useIsMobile fork (see /orgs/[handle], /plus).
 *
 * Which tab lights lives in `mobile-tab-active.ts`: the five tabs by
 * exact match or subpath, plus the routes filed under one of them (a
 * club page under Campus, /plus under Profile).
 *
 * The club switch (wave 2, WAVE2-DESIGN.md C4): hold Profile and the
 * switcher sheet opens. Switched to a club, the Profile tab goes to that
 * club's page, wears its picture (the label stays "Profile") and shows a
 * dot while one of my clubs has join requests. The switch is read from this
 * phone's storage (club-switch.ts), so the server and the first render are
 * always "not switched", and only a switched bar ever asks about my clubs.
 *
 * The badges (Dec 9, 2026, Franky's call): a coral NUMBER on Messages
 * (unread chats and clubs, "99+" past 99: the same number as the Messages
 * page's All chip, src/lib/push/badge.ts) and a plain coral dot on Otto (unread
 * activity, no number). Nothing else gets one. Both come from the page's one
 * badge store (src/lib/pwa/badge.ts), which this bar keeps fresh while it is
 * mounted; the server and the first paint show none. They sit over the icon
 * (absolutely placed), so the bar never shifts when one comes or goes.
 */

type MobileTab = {
  href: MobileTabHref;
  label: string;
  icon: React.ReactNode;
};

const MOBILE_TABS: MobileTab[] = [
  {
    href: "/campus",
    label: "Campus",
    icon: (
      <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
        <path
          d="M11 2L20 6.5V9H2V6.5L11 2Z"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
          strokeLinejoin="round"
        />
        <rect x="3" y="9" width="3.2" height="8.2" stroke="currentColor" strokeWidth="1.5" fill="none" />
        <rect x="9.4" y="9" width="3.2" height="8.2" stroke="currentColor" strokeWidth="1.5" fill="none" />
        <rect x="15.8" y="9" width="3.2" height="8.2" stroke="currentColor" strokeWidth="1.5" fill="none" />
        <path d="M2 17.2h18" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    href: "/network",
    label: "Network",
    icon: (
      <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
        <circle cx="11" cy="6" r="3.2" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="4" cy="16" r="2.6" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="18" cy="16" r="2.6" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M7.5 7.5L4.5 13.5M14.5 7.5L17.5 13.5M7 16h8"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    href: "/otto",
    label: "otto",
    // Otto as Planet (Nov 10, 2026, Otto build wave 1): the 24px drawing,
    // always still, in the person's own colour. It sits a pixel past the
    // 22px icon slot on each side; the slot centres it.
    icon: <OttoPlanet size={24} />,
  },
  {
    href: "/messages",
    label: "Messages",
    icon: (
      <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
        <path
          d="M2 4A1.6 1.6 0 0 1 3.6 2.4h14.8A1.6 1.6 0 0 1 20 4v10A1.6 1.6 0 0 1 18.4 15.6H6.5L2 19V4z"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    href: "/profile",
    label: "Profile",
    icon: (
      <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden>
        <circle cx="11" cy="7.5" r="3.4" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M3.5 19c.7-3.6 3.8-5.8 7.5-5.8s6.8 2.2 7.5 5.8"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
];

/** The tab lit by the last bar on screen in this page load (null: none
 *  lit; undefined: no bar yet). A cold load (server HTML included) shows its
 *  lit icon as is; a bar that lights a different tab (a tap to another tab)
 *  settles its icon in; one that lights the same tab (a club page inside
 *  Campus, then Back) doesn't. */
let lastLitHref: MobileTabHref | null | undefined;

export function MobileTabBar() {
  const pathname = usePathname() ?? "";
  const switched = useSwitchedClub();
  const litHref = activeMobileTab(pathname, switched?.handle);
  // A plain tap lights the tapped tab at once (Nov 12, 2026, motion 1), so
  // the coral mark sets off on the tap, not when the next page arrives; that
  // page's bar carries the glide on (nav-glide.ts). If no page arrives, the
  // mark goes back.
  const [pendingHref, setPendingHref] = useState<MobileTabHref | null>(null);
  useEffect(() => {
    if (!pendingHref) return;
    const t = window.setTimeout(() => setPendingHref(null), 5_000);
    return () => window.clearTimeout(t);
  }, [pendingHref]);
  const activeHref = pendingHref ?? litHref;
  const litIndex = MOBILE_TABS.findIndex((t) => t.href === litHref);
  // The mark is the lit tab's ::before (globals.css); it glides from the tab
  // it left, a transform on the pseudo-element only.
  const navRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const slot = navRef.current?.querySelector<HTMLElement>(".vibe-mobile-tab--active") ?? null;
    glideMarker(
      "tab-bar",
      "x",
      slot ? { slot, mark: slot, pseudoElement: "::before", rest: "translateX(-50%)" } : null,
    );
  }, [activeHref]);
  const settle = lastLitHref !== undefined && activeHref !== lastLitHref;
  useEffect(() => {
    lastLitHref = activeHref;
  }, [activeHref]);

  const badge = useSyncExternalStore(subscribeBadge, getBadgeSnapshot, getServerBadgeSnapshot);
  const unreadChats = badge?.messages ?? 0;
  const chatsText = badgeText(unreadChats);
  const activity = badge?.activity ?? 0;
  // Opening Otto is seeing it (Dec 10, 2026): the phone desk never marks
  // anything read, so on arriving at /otto the bar does, once per visit, as
  // soon as the counts are known (markActivitySeen re-reads, so the dot and
  // the icon clear at once). Not on the Otto tab itself, the dot is hidden;
  // what arrives during the visit lights it again once the student leaves.
  const onOtto = litHref === "/otto";
  const ottoVisitDecided = useRef(false);
  const countsKnown = badge !== null;
  useEffect(() => {
    if (!onOtto) {
      ottoVisitDecided.current = false;
      return;
    }
    if (ottoVisitDecided.current || !countsKnown) return;
    ottoVisitDecided.current = true;
    if (activity > 0) void markActivitySeen();
  }, [onOtto, countsKnown, activity]);
  const ottoDot = activity > 0 && !onOtto;

  // Otto opens on who it acts as on this phone (desk-as.ts): the server draws
  // that desk on the first paint instead of swapping a beat later (Dec 11,
  // 2026). Plain "/otto" until hydrated; the lit tab still matches item.href.
  const ottoLink = ottoHref(useDeskAs());

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const hold = useLongPress(() => setSwitcherOpen(true), { fireOnContextMenu: true });
  // Only a switched tab asks (cached two minutes), for the dot.
  const runs = useClubsYouRun(switched !== null);
  const needsYou = runs.status === "ok" && runs.clubs.some((c) => (c.requests ?? 0) > 0);
  // The club left my list (no longer an officer, renamed, hidden by Vibe):
  // the tab goes back to me rather than to a page I don't run.
  const stillRuns = runs.status !== "ok" || runs.clubs.some((c) => sameHandle(c.handle, switched?.handle));
  useEffect(() => {
    if (switched && !stillRuns) setSwitchedClub(null);
  }, [switched, stillRuns]);

  return (
    <>
    {/* Stays put while the page glides (page-transition.tsx). */}
    <StayPut name="vibe-tab-bar">
    <nav ref={navRef} className="vibe-mobile-tabbar" aria-label="Primary">
      {MOBILE_TABS.map((item, i) => {
        const active = item.href === activeHref;
        const isProfile = item.href === "/profile";
        const asClub = isProfile ? switched : null;
        const href = asClub
          ? `/orgs/${encodeURIComponent(asClub.handle)}`
          : item.href === "/otto"
            ? ottoLink
            : item.href;
        // "page" only on the tab's own page (a switched Profile tab: the
        // club's page itself, not its tools).
        const onOwnPage = asClub
          ? isClubPath(pathname, asClub.handle) && pathname.split("/").length === 3
          : pathname === item.href;
        // The Otto tab is the final spotlight target on the network leg
        // of the Otto tour — anchor it with a stable id so the engine
        // can find it.
        const id = item.href === "/otto" ? "otto-mobile-tour-network-otto" : undefined;
        const count = item.href === "/messages" ? chatsText : null;
        const dot = (item.href === "/otto" && ottoDot) || (asClub !== null && needsYou);
        return (
          <Link
            key={item.href}
            id={id}
            href={href}
            // The page slides in from this tab's side (page-transition.tsx).
            transitionTypes={navTransitionTypes(litIndex, i)}
            {...(isProfile ? hold : {})}
            onClick={(e) => {
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              if (item.href !== litHref) setPendingHref(item.href);
            }}
            className={
              active
                ? "vibe-mobile-tab vibe-mobile-tab--active vibe-press"
                : "vibe-mobile-tab vibe-press"
            }
            // A club page sits inside Campus, and /profile/<handle> inside
            // Profile, without being that page, so there the lit tab is
            // just "true".
            aria-current={item.href === litHref ? (onOwnPage ? "page" : "true") : undefined}
          >
            {/* The lit tab's icon settles in from 0.9 (Oct 18, 2026, motion
                pass). Keyed on the state, so it plays when a tab lights in
                this bar, and on the bar a tab tap mounts (each page mounts
                its own), but not on a cold load or on a new bar that lights
                the tab that was already lit. The coral mark above stays
                the CSS one: it can't slide between bars that aren't the same
                element. */}
            <motion.span
              key={active ? "on" : "off"}
              className="vibe-mobile-tab-icon"
              initial={active && settle ? { scale: 0.9 } : false}
              animate={{ scale: 1 }}
              transition={SPRING_SNAPPY}
              style={{ position: "relative" }}
            >
              {asClub ? <ClubLogo name={asClub.name} url={asClub.logo_url} size={22} /> : item.icon}
              {dot ? <span aria-hidden="true" style={dotStyle} /> : null}
              {count ? (
                <span aria-hidden="true" style={countStyle}>
                  {count}
                </span>
              ) : null}
            </motion.span>
            {item.label}
            {asClub && needsYou ? <span style={srOnlyStyle}>, requests to review</span> : null}
            {count ? <span style={srOnlyStyle}>, {unreadMessagesLabel(unreadChats)}</span> : null}
            {item.href === "/otto" && ottoDot ? <span style={srOnlyStyle}>, new activity</span> : null}
          </Link>
        );
      })}
    </nav>
    </StayPut>
    <ClubSwitcherSheet open={switcherOpen} onClose={() => setSwitcherOpen(false)} />
    </>
  );
}

/** "One of my clubs has people waiting" on the club's picture, and "something
 *  new" on Otto: the same coral dot, no number. */
const dotStyle: CSSProperties = {
  position: "absolute",
  top: -1,
  right: -3,
  width: 8,
  height: 8,
  borderRadius: "50%",
  background: "var(--coral)",
  boxShadow: "0 0 0 2px var(--tabbar-bg)",
};

/** Unread chats on Messages: a coral pill hung off the icon's right edge,
 *  dark words on it (--on-coral, 6.3:1 in both looks). At "99+" it reaches
 *  about 28px right of the icon's centre, inside the narrowest tab (75px at
 *  375px). The ring is the bar's own colour, as on the dot. */
const countStyle: CSSProperties = {
  position: "absolute",
  top: -5,
  left: 13,
  minWidth: 16,
  height: 16,
  padding: "0 4px",
  boxSizing: "border-box",
  borderRadius: 8,
  background: "var(--coral)",
  color: "var(--on-coral, #160A06)",
  fontSize: 10,
  fontWeight: 700,
  lineHeight: "16px",
  textAlign: "center",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  boxShadow: "0 0 0 2px var(--tabbar-bg)",
  pointerEvents: "none",
};

const srOnlyStyle: CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0,0,0,0)",
  whiteSpace: "nowrap",
  border: 0,
};

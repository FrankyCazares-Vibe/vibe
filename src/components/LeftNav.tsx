"use client";

import { motion, useMotionTemplate, useMotionValue, useSpring } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import {
  asLoadFailure,
  LoadFailed,
  type LoadFailure,
} from "@/components/feedback/LoadFailed";
import { NavIdentityChip } from "@/components/nav-identity-chip";
import { vbButton } from "@/components/ui/vibe-button";
import { OttoPlanet } from "@/components/otto/planet/OttoPlanet";
import {
  CAL_KIND_WORD,
  calChipStyle,
  calKind,
  type CalKind,
  dayMarkKind,
  entryHref,
  eventChatHref,
  PERSONAL_COLOR_PRESETS,
  PERSONAL_DEFAULT_COLOR,
  upcomingCount,
} from "@/lib/calendar/calendar-key";
import {
  CALENDAR_CHANGED_EVENT,
  emitCalendarChanged,
  shouldRefreshOnReturn,
} from "@/lib/calendar/calendar-sync";
import { CAL_MIN_DAY_HEIGHT, chipsThatFit, monthRowCount, rowHeightFor } from "@/lib/calendar/month-layout";
import { downloadFile, vibeRequest } from "@/lib/feedback/request";
import { glideMarker } from "@/lib/motion/nav-glide";
import { ottoHref, useDeskAs } from "@/lib/otto/desk-as";
import { navTransitionTypes, StayPut } from "@/lib/motion/page-transition";
import {
  badgeText,
  getBadgeSnapshot,
  getServerBadgeSnapshot,
  markActivitySeen,
  subscribeBadge,
  unreadMessagesLabel,
} from "@/lib/pwa/badge";

/** Site-wide "the calendar changed" (Oct 19, 2026: it now also reaches the
 *  Otto-corner window and the viewer's other tabs, calendar-sync.ts). Kept
 *  exported from here so the existing imports keep working. */
export { CALENDAR_CHANGED_EVENT, emitCalendarChanged };

const navItems = [
  {
    href: "/campus",
    label: "Campus",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path
          d="M8 1L15 5V7H1V5L8 1Z"
          stroke="currentColor"
          strokeWidth="1.4"
          fill="none"
          strokeLinejoin="round"
        />
        <rect
          x="2"
          y="7"
          width="2.5"
          height="6"
          stroke="currentColor"
          strokeWidth="1.3"
          fill="none"
        />
        <rect
          x="6.75"
          y="7"
          width="2.5"
          height="6"
          stroke="currentColor"
          strokeWidth="1.3"
          fill="none"
        />
        <rect
          x="11.5"
          y="7"
          width="2.5"
          height="6"
          stroke="currentColor"
          strokeWidth="1.3"
          fill="none"
        />
        <path
          d="M1 13h14"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    href: "/network",
    label: "Network",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="4" r="2.5" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="2.5" cy="12" r="2" stroke="currentColor" strokeWidth="1.4" />
        <circle
          cx="13.5"
          cy="12"
          r="2"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <path
          d="M5.5 4.5L2.5 10M10.5 4.5L13.5 10M5.8 12h4.4"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    href: "/messages",
    label: "Messages",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <path
          d="M1 2.5A1.5 1.5 0 012.5 1h11A1.5 1.5 0 0115 2.5v8A1.5 1.5 0 0113.5 12H5L1 15V2.5z"
          stroke="currentColor"
          strokeWidth="1.4"
          fill="none"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    href: "/otto",
    label: "otto",
    // Otto as Planet (Nov 10, 2026, Otto build wave 1): the 24px still
    // drawing, centred on the 16px icon column so the labels stay in line.
    icon: (
      <span
        style={{
          display: "inline-flex",
          width: 16,
          height: 16,
          alignItems: "center",
          justifyContent: "center",
          flex: "none",
        }}
      >
        <OttoPlanet size={24} />
      </span>
    ),
  },
  {
    href: "/settings",
    label: "Settings",
    icon: (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
        <path
          d="M8 1.5v2M8 12.5v2M14.5 8h-2M3.5 8h-2M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4M12.6 12.6l-1.4-1.4M4.8 4.8L3.4 3.4"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
];

const visibleNavItems = navItems;

/** The unread-chats number at the end of the Messages row: coral, dark
 *  words on it (--on-coral, readable in both looks), no taller than the
 *  row's words, so the menu never moves when it comes or goes. */
const NAV_COUNT_STYLE: React.CSSProperties = {
  marginLeft: "auto",
  minWidth: 18,
  height: 18,
  padding: "0 5px",
  boxSizing: "border-box",
  borderRadius: 9,
  background: "var(--coral)",
  color: "var(--on-coral, #160A06)",
  fontSize: 11,
  fontWeight: 700,
  lineHeight: "18px",
  textAlign: "center",
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
};

const NAV_SR_ONLY: React.CSSProperties = {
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

/**
 * Public nav item shape — shared with the mobile bottom tab bar so the two
 * surfaces never drift out of sync.
 */
export type VibeNavItem = {
  href: string;
  label: string;
  icon: React.ReactNode;
};
export const VIBE_NAV_ITEMS: VibeNavItem[] = navItems;

/**
 * `campusHref`: where the Campus item goes, when not `/campus`. The club
 * pages pass Campus → Orgs (the campus a visiting student was browsing
 * included), the job their own "Return to Organizations" did before they
 * moved into this frame.
 */
/** The last admin answer in this tab. Every page draws its own menu, so a
 *  new one starts from it instead of hiding the Admin row until its own read
 *  answers (the row blinked on each page move, motion 1 repair). Starts
 *  false in each document, so the first paint matches the server's. */
let lastIsPlatformAdmin = false;

export default function LeftNav({ campusHref }: { campusHref?: string } = {}) {
  const pathname = usePathname();
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(() => lastIsPlatformAdmin);
  // Unread chats on Messages (Dec 9, 2026): the phone tab bar's number, from
  // the same store (src/lib/pwa/badge.ts), which this menu keeps fresh while
  // it is on screen. Otto's news has its own corner on desktop.
  const badge = useSyncExternalStore(subscribeBadge, getBadgeSnapshot, getServerBadgeSnapshot);
  const unreadChats = badge?.messages ?? 0;
  const chatsText = badgeText(unreadChats);
  // Opening the full /otto page is seeing Otto (Dec 10, 2026), as opening
  // the side panel already is (OttoSidePanel.tsx): once per visit, as soon
  // as the counts are known, mark the activity read so Otto's dot and the
  // icon clear. The desk page itself never marks anything read.
  const onOtto = pathname === "/otto" || pathname.startsWith("/otto/");
  // Otto opens on who it acts as on this device (desk-as.ts), drawn by the
  // server on the first paint instead of swapping a beat later (Dec 11, 2026).
  // Plain "/otto" until hydrated, so the first paint matches the server's.
  const ottoLink = ottoHref(useDeskAs());
  const ottoVisitDecided = useRef(false);
  const countsKnown = badge !== null;
  const activity = badge?.activity ?? 0;
  useEffect(() => {
    if (!onOtto) {
      ottoVisitDecided.current = false;
      return;
    }
    if (ottoVisitDecided.current || !countsKnown) return;
    ottoVisitDecided.current = true;
    if (activity > 0) void markActivitySeen();
  }, [onOtto, countsKnown, activity]);

  // Cursor-tracking glow inside the sidebar. mouseX/mouseY hold the raw
  // pointer position relative to the aside; the spring versions smooth
  // the motion so the glow eases toward the cursor rather than snapping.
  // useSpring + framer-motion keeps this off the React render path —
  // the gradient updates via CSS variable subscriptions, so we don't
  // re-render the whole nav on every mousemove.
  const navRef = useRef<HTMLElement | null>(null);
  const mouseX = useMotionValue(-200);
  const mouseY = useMotionValue(-200);
  const smoothX = useSpring(mouseX, { stiffness: 120, damping: 22 });
  const smoothY = useSpring(mouseY, { stiffness: 120, damping: 22 });
  // Bake the smoothed coords into a radial gradient string each frame.
  // useMotionTemplate writes the new value to the style attribute via
  // motion's animation loop — no React re-render fires.
  const cursorGlow = useMotionTemplate`radial-gradient(180px circle at ${smoothX}px ${smoothY}px, rgba(255,92,53,0.18), rgba(255,92,53,0) 70%)`;

  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const onMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      mouseX.set(e.clientX - rect.left);
      mouseY.set(e.clientY - rect.top);
    };
    const onLeave = () => {
      // Park the glow far off-screen so it fades out smoothly via spring.
      mouseX.set(-400);
      mouseY.set(-400);
    };
    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseleave", onLeave);
    return () => {
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseleave", onLeave);
    };
  }, [mouseX, mouseY]);

  // Pull admin status from the bootstrap endpoint so the Admin link only
  // renders for platform admins. Cheap fetch (cached by the chip too) — no
  // duplicated DB hit since the response is shared with NavIdentityChip
  // via HTTP cache when both call /api/me/profile-bootstrap.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/me/profile-bootstrap", {
          cache: "no-store",
        });
        const data = await res.json();
        if (cancelled) return;
        if (data?.ok) {
          lastIsPlatformAdmin = data.isPlatformAdmin === true;
          setIsPlatformAdmin(lastIsPlatformAdmin);
        }
      } catch {
        /* unauthenticated / network — silently leave admin link hidden */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Which item is lit (Nov 12, 2026, motion 1). A club's pages (/orgs/…)
  // sit under Campus, as on the phone's tab bar (mobile-tab-active.ts): the
  // left menu is their frame too since Oct 21, 2026. A plain click lights
  // the clicked item at once (`pendingHref`), so the pill sets off on the
  // click, not when the next page arrives; that page's menu carries the
  // glide on (nav-glide.ts). If no page arrives, the pill goes back.
  const litIndex = navItems.findIndex(
    (item) =>
      pathname === item.href ||
      (item.href !== "/" && pathname.startsWith(`${item.href}/`)) ||
      (item.href === "/campus" && (pathname === "/orgs" || pathname.startsWith("/orgs/"))),
  );
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingHref) return;
    const t = window.setTimeout(() => setPendingHref(null), 5_000);
    return () => window.clearTimeout(t);
  }, [pendingHref]);
  const pendingIndex = pendingHref ? navItems.findIndex((item) => item.href === pendingHref) : -1;
  const activeIndex = pendingIndex >= 0 ? pendingIndex : litIndex;
  const pillRef = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const mark = pillRef.current;
    const slot = mark?.parentElement;
    glideMarker("left-nav", "y", mark && slot ? { slot, mark } : null);
  }, [activeIndex]);

  return (
    <StayPut name="vibe-left-nav">
    <aside
      ref={navRef}
      className="vibe-left-nav-aside"
      style={{
        padding: "20px 14px",
        borderRight: "1px solid var(--hairline)",
        position: "sticky",
        top: 0,
        height: "100vh",
        overflowY: "auto",
        display: "flex",
        flexDirection: "column",
        // Two corner radial gradients painted directly on the aside's
        // background, layered atop the cream base. Anchored to top-left
        // and bottom-right corners of the aside's border-box (not its
        // scrollable content) — `background-attachment: local` would
        // scroll them with content, default `scroll` keeps them pinned.
        // No-repeat so the gradients don't tile when the aside grows.
        background: [
          "radial-gradient(440px circle at 0% 0%, rgba(255,92,53,0.32) 0%, rgba(255,140,90,0.18) 28%, rgba(255,92,53,0) 60%) no-repeat",
          "radial-gradient(420px circle at 100% 100%, rgba(255,140,90,0.30) 0%, rgba(255,92,53,0.14) 32%, rgba(255,92,53,0) 62%) no-repeat",
          "var(--cream)",
        ].join(", "),
        // Stacking context so the cursor-glow's z-index:-1 stays inside
        // the sidebar instead of clipping behind page content.
        isolation: "isolate",
      }}
    >
      {/* Cursor-tracking glow — soft coral spot that eases toward the
          mouse via framer-motion springs. useMotionTemplate bakes the
          smoothed coords into the gradient string each frame without
          a React re-render. Layered above the static corner bleeds
          (which live on the aside's background) so it adds an extra
          warm-spot at the cursor. */}
      <motion.div
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: -1,
          background: cursorGlow,
        }}
      />
      {/* Oct 19, 2026: the family, weight and letter-spacing come from
          .vibe-wordmark (globals.css), the landing's exact soft "vibe."
          shape; an inline value here would override the class. */}
      <Link
        href="/campus"
        className="vibe-wordmark"
        style={{
          fontSize: "22px",
          color: "var(--charcoal)",
          display: "block",
          marginBottom: "24px",
          textDecoration: "none",
        }}
      >
        vibe<span style={{ color: "#FF5C35" }}>.</span>
      </Link>

      {/* `isolation`: the pill (z-index -1, drawn in the lit item) sits in
          this one layer, under every item's words, so a glide never covers
          the label of the item it is leaving (motion 1 repair). */}
      <nav style={{ display: "flex", flexDirection: "column", gap: "2px", position: "relative", isolation: "isolate" }}>
        {visibleNavItems.map((item, i) => {
          const isActive = i === activeIndex;
          return (
            <Link
              key={item.href}
              href={item.href === "/campus" && campusHref ? campusHref : item.href === "/otto" ? ottoLink : item.href}
              // The page slides in from the side of this item (page-transition.tsx).
              transitionTypes={navTransitionTypes(litIndex, i)}
              aria-current={i === litIndex ? (pathname === item.href ? "page" : "true") : undefined}
              onClick={(e) => {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                if (i !== litIndex) setPendingHref(item.href);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "10px 12px",
                borderRadius: "12px",
                fontSize: "14px",
                fontWeight: isActive ? "600" : "500",
                color: isActive ? "var(--charcoal)" : "var(--ink-muted)",
                textDecoration: "none",
                // The lit background is the one pill below, not on the item itself.
                position: "relative",
                transition: "color 0.15s",
              }}
            >
              {isActive ? (
                // One pill for the menu, drawn in the lit item and gliding
                // from the one it left (transform only, nav-glide.ts).
                <span
                  ref={pillRef}
                  aria-hidden
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: -1,
                    borderRadius: "12px",
                    background: "var(--paper)",
                    boxShadow: "0 4px 24px rgba(0,0,0,0.06)",
                    pointerEvents: "none",
                  }}
                />
              ) : null}
              {item.icon}
              {item.label}
              {item.href === "/messages" && chatsText ? (
                <>
                  <span aria-hidden="true" style={NAV_COUNT_STYLE}>
                    {chatsText}
                  </span>
                  <span style={NAV_SR_ONLY}>, {unreadMessagesLabel(unreadChats)}</span>
                </>
              ) : null}
            </Link>
          );
        })}
      </nav>

      {isPlatformAdmin ? (
        <>
          <div
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              color: "var(--ink-muted)",
              padding: "12px 12px 6px",
              marginTop: 6,
            }}
          >
            Platform
          </div>
          <Link
            href="/admin"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 12px",
              borderRadius: 12,
              fontSize: 14,
              fontWeight: pathname.startsWith("/admin") ? 700 : 600,
              color: pathname.startsWith("/admin") ? "var(--charcoal)" : "var(--ink-2)",
              textDecoration: "none",
              background: pathname.startsWith("/admin")
                ? "linear-gradient(180deg, rgba(240,200,74,0.32) 0%, rgba(240,200,74,0.14) 100%)"
                : "rgba(240,200,74,0.10)",
              border: "1px solid rgba(240,200,74,0.4)",
              boxShadow: pathname.startsWith("/admin")
                ? "inset 0 1px 0 rgba(255,255,255,0.6)"
                : "none",
              transition: "all 0.15s",
            }}
          >
            <ShieldIcon />
            Admin
          </Link>
        </>
      ) : null}

      <div
        style={{
          height: "1px",
          flexShrink: 0,
          background: "var(--hairline)",
          margin: "12px 0",
        }}
      />

      <NavIdentityChip />

      <div
        style={{
          height: "1px",
          flexShrink: 0,
          background: "var(--hairline)",
          margin: "12px 0",
        }}
      />

      <CalendarWidget />
    </aside>
    </StayPut>
  );
}

export type CalEntry =
  | {
      kind: "rsvp";
      id: string;
      title: string;
      starts_at: string;
      ends_at: string;
      location: string;
      // No colour since Oct 19, 2026: an RSVP is painted by its status.
      viewer_status: "going" | "maybe";
      org: { handle: string; name: string; verified: boolean } | null;
      // The event chat behind it (null with no club or no chat).
      room_id?: string | null;
    }
  | {
      kind: "personal";
      id: string;
      title: string;
      starts_at: string;
      ends_at: string | null;
      location: string;
      notes: string;
      color: string;
    };

const CAL_DAYS = ["S", "M", "T", "W", "T", "F", "S"];
const CAL_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function ymdKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function buildMonthCells(year: number, month: number): Array<{
  date: Date;
  key: string;
  otherMonth: boolean;
}> {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrev = new Date(year, month, 0).getDate();
  const cells: { date: Date; key: string; otherMonth: boolean }[] = [];
  for (let i = firstDay - 1; i >= 0; i--) {
    const d = new Date(year, month - 1, daysInPrev - i);
    cells.push({ date: d, key: ymdKey(d), otherMonth: true });
  }
  for (let i = 1; i <= daysInMonth; i++) {
    const d = new Date(year, month, i);
    cells.push({ date: d, key: ymdKey(d), otherMonth: false });
  }
  while (cells.length < 42) {
    const offset = cells.length - (firstDay + daysInMonth) + 1;
    const d = new Date(year, month + 1, offset);
    cells.push({ date: d, key: ymdKey(d), otherMonth: true });
  }
  return cells;
}

/** The last calendar read in this tab: a page's new menu draws it at once
 *  (and re-reads), so the calendar doesn't fall back to its empty height and
 *  jump on every page move (motion 1 repair). Null in each new document, so
 *  the first paint matches the server's. */
let lastCalEntries: CalEntry[] | null = null;

export function CalendarWidget() {
  const [entries, setEntriesState] = useState<CalEntry[] | null>(() => lastCalEntries);
  const setEntries = useCallback((next: CalEntry[]) => {
    lastCalEntries = next;
    setEntriesState(next);
  }, []);
  // First-load failure only. A failed reload keeps the entries already on
  // screen, so the count badge doesn't vanish on a hiccup.
  const [loadErr, setLoadErr] = useState<LoadFailure | null>(null);
  const [loadKey, setLoadKey] = useState(0);
  const today = new Date();
  const [view, setView] = useState({
    year: today.getFullYear(),
    month: today.getMonth(),
  });
  // Open, and on which day (a mini-calendar day opens the modal on it).
  const [modal, setModal] = useState<{ day: string | null } | null>(null);
  // When the last read was asked for, for the return-to-tab re-read below.
  // Set when a re-read STARTS, so a return that also brings a message from
  // another tab (calendar-sync.ts) costs one read, not two. Null until the
  // first load answers.
  const lastReadAtRef = useRef<number | null>(null);
  // Only the newest read lands (Oct 19, 2026 repair). Messages from other
  // tabs and frames and the return-to-tab re-read can start reads back to
  // back (Going, then Not going, in another tab), and an older answer that
  // arrives last would put the removed RSVP back until the next read.
  const readSeqRef = useRef(0);

  // A mirror refresh (an RSVP elsewhere, a modal edit): quiet, and a refusal
  // keeps what's on screen rather than blanking the month.
  const reload = useCallback(async () => {
    const seq = ++readSeqRef.current;
    if (lastReadAtRef.current !== null) lastReadAtRef.current = Date.now();
    const r = await vibeRequest<{ entries?: CalEntry[] }>("/api/me/calendar", {
      cache: "no-store",
      quiet: true,
      failure: "Couldn't load your calendar.",
    });
    if (seq !== readSeqRef.current) return;
    if (r.ok && Array.isArray(r.data.entries)) {
      lastReadAtRef.current ??= Date.now();
      setLoadErr(null);
      setEntries(r.data.entries);
    } else if (lastReadAtRef.current === null) {
      // This read overtook the first load and failed: nothing is on screen
      // yet, so say so (and offer Retry) instead of loading forever.
      setLoadErr(asLoadFailure(r, "Couldn't load your calendar."));
    }
  },[setEntries]);

  // Shared by the widget's inline failure and the modal's, so a retry from
  // either place re-runs the first load.
  const retryLoad = useCallback(() => {
    setLoadErr(null);
    setLoadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const seq = ++readSeqRef.current;
    (async () => {
      const r = await vibeRequest<{ entries?: CalEntry[] }>("/api/me/calendar", {
        cache: "no-store",
        quiet: true,
        failure: "Couldn't load your calendar.",
      });
      if (cancelled || seq !== readSeqRef.current) return;
      if (r.ok && Array.isArray(r.data.entries)) {
        lastReadAtRef.current = Date.now();
        setLoadErr(null);
        setEntries(r.data.entries);
      } else {
        setLoadErr(asLoadFailure(r, "Couldn't load your calendar."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadKey, setEntries]);

  // Listen for RSVP / personal-event changes from anywhere in the app so
  // the calendar mirror stays in sync without remounting.
  useEffect(() => {
    const handler = () => {
      void reload();
    };
    window.addEventListener(CALENDAR_CHANGED_EVENT, handler);
    return () => window.removeEventListener(CALENDAR_CHANGED_EVENT, handler);
  }, [reload]);

  // Back to this tab (Oct 19, 2026, critique D12): an RSVP on the phone or
  // another device has no channel to arrive on, so the calendar re-reads
  // when the tab is looked at again, at most every 30 seconds. A first load
  // that failed is left to its Retry.
  useEffect(() => {
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (lastReadAtRef.current === null) return;
      if (!shouldRefreshOnReturn(lastReadAtRef.current, Date.now())) return;
      void reload();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [reload]);

  const byDay = useMemo(() => {
    const out: Record<string, CalEntry[]> = {};
    for (const e of entries ?? []) {
      const k = ymdKey(new Date(e.starts_at));
      (out[k] ??= []).push(e);
    }
    return out;
  }, [entries]);

  // Upcoming only (critique D12): last month's RSVPs aren't news.
  const totalCount = upcomingCount(entries ?? [], today);
  const todayKey = ymdKey(today);
  const monthLabel = `${CAL_MONTHS[view.month].slice(0, 3)} ${view.year}`;
  const cells = buildMonthCells(view.year, view.month);

  const changeMonth = (delta: number) => {
    setView((v) => {
      const m = v.month + delta;
      const year = v.year + Math.floor(m / 12);
      const month = ((m % 12) + 12) % 12;
      return { year, month };
    });
  };

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <button
          type="button"
          onClick={() => setModal({ day: null })}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "0 4px",
            background: "transparent",
            border: "none",
            cursor: "pointer",
            fontFamily: "Fraunces, serif",
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: "-0.1px",
            color: "var(--charcoal)",
          }}
          title="Open full calendar"
        >
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
            <rect x="1" y="2" width="12" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.3" fill="none" />
            <path d="M1 6h12" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            <path d="M4 1v2M10 1v2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
          </svg>
          My Calendar
          {totalCount > 0 ? (
            <span
              style={{
                fontFamily: "DM Sans, sans-serif",
                fontSize: 9,
                fontWeight: 800,
                background: "var(--coral)",
                // Dark on coral (6.3:1); white was 3.1:1.
                color: "var(--on-coral, #160A06)",
                padding: "1px 6px",
                borderRadius: 999,
                marginLeft: 3,
              }}
            >
              {totalCount}
            </span>
          ) : null}
        </button>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 2px",
          }}
        >
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            aria-label="Previous month"
            style={calNavBtnStyle}
          >
            ‹
          </button>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--charcoal)",
              fontFamily: "DM Sans, sans-serif",
              textAlign: "center",
              flex: 1,
            }}
          >
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            aria-label="Next month"
            style={calNavBtnStyle}
          >
            ›
          </button>
        </div>

        {entries === null && loadErr ? (
          // A grid with no dots reads as "nothing scheduled", so a first
          // load that failed shows the failure in the grid's place.
          <LoadFailed
            compact
            failure={loadErr}
            onRetry={retryLoad}
          />
        ) : (
          <div
            style={{
              display: "grid",
              // minmax(0, …): a column never grows to fit its contents.
              gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
              gap: 1,
            }}
          >
            {CAL_DAYS.map((d, i) => (
              <div
                key={`d-${i}`}
                style={{
                  fontSize: 8,
                  fontWeight: 800,
                  color: "var(--ink-muted)",
                  textAlign: "center",
                  padding: "2px 0",
                  textTransform: "uppercase",
                  letterSpacing: "0.3px",
                  fontFamily: "DM Sans, sans-serif",
                }}
              >
                {d}
              </div>
            ))}
            {cells.map((cell, i) => {
              const dayEntries = byDay[cell.key] ?? [];
              const mark = dayMarkKind(dayEntries);
              const isToday = cell.key === todayKey;
              const dayBg = isToday ? "var(--charcoal)" : "transparent";
              const dayColor = isToday ? "var(--paper)" : cell.otherMonth ? "var(--ink-muted)" : "var(--charcoal)";
              const dayOpacity = cell.otherMonth ? 0.35 : 1;
              return (
                <button
                  key={`c-${i}`}
                  type="button"
                  // Opens My Calendar on this day (was: on no day).
                  onClick={() => setModal({ day: cell.key })}
                  aria-label={miniDayLabel(cell.date, dayEntries)}
                  style={{
                    aspectRatio: "1",
                    borderRadius: 6,
                    border: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 10,
                    fontWeight: isToday ? 800 : 600,
                    fontFamily: "DM Sans, sans-serif",
                    color: dayColor,
                    background: dayBg,
                    opacity: dayOpacity,
                    cursor: "pointer",
                    position: "relative",
                    padding: 0,
                    transition: "background 120ms ease",
                  }}
                >
                  {cell.date.getDate()}
                  {mark ? <MiniDayMark kind={mark} onDark={isToday} /> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {modal ? (
        <CalendarModal
          entries={entries ?? []}
          initialDay={modal.day}
          failure={entries === null ? loadErr : null}
          onRetry={retryLoad}
          onClose={() => setModal(null)}
          // An edit in the modal tells every calendar, here and in the
          // viewer's other tabs; this widget hears it and re-reads.
          onChange={emitCalendarChanged}
        />
      ) : null}
    </>
  );
}

/** "Tue Oct 21 2026, 1 going, 1 interested, 1 of yours": the dot's meaning, spoken. */
function miniDayLabel(date: Date, entries: CalEntry[]): string {
  const n = { going: 0, interested: 0, yours: 0 } as Record<CalKind, number>;
  for (const e of entries) n[calKind(e)] += 1;
  const parts = [date.toDateString()];
  if (n.going) parts.push(`${n.going} going`);
  if (n.interested) parts.push(`${n.interested} interested`);
  if (n.yours) parts.push(`${n.yours} of yours`);
  return parts.join(", ");
}

/**
 * The mini calendar's one mark per day, in the key (Oct 19, 2026, D13): a
 * solid coral dot for Going, a coral ring for Interested, a grey dot for
 * your own entries. On today's dark disc all three are drawn in paper.
 */
function MiniDayMark({ kind, onDark }: { kind: CalKind; onDark: boolean }) {
  const ink = onDark ? "var(--paper)" : kind === "yours" ? "var(--ink-muted)" : "var(--coral)";
  return (
    <span
      aria-hidden
      style={{
        width: 5,
        height: 5,
        boxSizing: "border-box",
        borderRadius: "50%",
        background: kind === "interested" ? "transparent" : ink,
        border: kind === "interested" ? `1.25px solid ${ink}` : "none",
        position: "absolute",
        bottom: 1.5,
      }}
    />
  );
}

function CalendarModal({
  entries,
  initialDay = null,
  failure,
  onRetry,
  onClose,
  onChange,
}: {
  entries: CalEntry[];
  /** `YYYY-MM-DD`: opened from that day of the mini calendar. */
  initialDay?: string | null;
  // Set only while the first load failed, so the modal shows the failure
  // instead of a month with no dots.
  failure: LoadFailure | null;
  onRetry: () => void;
  onClose: () => void;
  onChange: () => void;
}) {
  const today = new Date();
  const [view, setView] = useState(() => {
    const d = initialDay ? new Date(`${initialDay}T00:00:00`) : today;
    const ok = Number.isFinite(d.getTime());
    return {
      year: (ok ? d : today).getFullYear(),
      month: (ok ? d : today).getMonth(),
    };
  });
  const [selected, setSelected] = useState<string | null>(initialDay);
  const [showAdd, setShowAdd] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const byDay = useMemo(() => {
    const out: Record<string, CalEntry[]> = {};
    for (const e of entries) {
      const k = ymdKey(new Date(e.starts_at));
      (out[k] ??= []).push(e);
    }
    return out;
  }, [entries]);

  const changeMonth = (delta: number) => {
    setView((v) => {
      const m = v.month + delta;
      const year = v.year + Math.floor(m / 12);
      const month = ((m % 12) + 12) % 12;
      return { year, month };
    });
  };

  // Only the rows this month needs (Oct 19, 2026 repair): most months fit
  // in five, which gives each day more room on a short laptop screen.
  const rows = monthRowCount(view.year, view.month);
  const cells = buildMonthCells(view.year, view.month).slice(0, rows * 7);
  const monthLabel = `${CAL_MONTHS[view.month]} ${view.year}`;
  const todayKey = ymdKey(today);
  // The grid's height, measured, so each day shows the chips its row can
  // hold (month-layout.ts). Null until measured: the full two.
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridHeight, setGridHeight] = useState<number | null>(null);
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(() => setGridHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [failure]);
  const rowHeight = gridHeight === null ? null : rowHeightFor(gridHeight, rows);
  const selectedEntries = selected ? byDay[selected] ?? [] : [];
  const selectedDateLabel = selected
    ? new Date(`${selected}T00:00:00`).toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : null;

  // Lock body scroll while the modal is up so the page underneath doesn't
  // creep when the user wheels inside the day grid.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.18)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          // Wider (critique D11): seven equal columns plus the 280px day
          // panel, with room for a title before it is cut. A set height
          // (Oct 19, 2026 repair), so the month's rows can share it and the
          // key stays on screen at 1366x768 and 1280x720.
          width: "min(1040px, calc(100vw - 48px))",
          height: "min(800px, calc(100vh - 48px))",
          background: "var(--paper)",
          borderRadius: 22,
          boxShadow:
            "0 24px 60px rgba(0,0,0,0.18), 0 8px 24px rgba(0,0,0,0.10)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          fontFamily: "DM Sans, sans-serif",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: "16px 22px",
            borderBottom: "1px solid var(--hairline)",
          }}
        >
          <div
            style={{
              fontFamily: "Fraunces, serif",
              fontWeight: 800,
              fontSize: 22,
              color: "var(--charcoal)",
              flex: 1,
            }}
          >
            My Calendar
          </div>
          <button
            type="button"
            onClick={() => changeMonth(-1)}
            style={calModalNavBtn}
            aria-label="Previous month"
          >
            ‹
          </button>
          <span
            style={{
              fontFamily: "Fraunces, serif",
              fontSize: 16,
              fontWeight: 700,
              color: "var(--charcoal)",
              minWidth: 140,
              textAlign: "center",
            }}
          >
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={() => changeMonth(1)}
            style={calModalNavBtn}
            aria-label="Next month"
          >
            ›
          </button>
          <div style={{ position: "relative" }}>
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              aria-label="Export calendar"
              aria-expanded={exportOpen}
              title="Export calendar"
              className={vbButton({ variant: "secondary", size: "sm" })}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
                <path d="M8 1v9M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 11.5V13a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 13 13v-1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              Export
            </button>
            {exportOpen ? (
              <ExportPopover onClose={() => setExportOpen(false)} />
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className={vbButton({ variant: "primary", size: "sm" })}
          >
            <span style={{ fontSize: 14, lineHeight: 1 }}>+</span> New Event
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              ...calModalNavBtn,
              fontSize: 18,
            }}
          >
            ×
          </button>
        </div>

        {/* Body: grid + side panel. A first load that failed would paint a
            dotless month and "Nothing scheduled." on every day the student
            clicks, so the failure takes the body's place instead. */}
        {failure ? (
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
            }}
          >
            <LoadFailed failure={failure} onRetry={onRetry} />
          </div>
        ) : (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 1fr) 280px",
              gap: 0,
              flex: 1,
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            {/* Month grid (Oct 19, 2026, critique D11): seven equal columns
                (`minmax(0, 1fr)`: a long title can't widen its day), so
                Friday and Saturday never slide under the day panel. The
                rows share the height (never under 64px; below that the
                days scroll) and the key sits outside the scroller, so it is
                always on screen. Up to two chips a day, then "+N more". */}
            <div
              style={{
                padding: 18,
                display: "flex",
                flexDirection: "column",
                gap: 8,
                overflow: "hidden",
                minWidth: 0,
                minHeight: 0,
              }}
            >
              <div
                aria-hidden
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
                  gap: 6,
                }}
              >
                {CAL_DAYS.map((d, i) => (
                  <div
                    key={`md-${i}`}
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      color: "var(--ink-muted)",
                      textAlign: "center",
                      padding: "4px 0",
                      textTransform: "uppercase",
                      letterSpacing: "0.4px",
                    }}
                  >
                    {d}
                  </div>
                ))}
              </div>
              <div style={{ flex: 1, minHeight: 0, overflow: "auto", display: "flex", flexDirection: "column" }}>
                <div
                  ref={gridRef}
                  style={{
                    flex: "1 0 auto",
                    display: "grid",
                    gridTemplateColumns: "repeat(7, minmax(0, 1fr))",
                    gridTemplateRows: `repeat(${rows}, minmax(${CAL_MIN_DAY_HEIGHT}px, 1fr))`,
                    gap: 6,
                  }}
                >
                  {cells.map((cell, i) => {
                    const dayEntries = byDay[cell.key] ?? [];
                    return (
                      <CalModalDay
                        key={`mc-${i}`}
                        date={cell.date}
                        otherMonth={cell.otherMonth}
                        entries={dayEntries}
                        maxChips={chipsThatFit(rowHeight, dayEntries.length)}
                        isToday={cell.key === todayKey}
                        isSelected={cell.key === selected}
                        onSelect={() => setSelected(cell.key)}
                        onNavigate={onClose}
                      />
                    );
                  })}
                </div>
              </div>
              <CalKey />
            </div>

            {/* Side panel: selected day details OR no-selection empty state. */}
            <div
              style={{
                borderLeft: "1px solid var(--hairline)",
                padding: 18,
                overflow: "auto",
                background: "var(--cream)",
                display: "flex",
                flexDirection: "column",
              }}
            >
              {selected === null ? (
                <>
                  <div
                    style={{
                      fontFamily: "Fraunces, serif",
                      fontWeight: 800,
                      fontSize: 18,
                      color: "var(--charcoal)",
                    }}
                  >
                    Events
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--ink-muted)",
                      marginTop: 2,
                    }}
                  >
                    Click a day to see events
                  </div>
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 12,
                      color: "var(--ink-muted)",
                      fontSize: 13,
                      textAlign: "center",
                      padding: "20px 0",
                    }}
                  >
                    <svg width="36" height="36" viewBox="0 0 36 36" fill="none" style={{ opacity: 0.3 }}>
                      <rect x="3" y="6" width="30" height="27" rx="6" stroke="currentColor" strokeWidth="2" fill="none" />
                      <path d="M3 14h30" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                      <path d="M11 3v6M25 3v6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                    Select a day to see
                    <br />
                    or add events
                  </div>
                </>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: 800,
                      letterSpacing: "0.5px",
                      textTransform: "uppercase",
                      color: "var(--ink-muted)",
                    }}
                  >
                    {selectedDateLabel}
                  </div>
                  {selectedEntries.length === 0 ? (
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--ink-muted)",
                        lineHeight: 1.5,
                        padding: "20px 0",
                        textAlign: "center",
                      }}
                    >
                      Nothing scheduled.
                      <br />
                      <button
                        type="button"
                        onClick={() => setShowAdd(true)}
                        className={vbButton({ variant: "quiet", size: "sm" })}
                        style={{ marginTop: 10 }}
                      >
                        + Add an event
                      </button>
                    </div>
                  ) : (
                    selectedEntries.map((e) => (
                      <CalModalEventCard
                        key={`${e.kind}-${e.id}`}
                        entry={e}
                        onDeleted={onChange}
                        onNavigate={onClose}
                      />
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {showAdd ? (
          <AddPersonalEventForm
            defaultDate={selected ?? ymdKey(today)}
            onClose={() => setShowAdd(false)}
            onCreated={() => {
              setShowAdd(false);
              onChange();
            }}
          />
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/** A day of My Calendar is this tall, always (critique D11). */
// The day's height comes from its grid row now, and the chip count from
// month-layout.ts (Oct 19, 2026 repair).

/** A plain left click: the modal closes as the page changes. A cmd/ctrl
 *  click opens a new tab and leaves the modal where it is. */
function plainLeftClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/**
 * One day of the modal's month (Oct 19, 2026, critique D11 + D13). A plain
 * block, not one big button: the day number is the button that picks the
 * day, and each event chip is its own link to the club page at that event,
 * so clicking an event opens it instead of only picking its day. A click on
 * the empty part of the day still picks it.
 */
function CalModalDay({
  date,
  otherMonth,
  entries,
  maxChips,
  isToday,
  isSelected,
  onSelect,
  onNavigate,
}: {
  date: Date;
  otherMonth: boolean;
  entries: CalEntry[];
  /** How many chips this day's row can hold (month-layout.ts). */
  maxChips: number;
  isToday: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onNavigate: () => void;
}) {
  const shown = entries.slice(0, maxChips);
  const more = entries.length - shown.length;
  const spoken = date.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  const count = entries.length ? `, ${entries.length} ${entries.length === 1 ? "event" : "events"}` : "";
  return (
    <div
      onClick={onSelect}
      style={{
        minHeight: 0,
        minWidth: 0,
        overflow: "hidden",
        boxSizing: "border-box",
        borderRadius: 12,
        padding: "6px 6px 6px 7px",
        display: "flex",
        flexDirection: "column",
        gap: 2,
        background: otherMonth ? "rgba(var(--scrim-rgb),0.02)" : "var(--paper)",
        // Selected: a 2px ring drawn inside, so the day never changes size.
        border: `1px solid ${isSelected ? "var(--charcoal)" : "var(--hairline)"}`,
        boxShadow: isSelected ? "inset 0 0 0 1px var(--charcoal)" : "none",
        opacity: otherMonth ? 0.45 : 1,
        cursor: "pointer",
        transition: "border-color 120ms ease",
      }}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={isSelected}
        aria-label={`${spoken}${count}`}
        style={{
          alignSelf: "flex-start",
          flexShrink: 0,
          minWidth: 24,
          height: 24,
          boxSizing: "border-box",
          padding: isToday ? 0 : "4px 2px 0",
          borderRadius: 999,
          border: "none",
          background: isToday ? "var(--charcoal)" : "transparent",
          color: isToday ? "var(--paper)" : "var(--charcoal)",
          display: "flex",
          alignItems: isToday ? "center" : "flex-start",
          justifyContent: isToday ? "center" : "flex-start",
          fontFamily: "Fraunces, serif",
          fontSize: isToday ? 13 : 14,
          fontWeight: 800,
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        {date.getDate()}
      </button>
      {/* Spacer: the chips sit at the bottom of the day. */}
      <div style={{ flex: 1, minHeight: 0 }} />
      {shown.map((e) => (
        <CalChip key={`${e.kind}-${e.id}`} entry={e} onNavigate={onNavigate} />
      ))}
      {more > 0 ? (
        <button
          type="button"
          onClick={onSelect}
          aria-label={`${more} more on ${spoken}`}
          style={{
            flexShrink: 0,
            height: 12,
            padding: 0,
            border: "none",
            background: "transparent",
            textAlign: "left",
            fontFamily: "inherit",
            fontSize: 9.5,
            fontWeight: 700,
            lineHeight: "12px",
            color: "var(--ink-muted)",
            cursor: "pointer",
          }}
        >
          +{more} more
        </button>
      ) : null}
    </div>
  );
}

const CHIP_BASE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 3,
  height: 18,
  flexShrink: 0,
  minWidth: 0,
  boxSizing: "border-box",
  padding: "0 6px",
  borderRadius: 6,
  fontSize: 10,
  fontWeight: 700,
  lineHeight: "18px",
  textDecoration: "none",
  fontFamily: "inherit",
};

const CHIP_TEXT: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** The Going check, drawn (never a glyph), in the chip's own ink. */
function ChipCheck() {
  return (
    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0 }}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/**
 * One entry on a day, in the key (critique D13): Going solid coral with a
 * check, Interested a coral outline, yours plain with a bar in your colour.
 * A long title ends in "…" and the whole title is in the tooltip. An event
 * with a club is a link to the club page at that event; a personal entry
 * isn't a link (a click on it picks its day, through the day).
 */
function CalChip({ entry, onNavigate }: { entry: CalEntry; onNavigate: () => void }) {
  const kind = calKind(entry);
  const href = entryHref(entry);
  const style: React.CSSProperties = {
    ...CHIP_BASE,
    ...calChipStyle(kind, entry.kind === "personal" ? entry.color : null),
    paddingLeft: kind === "yours" ? 8 : 6,
  };
  const body = (
    <>
      {kind === "going" ? <ChipCheck /> : null}
      <span style={CHIP_TEXT}>{entry.title}</span>
    </>
  );
  if (!href) {
    return (
      <span title={entry.title} style={style}>
        {body}
      </span>
    );
  }
  const club = entry.kind === "rsvp" && entry.org ? `, ${entry.org.name}` : "";
  return (
    <Link
      href={href}
      title={entry.title}
      aria-label={`${entry.title}, ${CAL_KIND_WORD[kind]}${club}`}
      onClick={(e) => {
        // The day under it isn't picked: the click was for the event.
        e.stopPropagation();
        if (plainLeftClick(e)) onNavigate();
      }}
      className="vibe-press"
      style={style}
    >
      {body}
    </Link>
  );
}

/** The one-line key under the grid, drawn with the chips themselves. */
function CalKey() {
  const sample = (kind: CalKind) => (
    <span
      key={kind}
      style={{
        ...CHIP_BASE,
        ...calChipStyle(kind, kind === "yours" ? PERSONAL_DEFAULT_COLOR : null),
        paddingLeft: kind === "yours" ? 8 : 6,
      }}
    >
      {kind === "going" ? <ChipCheck /> : null}
      {CAL_KIND_WORD[kind]}
    </span>
  );
  return (
    <div
      role="group"
      aria-label="Colour key"
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
        paddingTop: 2,
        fontSize: 11,
        color: "var(--ink-muted)",
      }}
    >
      {sample("going")}
      {sample("interested")}
      {sample("yours")}
      <span style={{ marginLeft: 4 }}>Click an event to open its club.</span>
    </div>
  );
}

function ExportRow({
  glyph,
  title,
  sub,
  onClick,
}: {
  glyph: React.ReactNode;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "10px 12px",
        background: "transparent",
        border: "none",
        cursor: "pointer",
        textAlign: "left",
        borderRadius: 10,
        fontFamily: "inherit",
        width: "100%",
      }}
    >
      <div
        style={{
          width: 32,
          height: 32,
          borderRadius: 8,
          background: "rgba(var(--scrim-rgb),0.05)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          color: "var(--charcoal)",
        }}
      >
        {glyph}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--charcoal)" }}>{title}</div>
        <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{sub}</div>
      </div>
    </button>
  );
}

function ExportPopover({ onClose }: { onClose: () => void }) {
  const trigger = (label: string) => () => {
    if (label === "google") {
      // Google's import flow lives at calendar.google.com — pop it open.
      // First, synchronously inside the click: after an await, popup
      // blockers eat it.
      window.open(
        "https://calendar.google.com/calendar/u/0/r/settings/export",
        "_blank",
        "noopener",
      );
    }
    onClose();
    // All three options use the same .ics bundle — Apple Calendar, Outlook,
    // and Google Calendar's web UI all accept it on import. We expose three
    // labels so the user knows the right path on their device. downloadFile
    // won't save a refusal (a signed-out 401 is JSON) as the .ics; it says
    // what went wrong instead.
    void downloadFile("/api/me/calendar/ics", "vibe-calendar.ics", {
      failure: "Couldn't export your calendar.",
      success: "Calendar file downloaded. Open it to import.",
    });
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        top: 38,
        right: 0,
        zIndex: 20,
        width: 280,
        background: "var(--paper)",
        border: "1px solid var(--hairline)",
        borderRadius: 14,
        boxShadow: "0 16px 40px rgba(0,0,0,0.16)",
        padding: 8,
        fontFamily: "DM Sans, sans-serif",
      }}
    >
      <div
        style={{
          fontSize: 11,
          fontWeight: 800,
          color: "var(--ink-muted)",
          textTransform: "uppercase",
          letterSpacing: 0.4,
          padding: "6px 12px 4px",
        }}
      >
        Export to
      </div>
      <ExportRow
        glyph={
          <svg width="16" height="20" viewBox="0 0 384 512" fill="currentColor" aria-hidden>
            <path d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7-56.5.9-116.6 44.2-116.6 132.3 0 26 4.8 52.9 14.3 80.6 12.7 36.5 58.6 126.2 106.5 124.8 25-.6 42.7-17.7 75.2-17.7 31.6 0 47.9 17.7 75.8 17.7 48.3-.7 89.8-82.2 101.9-118.8-64.7-30.6-57.5-89.7-57.5-91.5zM246.1 65.3c30.5-36.2 27.7-69.2 26.8-81.3-26.9 1.6-58 18.4-75.7 39-19.5 22.1-31 49.4-28.5 81 29.2 2.2 55.8-12.8 77.4-38.7z" />
          </svg>
        }
        title="Apple Calendar"
        sub="Open the file with Calendar.app"
        onClick={trigger("apple")}
      />
      <ExportRow
        glyph={
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
            <rect x="3" y="4" width="18" height="17" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M3 8h18" stroke="currentColor" strokeWidth="1.5" />
            <path d="M8 3v3M16 3v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <text x="12" y="17" fontSize="7" fontWeight="700" textAnchor="middle" fill="currentColor">G</text>
          </svg>
        }
        title="Google Calendar"
        sub="Opens import settings + downloads .ics"
        onClick={trigger("google")}
      />
      <ExportRow
        glyph={
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden>
            <rect x="3" y="6" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M3 9l9 5 9-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        }
        title="Outlook"
        sub="Import the file in Outlook"
        onClick={trigger("outlook")}
      />
    </div>
  );
}

/**
 * One entry in the day panel. Oct 19, 2026 (critique D13): an event's title
 * opens its club page at the event, "Event chat" opens its chat when it has
 * one, and the club's name opens the club. A personal entry has no links and
 * keeps its Delete. The chip at the top says which key it is.
 */
function CalModalEventCard({
  entry,
  onDeleted,
  onNavigate,
}: {
  entry: CalEntry;
  onDeleted: () => void;
  onNavigate: () => void;
}) {
  const start = new Date(entry.starts_at);
  const time = start.toLocaleTimeString([], {
    hour: "numeric",
    minute: start.getMinutes() ? "2-digit" : undefined,
  });
  const isPersonal = entry.kind === "personal";
  const kind = calKind(entry);
  const href = entryHref(entry);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!isPersonal || busy) return;
    if (!confirm(`Delete "${entry.title}"?`)) return;
    setBusy(true);
    // Confirm, then remove: the card only goes once the server says so, and
    // a refusal toasts instead of reaching only the console.
    const r = await vibeRequest(`/api/me/personal-events/${entry.id}`, {
      method: "DELETE",
      failure: "Couldn't delete that event.",
    });
    setBusy(false);
    if (r.ok) onDeleted();
  };

  const go = (e: React.MouseEvent) => {
    if (plainLeftClick(e)) onNavigate();
  };
  const titleStyle: React.CSSProperties = {
    fontFamily: "Fraunces, serif",
    fontWeight: 800,
    fontSize: 14,
    color: "var(--charcoal)",
    textDecoration: "none",
    overflowWrap: "anywhere",
  };
  // The card's ways on are the app's quiet word, Delete its danger line (vibe-button.css, Dec 2, 2026).
  const cardWord = vbButton({ variant: "quiet", size: "sm" });

  return (
    <div
      style={{
        background: "var(--paper)",
        border: "1px solid var(--hairline)",
        borderRadius: 10,
        padding: "10px 12px",
        display: "flex",
        flexDirection: "column",
        gap: 4,
      }}
    >
      <span
        style={{
          ...CHIP_BASE,
          ...calChipStyle(kind, isPersonal ? entry.color : null),
          alignSelf: "flex-start",
          paddingLeft: kind === "yours" ? 8 : 6,
        }}
      >
        {kind === "going" ? <ChipCheck /> : null}
        {CAL_KIND_WORD[kind]}
      </span>
      {href ? (
        <Link href={href} onClick={go} className="vibe-press" style={titleStyle}>
          {entry.title}
        </Link>
      ) : (
        <div style={titleStyle}>{entry.title}</div>
      )}
      <div style={{ fontSize: 11, color: "var(--ink-muted)", fontWeight: 600 }}>
        {time}
        {entry.location ? ` · ${entry.location}` : ""}
      </div>
      {entry.kind === "rsvp" && entry.org ? (
        <Link
          href={`/orgs/${encodeURIComponent(entry.org.handle)}`}
          onClick={go}
          style={{ fontSize: 11, color: "var(--ink-muted)", textDecoration: "none", alignSelf: "flex-start" }}
        >
          {entry.org.name}
        </Link>
      ) : null}
      {entry.kind === "personal" && entry.notes ? (
        <div
          style={{
            fontSize: 12,
            color: "var(--charcoal)",
            opacity: 0.7,
            marginTop: 2,
            whiteSpace: "pre-wrap",
            lineHeight: 1.4,
          }}
        >
          {entry.notes}
        </div>
      ) : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 6 }}>
        {entry.kind === "rsvp" && entry.room_id ? (
          <Link href={eventChatHref(entry.room_id)} onClick={go} className={cardWord}>
            Event chat
          </Link>
        ) : null}
        {entry.kind === "rsvp" ? (
          <a href={`/api/events/${entry.id}/ics`} download className={cardWord}>
            Add to calendar app
          </a>
        ) : null}
        {isPersonal ? (
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            aria-busy={busy || undefined}
            className={vbButton({ variant: "danger", size: "sm" })}
          >
            Delete
          </button>
        ) : null}
      </div>
    </div>
  );
}

function AddPersonalEventForm({
  defaultDate,
  onClose,
  onCreated,
}: {
  defaultDate: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [time, setTime] = useState("09:00");
  const [location, setLocation] = useState("");
  const [notes, setNotes] = useState("");
  // Blue by default (Oct 19, 2026): coral is the key's colour for RSVPs.
  const [color, setColor] = useState(PERSONAL_DEFAULT_COLOR);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!title.trim()) {
      setError("Title is required.");
      return;
    }
    if (!date || !time) {
      setError("Pick a date and time.");
      return;
    }
    setBusy(true);
    try {
      const startsAt = new Date(`${date}T${time}:00`).toISOString();
      const res = await fetch("/api/me/personal-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          starts_at: startsAt,
          location: location.trim(),
          notes: notes.trim(),
          color,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save event");
    } finally {
      setBusy(false);
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.22)",
        zIndex: 10000,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 420,
          background: "var(--paper)",
          borderRadius: 18,
          padding: 22,
          boxShadow: "0 32px 96px rgba(0,0,0,0.4)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
          fontFamily: "DM Sans, sans-serif",
        }}
      >
        <div
          style={{
            fontFamily: "Fraunces, serif",
            fontWeight: 800,
            fontSize: 18,
            color: "var(--charcoal)",
          }}
        >
          New event
        </div>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 120))}
          placeholder="What is it?"
          style={addEventInput}
        />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 100px", gap: 8 }}>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            style={addEventInput}
          />
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            style={addEventInput}
          />
        </div>
        <input
          value={location}
          onChange={(e) => setLocation(e.target.value.slice(0, 200))}
          placeholder="Where? (optional)"
          style={addEventInput}
        />
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value.slice(0, 1000))}
          placeholder="Notes (optional)"
          rows={3}
          style={{ ...addEventInput, resize: "vertical", minHeight: 64 }}
        />
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: "var(--ink-muted)",
              textTransform: "uppercase",
              letterSpacing: 0.4,
            }}
          >
            Color
          </span>
          {EVENT_COLOR_PRESETS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={`Pick ${c}`}
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                background: c,
                border:
                  color === c
                    ? "2px solid var(--charcoal)"
                    : "2px solid rgba(var(--scrim-rgb),0.15)",
                cursor: "pointer",
                padding: 0,
              }}
            />
          ))}
        </div>
        {error ? (
          <div
            style={{
              fontSize: 12,
              color: "#C42B1C",
              background: "rgba(196,43,28,0.08)",
              padding: "6px 10px",
              borderRadius: 8,
            }}
          >
            {error}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={vbButton({ variant: "secondary" })}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={busy || !title.trim()}
            aria-busy={busy || undefined}
            className={vbButton({ variant: "primary" })}
          >
            {busy ? "Saving…" : "Save event"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Personal colours live in calendar-key.ts with the rest of the key (Oct
 *  19, 2026 repair: coral is out, it means an RSVP now). */
const EVENT_COLOR_PRESETS = PERSONAL_COLOR_PRESETS;

const addEventInput: React.CSSProperties = {
  width: "100%",
  border: "1px solid rgba(var(--scrim-rgb),0.14)",
  borderRadius: 10,
  padding: "8px 12px",
  fontSize: 14,
  fontFamily: "inherit",
  outline: "none",
  color: "var(--charcoal)",
  background: "var(--paper)",
  boxSizing: "border-box",
};

const calNavBtnStyle: React.CSSProperties = {
  width: 20,
  height: 20,
  borderRadius: 6,
  background: "transparent",
  border: "none",
  cursor: "pointer",
  color: "var(--ink-muted)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 13,
  flexShrink: 0,
  fontFamily: "DM Sans, sans-serif",
};

const calModalNavBtn: React.CSSProperties = {
  width: 32,
  height: 32,
  borderRadius: 8,
  background: "rgba(var(--scrim-rgb),0.04)",
  border: "none",
  cursor: "pointer",
  color: "var(--charcoal)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 14,
  fontWeight: 700,
  flexShrink: 0,
  fontFamily: "DM Sans, sans-serif",
};

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M8 1l5.5 1.8v4.4c0 3.6-2.4 6.4-5.5 7.3-3.1-.9-5.5-3.7-5.5-7.3V2.8L8 1z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        fill="rgba(240,200,74,0.25)"
      />
      <path
        d="M5.7 8.2l1.7 1.7L10.7 6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

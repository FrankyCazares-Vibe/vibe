"use client";

/**
 * VerifiedWatch (B4, Dec 9, 2026): the club page notices its own check.
 *
 * A new club waits for the founders to check it (`orgs.verified`), and the
 * officer who is waiting usually has the club's page open in a tab or the
 * phone app. Nothing reached that open page, so it kept saying "not
 * checked" until a reload by hand. This draws nothing. For officers of an
 * UNCHECKED club only, it asks the server for the page again
 * (router.refresh(), which keeps scroll and every open sheet) when the page
 * comes back on screen or into focus, at most once every 30 seconds. No
 * timer: a page nobody is looking at asks nothing. Once the page renders
 * checked, the listeners come off.
 *
 * On the way from unchecked to checked it also marks "clubs I run" stale
 * (club-switch.ts), so the Post as / Plus menus learn the club may now hold
 * events without waiting out their two-minute cache.
 *
 * Mounted by the club page (src/app/orgs/[handle]/page.tsx) as
 * `<VerifiedWatch handle=… verified=… isOfficer=… />`.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { markClubsYouRunStale } from "@/lib/orgs/club-switch";

import { becameVerified, shouldRecheckVerified, watchesForCheck } from "./verified-watch";

export default function VerifiedWatch({
  handle,
  verified,
  isOfficer,
}: {
  handle: string;
  verified: boolean;
  isOfficer: boolean;
}) {
  const router = useRouter();
  const watching = watchesForCheck(verified, isOfficer);

  // Unchecked → checked while open: the cached clubs-I-run list is wrong now.
  // Keyed by handle, so moving to another club's page never counts as a check.
  const seen = useRef<{ handle: string; verified: boolean } | null>(null);
  useEffect(() => {
    const prev = seen.current && seen.current.handle === handle ? seen.current.verified : null;
    seen.current = { handle, verified };
    if (isOfficer && becameVerified(prev, verified)) markClubsYouRunStale();
  }, [handle, verified, isOfficer]);

  useEffect(() => {
    if (!watching) return;
    // The page was just drawn by the server: that counts as the last ask.
    let lastAsked: number | null = Date.now();
    const recheck = () => {
      const now = Date.now();
      const visible = document.visibilityState === "visible";
      if (!shouldRecheckVerified({ verified: false, isOfficer: true, visible, lastAsked, now })) return;
      lastAsked = now;
      router.refresh();
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("focus", recheck);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("focus", recheck);
    };
  }, [watching, handle, router]);

  return null;
}

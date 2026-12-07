"use client";

/**
 * "Start check-in" / "Show check-in" in an event card's action row, for the
 * event's officers (contract 4.1, D7). Gated on `viewer_can_manage` alone,
 * so an org-less event's creator gets it too (can_manage_event lets them
 * in), and drawn only inside the check-in window: an hour before the start
 * to an hour after the end, the only time the door route would say yes.
 *
 * Starting goes to the door screen as its own page (doorPagePath), not an
 * overlay: it survives the events list dropping the card at the end time,
 * and opens on a second device. When the list already says check-in is
 * open, the pill is a plain link there.
 *
 * COLOURS. The card sits on the always-dark Events scene, so the pill is the
 * app's line (vibe-button.css, Dec 2, 2026) read as Night (`vb-night`).
 */
import { useEffect, useRef, useState } from "react";

import { useCampusNow } from "@/components/campus/tonight/use-campus-now";
import {
  CHECKIN_COPY,
  checkinPhase,
  doorPagePath,
  type CheckinCardEvent,
  type DoorResponse,
} from "@/lib/events/event-checkin";
import { vibeRequest } from "@/lib/feedback/request";
import { vbButton } from "@/components/ui/vibe-button";

export function StartCheckinAction({ ev, tone = "glass" }: { ev: CheckinCardEvent; tone?: "glass" | "page" }) {
  const pill = tone === "page" ? PAGE_PILL : PILL;
  // 0 until hydrated: the phase is null then, and nothing is drawn.
  const now = useCampusNow(60_000);
  const [busy, setBusy] = useState(false);
  // Synchronous twin of `busy`, so a double tap can't send two starts.
  const busyRef = useRef(false);

  // Back from the door with the browser's Back button: a page restored from
  // the back-forward cache would still say "Starting…" with nothing out.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      busyRef.current = false;
      setBusy(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  if (!ev.viewer_can_manage || checkinPhase(ev.starts_at, ev.ends_at, now) !== "open") return null;

  if (ev.checkin_open) {
    return (
      <a href={doorPagePath(ev.id)} className={pill}>
        {CHECKIN_COPY.showCheckin}
      </a>
    );
  }

  const start = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    // Not quiet: an officer's refusal is said in the server's own sentence
    // ("Check-in works from an hour before…", "Only the club's owner…").
    // Already open (another officer, or a stale list) answers ok too.
    const r = await vibeRequest<DoorResponse>(
      `/api/events/${encodeURIComponent(ev.id)}/checkin/door`,
      { method: "POST", failure: "Couldn't start check-in." },
    );
    if (r.ok) {
      // Stays "Starting…" while the door page loads.
      window.location.assign(doorPagePath(ev.id));
      return;
    }
    busyRef.current = false;
    setBusy(false);
  };

  return (
    <button
      type="button"
      className={pill}
      // aria-disabled, not disabled: a disabled button drops keyboard focus.
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={() => void start()}
    >
      {busy ? CHECKIN_COPY.starting : CHECKIN_COPY.startCheckin}
    </button>
  );
}

/** In the card's action row beside Manage attendees: the line, at the in-row size. */
const PILL = vbButton({ variant: "secondary", size: "sm", className: "vb-night" });
/** The same line on a card that follows the look (round 5, Dec 7, 2026): the page's own set. */
const PAGE_PILL = vbButton({ variant: "secondary", size: "sm" });

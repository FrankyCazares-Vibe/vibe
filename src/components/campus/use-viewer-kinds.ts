"use client";

/**
 * useViewerKinds(): the signed-in student's OWN "What are you into?" club
 * kinds (Dec 10, 2026), for For you's ranking on Clubs ("Walk in this week")
 * and Events ("More from clubs").
 *
 * Read from GET /api/me/profile-bootstrap (`interestKinds`, owner only: the
 * route reads them for the signed-in user's own id). They never leave this
 * browser and are never shown to anyone else; the only words they make are
 * "Fits <kind>" on the student's own screen.
 *
 * One read per page load, shared by every caller (a module-level promise).
 * `known` turns true once the read settles, a failure or a 6 s wait
 * included (then the kinds are empty and For you ranks the way it did
 * before), so the Events tab can wait for it before it locks its opening
 * view.
 */
import { useEffect, useState } from "react";

import { readOwnAnswers } from "@/components/campus/finish-profile-view";
import { clubKindsOf, type ClubKind } from "@/lib/profile/club-kinds";

export type ViewerKinds = { known: boolean; kinds: readonly ClubKind[] };

const NONE: readonly ClubKind[] = Object.freeze([]);
let shared: Promise<readonly ClubKind[]> | null = null;
let settled: readonly ClubKind[] | null = null;

/** A slow read never holds the Events tab: after this it settles with none. */
const READ_BUDGET_MS = 6000;

function loadViewerKinds(): Promise<readonly ClubKind[]> {
  if (!shared) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), READ_BUDGET_MS);
    shared = fetch("/api/me/profile-bootstrap", { cache: "no-store", credentials: "same-origin", signal: ac.signal })
      .then(async (res) => (res.ok ? clubKindsOf(readOwnAnswers(await res.json()).kinds) : NONE))
      .catch(() => NONE)
      .finally(() => clearTimeout(timer))
      .then((kinds) => {
        settled = kinds;
        return kinds;
      });
  }
  return shared;
}

/** A save elsewhere (Finish your profile, Settings) changed them: read again next time. */
export function forgetViewerKinds(): void {
  shared = null;
  settled = null;
}

export function useViewerKinds(): ViewerKinds {
  const [state, setState] = useState<ViewerKinds>(() =>
    settled ? { known: true, kinds: settled } : { known: false, kinds: NONE },
  );
  useEffect(() => {
    if (state.known) return;
    let live = true;
    void loadViewerKinds().then((kinds) => {
      if (live) setState({ known: true, kinds });
    });
    return () => {
      live = false;
    };
  }, [state.known]);
  return state;
}

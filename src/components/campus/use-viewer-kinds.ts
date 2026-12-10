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
 * A save (setViewerKinds) pushes the new kinds to every mounted caller.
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

/**
 * A read only writes `settled` while it is still the current one: a save
 * (setViewerKinds) or a forget that lands mid-read replaces `shared`, and
 * the old read's answer (or its 6 s abort) must not put the pre-save kinds
 * back for hooks that mount later.
 */
function loadViewerKinds(): Promise<readonly ClubKind[]> {
  if (!shared) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), READ_BUDGET_MS);
    const read: Promise<readonly ClubKind[]> = fetch("/api/me/profile-bootstrap", {
      cache: "no-store",
      credentials: "same-origin",
      signal: ac.signal,
    })
      .then(async (res) => (res.ok ? clubKindsOf(readOwnAnswers(await res.json()).kinds) : NONE))
      .catch(() => NONE)
      .finally(() => clearTimeout(timer))
      .then((kinds) => {
        if (shared === read) settled = kinds;
        return kinds;
      });
    shared = read;
  }
  return shared;
}

/** For tests: what a hook mounting now would start from (null = not known yet). */
export function peekViewerKinds(): readonly ClubKind[] | null {
  return settled;
}

/** Every mounted useViewerKinds(), so a save reaches lists already on screen. */
const listeners = new Set<(kinds: readonly ClubKind[]) => void>();

/**
 * A save elsewhere (Finish your profile, Settings) set new kinds: remember
 * them and hand them to every mounted hook, so For you re-ranks at once
 * (its lists are memoized on the kinds) without a reload.
 */
export function setViewerKinds(raw: unknown): void {
  const kinds = clubKindsOf(raw);
  settled = kinds;
  shared = Promise.resolve(kinds);
  listeners.forEach((l) => l(kinds));
}

/** The kinds changed but the new ones aren't known: every hook reads again. */
export function forgetViewerKinds(): void {
  shared = null;
  settled = null;
  const read = loadViewerKinds();
  void read.then((kinds) => {
    // A save that landed during this read wins: don't push the older kinds.
    if (shared === read) listeners.forEach((l) => l(kinds));
  });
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
  useEffect(() => {
    const l = (kinds: readonly ClubKind[]) => setState({ known: true, kinds });
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return state;
}

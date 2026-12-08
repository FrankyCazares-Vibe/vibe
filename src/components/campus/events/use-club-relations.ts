"use client";

/**
 * useClubRelations(): which clubs the viewer is in and which they follow, for
 * the Events tab's "For you" (PLAN §2, §3d, call C3). No server change: one
 * read of `GET /api/orgs?filter=following` per page, shared by the phone and
 * the desktop Events tabs, the same module-promise pattern as `readMyClubIds`
 * in campus-home.tsx.
 *
 * The body is `{ ok, orgs: [...], has_more, ... }` (`followingResponse` in
 * src/app/api/orgs/route.ts). Every row carries `id` and `role` ("owner",
 * "admin", "member", or null when the viewer only follows). Members always
 * follow, so the one list holds both; `parseRelations` splits it and reads
 * nothing else from the rows. The read is the viewer's own rows and isn't
 * campus-scoped, so it holds while visiting another campus.
 *
 * Every mount, and every change of the caller's `refreshKey`, asks again, so
 * a join or follow made in the Orgs tab (or after For you's own "Find clubs")
 * reaches For you without a reload. Two mounts at once share the one read in
 * flight. The last good answer is kept only so a later mount paints ready at
 * once, with no skeleton flash, while the fresh read runs.
 *
 * A failed first read reports "failed" so the tab can settle (For you then
 * shows no Your-clubs shelf and no false "no picks" card). A failed re-read
 * keeps the good answer already on screen, like the rest of the tab.
 */
import { useEffect, useState } from "react";

import { vibeRequest } from "@/lib/feedback/request";

import { FAILED_RELATIONS, LOADING_RELATIONS, parseRelations, type ClubRelations } from "./for-you-view";

/** The one read in flight; null once it settles, so the next ask reads again. */
let relationsRead: Promise<ClubRelations> | null = null;
/** The last good answer, so a later mount (a desktop campus switch) starts ready, with no skeleton flash. */
let relationsReady: ClubRelations | null = null;

function readClubRelations(): Promise<ClubRelations> {
  if (!relationsRead) {
    const read: Promise<ClubRelations> = vibeRequest<unknown>("/api/orgs?filter=following", {
      cache: "no-store",
      // Quiet: the Events tab works without it (everything sits under "More
      // from clubs"), so a failure never toasts.
      quiet: true,
      failure: "Couldn't load your clubs.",
    }).then((r) => {
      const rel = r.ok ? parseRelations(r.data) : FAILED_RELATIONS;
      // Settled either way: forget the read, so the next ask reads again.
      if (relationsRead === read) relationsRead = null;
      if (rel.status === "ready") {
        relationsReady = rel;
        return rel;
      }
      return FAILED_RELATIONS;
    });
    relationsRead = read;
  }
  return relationsRead;
}

/**
 * `refreshKey`: any value; when it changes, the hook reads again (say, a
 * count of joins and follows made on this page). Leave it out to read once
 * per mount.
 */
export function useClubRelations(refreshKey?: unknown): ClubRelations {
  // Only a good answer is reused; null on the server and on the first client
  // render of a page load, so hydration matches.
  const [rel, setRel] = useState<ClubRelations>(() => relationsReady ?? LOADING_RELATIONS);

  useEffect(() => {
    let live = true;
    // The answer lands in the promise's callback, never in the effect body.
    void readClubRelations().then((next) => {
      if (!live) return;
      // Why (Dec 8, 2026): every Events visit reads again, so one flaky
      // request on the way back used to wipe the Your-clubs shelf and the
      // club-based picks. A failure never replaces a good answer.
      setRel((prev) => (next.status === "failed" && prev.status === "ready" ? prev : next));
    });
    return () => {
      live = false;
    };
  }, [refreshKey]);

  return rel;
}

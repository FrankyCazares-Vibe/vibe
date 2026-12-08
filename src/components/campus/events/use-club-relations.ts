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
 * A failed read is forgotten, so the next mount asks again; the hook still
 * reports "failed" so the tab can settle (For you then shows no Your-clubs
 * shelf and no false "no picks" card). A join or follow made on this page
 * shows after a reload, the same as `readMyClubIds`.
 */
import { useEffect, useState } from "react";

import { vibeRequest } from "@/lib/feedback/request";

import { FAILED_RELATIONS, LOADING_RELATIONS, parseRelations, type ClubRelations } from "./for-you-view";

/** The one read in flight or answered for this page; null when none, or after a failure. */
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
      if (rel.status === "ready") {
        relationsReady = rel;
        return rel;
      }
      // Forget a failure, so the next mount reads again.
      if (relationsRead === read) relationsRead = null;
      return FAILED_RELATIONS;
    });
    relationsRead = read;
  }
  return relationsRead;
}

export function useClubRelations(): ClubRelations {
  // Only a good answer is reused; null on the server and on the first client
  // render of a page load, so hydration matches.
  const [rel, setRel] = useState<ClubRelations>(() => relationsReady ?? LOADING_RELATIONS);

  useEffect(() => {
    let live = true;
    // The answer lands in the promise's callback, never in the effect body.
    void readClubRelations().then((next) => {
      if (live) setRel(next);
    });
    return () => {
      live = false;
    };
  }, []);

  return rel;
}

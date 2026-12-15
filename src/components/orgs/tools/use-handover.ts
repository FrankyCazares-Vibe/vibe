"use client";

/**
 * Club settings' read of the club's hand-over (Dec 14, 2026; SPEC.md part B):
 * the one offer, for the owner or the officer asked, and, for an owner with
 * nothing waiting, the officers who could be asked (the same officer-only
 * list Officers and titles shows). The buttons are HandoverBlock.tsx's.
 */
import { useCallback, useEffect, useState } from "react";

import { asLoadFailure, type LoadFailure } from "@/components/feedback/LoadFailed";
import { vibeRequest } from "@/lib/feedback/request";

import { HANDOVER_COPY, offerFor, readHandover, type HandoverState } from "./handover-view";
import { handoverOfficers } from "./member-rules";
import type { MemberRow, ToolsClub } from "./types";

export type HandoverRead = {
  state: HandoverState | null;
  failure: LoadFailure | null;
  /** Null until they are read. Only an owner with nothing waiting reads them. */
  officers: MemberRow[] | null;
  officersFailure: LoadFailure | null;
  /** What a button's answer said: shown at once, with no second read. */
  setState: (next: HandoverState) => void;
  /** Read it all again (Retry, or a refusal that says the screen is out of date). */
  reload: () => void;
};

export function handoverUrl(handle: string): string {
  return `/api/orgs/${encodeURIComponent(handle)}/handover`;
}

export function useHandover(club: ToolsClub): HandoverRead {
  const { handle, role, viewerId } = club;
  const [state, setState] = useState<HandoverState | null>(null);
  const [failure, setFailure] = useState<LoadFailure | null>(null);
  const [officers, setOfficers] = useState<MemberRow[] | null>(null);
  const [officersFailure, setOfficersFailure] = useState<LoadFailure | null>(null);
  const [seq, setSeq] = useState(0);

  // `role` too: after a yes the page is read again, and the new owner's
  // answer isn't the officer's.
  useEffect(() => {
    let cancelled = false;
    void vibeRequest<unknown>(handoverUrl(handle), { cache: "no-store", quiet: true, failure: HANDOVER_COPY.loadFailed }).then((r) => {
      if (cancelled) return;
      const next = r.ok ? readHandover(r.data) : null;
      if (next) setState(next);
      setFailure(next ? null : asLoadFailure(r, HANDOVER_COPY.loadFailed));
    });
    return () => {
      cancelled = true;
    };
  }, [handle, role, seq]);

  const wantsOfficers = role === "owner" && !club.hidden && state?.available === true && offerFor(role, state) === null;
  useEffect(() => {
    if (!wantsOfficers) return;
    let cancelled = false;
    void vibeRequest<{ members?: MemberRow[] }>(`/api/orgs/${encodeURIComponent(handle)}/members`, {
      cache: "no-store",
      quiet: true,
      failure: HANDOVER_COPY.officersFailed,
    }).then((r) => {
      if (cancelled) return;
      const rows = r.ok && Array.isArray(r.data.members) ? r.data.members : null;
      if (rows) setOfficers(handoverOfficers({ role: "owner", selfId: viewerId }, rows));
      setOfficersFailure(rows ? null : asLoadFailure(r, HANDOVER_COPY.officersFailed));
    });
    return () => {
      cancelled = true;
    };
  }, [wantsOfficers, handle, viewerId, seq]);

  const reload = useCallback(() => {
    setFailure(null);
    setOfficersFailure(null);
    setSeq((n) => n + 1);
  }, []);

  return { state, failure, officers, officersFailure, setState, reload };
}

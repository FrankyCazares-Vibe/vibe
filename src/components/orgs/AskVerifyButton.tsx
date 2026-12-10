"use client";

/**
 * "Ask Vibe to verify", for a club's owner and officers (Dec 9, 2026). One tap
 * sends Vibe's admins a notice about the club; the route sends at most one a
 * day per club, whoever taps. When the club is verified the button turns into
 * "Verified ✓", and the officers get their own notice.
 *
 * SELF-CONTAINED: give it the club's handle. It reads its first state from
 * GET /api/orgs/[slug]/verify-request and shows nothing until it knows (or
 * when the viewer isn't staff: the GET answers 403/404 and it stays empty).
 * Mounted on the setup list (SetupList.tsx), and (Dec 10, 2026, walk R16)
 * wherever an unchecked club tells its officers it needs Vibe: the members'
 * link panel of a club with no setup list (its /setup page and tools panel)
 * and the officers' Up next line "Events need a verified club." A club
 * started from the Clubs tab has no setup list, so it had no way to ask.
 */
import { useEffect, useState } from "react";

import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { ORG_COPY } from "@/lib/orgs/join-copy";

import { quietStyle } from "./club-tool-styles";

type State = "loading" | "hidden" | "ready" | "sending" | "asked" | "asked_today" | "verified";
type Answer = { verified?: unknown; asked?: unknown; already?: unknown };

const COPY = ORG_COPY.verifyAsk;

/**
 * More than one of these can be on screen for the same club (desktop: the
 * tools panel beside the page's Up next line). After a successful ask the
 * button that asked tells the others, so they all agree.
 */
export const VERIFY_ASKED_EVENT = "vibe:verify-asked";
type AskedDetail = { slug: string; verified: boolean };

export function AskVerifyButton({ slug }: { slug: string }) {
  const [state, setState] = useState<State>("loading");
  const api = `/api/orgs/${encodeURIComponent(slug)}/verify-request`;

  useEffect(() => {
    const ctrl = new AbortController();
    void (async () => {
      const r = await vibeRequest<Answer>(api, { quiet: true, failure: COPY.failed, signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      if (!r.ok) return setState("hidden");
      if (r.data.verified === true) return setState("verified");
      setState(r.data.asked === true ? "asked_today" : "ready");
    })();
    return () => ctrl.abort();
  }, [api]);

  useEffect(() => {
    function onAsked(e: Event) {
      const d = (e as CustomEvent<AskedDetail>).detail;
      if (!d || d.slug !== slug) return;
      setState((cur) => {
        if (cur === "hidden" || cur === "verified") return cur;
        if (d.verified) return "verified";
        // The one that asked keeps "asked"; the rest say it was done today.
        return cur === "asked" ? cur : "asked_today";
      });
    }
    window.addEventListener(VERIFY_ASKED_EVENT, onAsked);
    return () => window.removeEventListener(VERIFY_ASKED_EVENT, onAsked);
  }, [slug]);

  async function ask() {
    setState("sending");
    const r = await vibeRequest<Answer>(api, { method: "POST", failure: COPY.failed });
    if (!r.ok) return setState("ready");
    const verified = r.data.verified === true;
    setState(verified ? "verified" : r.data.already === true ? "asked_today" : "asked");
    const detail: AskedDetail = { slug, verified };
    window.dispatchEvent(new CustomEvent<AskedDetail>(VERIFY_ASKED_EVENT, { detail }));
  }

  if (state === "loading" || state === "hidden") return null;
  if (state === "verified") {
    return (
      <button type="button" disabled className={vbButton({ variant: "secondary", status: true, block: true })}>
        {COPY.verified}
      </button>
    );
  }
  const done = state === "asked" || state === "asked_today";
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <button
        type="button"
        onClick={() => void ask()}
        disabled={state === "sending" || done}
        aria-busy={state === "sending"}
        className={vbButton({ variant: "secondary", status: done, block: true })}
      >
        {state === "sending" ? COPY.sending : done ? COPY.asked : COPY.button}
      </button>
      {done ? (
        <p role="status" style={quietStyle}>
          {state === "asked" ? COPY.askedSub : COPY.askedToday}
        </p>
      ) : null}
    </div>
  );
}

export default AskVerifyButton;

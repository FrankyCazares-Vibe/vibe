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
 * Mounted on the setup list (SetupList.tsx).
 */
import { useEffect, useState } from "react";

import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import { ORG_COPY } from "@/lib/orgs/join-copy";

import { quietStyle } from "./club-tool-styles";

type State = "loading" | "hidden" | "ready" | "sending" | "asked" | "asked_today" | "verified";
type Answer = { verified?: unknown; asked?: unknown; already?: unknown };

const COPY = ORG_COPY.verifyAsk;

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

  async function ask() {
    setState("sending");
    const r = await vibeRequest<Answer>(api, { method: "POST", failure: COPY.failed });
    if (!r.ok) return setState("ready");
    if (r.data.verified === true) return setState("verified");
    setState(r.data.already === true ? "asked_today" : "asked");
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

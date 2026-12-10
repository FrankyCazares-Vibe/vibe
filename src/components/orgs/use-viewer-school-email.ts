"use client";

/**
 * The signed-in account's school email, for a screen that checks up front
 * (Start a club). One read of `GET /api/me/onboarding-state`, the route the
 * login page, the campus banner and the tour already use; no new endpoint.
 *
 * Only "confirmed" is kept for the rest of the visit: an account that
 * confirms on /auth/school-email comes back here by a client navigation, so
 * a kept "unconfirmed" would still ask. A read that takes longer than
 * `waitMs` (or fails) answers "unknown", and the screen shows its form; the
 * route is the boundary either way.
 */
import { useEffect, useState } from "react";

import { viewerSchoolEmail, type ViewerSchoolEmail } from "./officer-email-ui";

let confirmedThisVisit = false;

export function useViewerSchoolEmail(waitMs = 2000): ViewerSchoolEmail | "checking" {
  const [state, setState] = useState<ViewerSchoolEmail | "checking">(() => (confirmedThisVisit ? "confirmed" : "checking"));

  useEffect(() => {
    if (confirmedThisVisit) return;
    const ctrl = new AbortController();
    let settled = false;
    const settle = (next: ViewerSchoolEmail) => {
      if (settled) return;
      settled = true;
      if (next === "confirmed") confirmedThisVisit = true;
      setState(next);
    };
    const timer = window.setTimeout(() => settle("unknown"), waitMs);
    fetch("/api/me/onboarding-state", { cache: "no-store", credentials: "same-origin", signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: unknown) => settle(viewerSchoolEmail(body)))
      .catch(() => settle("unknown"))
      .finally(() => window.clearTimeout(timer));
    return () => {
      settled = true;
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [waitMs]);

  return state;
}

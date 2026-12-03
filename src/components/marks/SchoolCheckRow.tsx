"use client";

import Link from "next/link";
import { useState, type JSX } from "react";

import { vbButton } from "@/components/ui/vibe-button";
import { vibeRequest } from "@/lib/feedback/request";
import {
  SCHOOL_CHECK_ROW_COPY,
  SCHOOL_CHECK_ROW_HREF,
  SCHOOL_CHECK_ROW_SETTING,
} from "@/lib/profile/badge-marks";

/**
 * The one quiet row on your own profile when you don't have the school email
 * check (src/lib/profile/badge-marks.ts): "Add a school email check" opens
 * Settings' school email section, and "Not now" hides the row on every
 * device. It is optional and never blocks anything: no reminder, no count,
 * no dot.
 *
 * `show` comes from the owner's own bootstrap (`showSchoolCheckRow`), never
 * from a public profile. Not now hides the row at once and saves
 * `school_check_row: "hidden"` in the account's settings; if that save
 * fails, the row comes back with a line saying so.
 */
/** Both words are the app's quiet button (vibe-button.css, Dec 2, 2026). */
const QUIET = vbButton({ variant: "quiet", size: "sm" });

export function SchoolCheckRow({ show }: { show: boolean }): JSX.Element | null {
  const [state, setState] = useState<"shown" | "saving" | "saved" | "failed">("shown");
  if (!show || state === "saving" || state === "saved") return null;

  const notNow = async () => {
    setState("saving");
    const r = await vibeRequest("/api/me/otto/settings", {
      method: "PATCH",
      json: { [SCHOOL_CHECK_ROW_SETTING]: "hidden" },
      failure: SCHOOL_CHECK_ROW_COPY.saveFailed,
      quiet: true,
    });
    setState(r.ok ? "saved" : "failed");
  };

  return (
    <div className="vibe-school-check-row" data-row="school-check">
      <Link href={SCHOOL_CHECK_ROW_HREF} className={QUIET}>
        {SCHOOL_CHECK_ROW_COPY.add}
      </Link>
      <button type="button" className={QUIET} onClick={() => void notNow()}>
        {SCHOOL_CHECK_ROW_COPY.notNow}
      </button>
      <span role="status" className="vibe-school-check-row-error">
        {state === "failed" ? SCHOOL_CHECK_ROW_COPY.saveFailed : ""}
      </span>
    </div>
  );
}

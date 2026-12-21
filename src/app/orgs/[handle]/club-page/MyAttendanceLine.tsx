"use client";

import { useEffect, useState, type CSSProperties, type JSX } from "react";

import { myAttendanceLine, readAttendance } from "@/lib/orgs/attendance-words";

/**
 * A member's own number on the club page (Dec 16, 2026; design call c):
 * "You've come to 3 of our events this term", under "You're a member.".
 * Read once from GET /api/orgs/[slug]/attendance (the member's answer holds
 * their own row only). Draws nothing at 0, while it loads, or on any failure:
 * a missing line never blocks the page. Theme tokens: the page is a night
 * island.
 */
export function MyAttendanceLine({ handle }: { handle: string }): JSX.Element | null {
  const [line, setLine] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/orgs/${encodeURIComponent(handle)}/attendance`, { cache: "no-store" });
        if (!res.ok) return;
        const body: unknown = await res.json();
        if (!cancelled) setLine(myAttendanceLine(readAttendance(body).mine));
      } catch {
        // Offline or a bad answer: no line.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [handle]);

  if (!line) return null;
  return <p style={lineStyle}>{line}</p>;
}

const lineStyle: CSSProperties = {
  margin: 0,
  // In line with "You're a member." after its check (16 + 8).
  paddingLeft: 24,
  fontSize: 13.5,
  lineHeight: "19px",
  color: "var(--ink-muted)",
  overflowWrap: "anywhere",
};

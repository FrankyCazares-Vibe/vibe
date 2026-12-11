/**
 * The By request and invited-club chips (Dec 11, 2026, design 4.2), the
 * siblings of the "Members only" chip: the same quiet outlined pill, the
 * same tones and sizes, words from REQUEST_COPY.
 *
 * - "By request": the event's admission is "request" (people ask to go).
 * - "Invited clubs": an invited event, seen by the host club's members and
 *   officers (they know it isn't public).
 * - "Your club is invited": the viewer is here through an invited club.
 *
 * Words only, never a button, never coral (coral is for actions). Draws
 * nothing when no chip applies. No "use client": no hooks.
 */
import type { CSSProperties, ReactElement } from "react";

import { REQUEST_COPY } from "@/lib/events/request-copy";

import type { MembersOnlyChipSize, MembersOnlyChipTone } from "./MembersOnlyChip";

// MembersOnlyChip's own numbers, so the chips sit side by side as one set.
const TONES: Record<MembersOnlyChipTone, CSSProperties> = {
  page: {
    border: "1px solid rgba(var(--scrim-rgb), 0.18)",
    background: "rgba(var(--scrim-rgb), 0.04)",
    color: "var(--ink-2)",
  },
  glass: {
    border: "1px solid rgba(255,255,255,0.18)",
    background: "transparent",
    color: "rgba(255,255,255,0.78)",
  },
  hero: {
    border: "1px solid rgba(250,247,242,0.16)",
    background: "rgba(12,11,11,0.62)",
    color: "#F6F1EA",
  },
};

const SIZES: Record<MembersOnlyChipSize, CSSProperties> = {
  row: { height: 16, padding: "0 6px", fontSize: 10, lineHeight: "14px" },
  pill: { height: 22, padding: "0 8px", fontSize: 11, lineHeight: "16px" },
};

/** Which chips an event payload earns; pure, so the card and the sheet agree. */
export function eventModeChipWords(ev: {
  admission?: unknown;
  visibility?: unknown;
  viewer_invited?: unknown;
}): string[] {
  const out: string[] = [];
  if (ev.admission === "request") out.push(REQUEST_COPY.chip);
  // Through an invited club: say so. A host member sees the event's own mode instead.
  if (ev.viewer_invited === true) out.push(REQUEST_COPY.yourClubInvited);
  else if (ev.visibility === "invited") out.push(REQUEST_COPY.invitedChip);
  return out;
}

export function EventModeChips({
  words,
  tone = "page",
  size = "pill",
  style,
}: {
  /** From `eventModeChipWords`. */
  words: readonly string[];
  tone?: MembersOnlyChipTone;
  size?: MembersOnlyChipSize;
  /** Placement only (a margin); the look is the tone's. */
  style?: CSSProperties;
}): ReactElement | null {
  if (!words.length) return null;
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 6, ...style }}>
      {words.map((w) => (
        <span
          key={w}
          data-event-mode=""
          style={{
            display: "inline-flex",
            alignItems: "center",
            flexShrink: 0,
            boxSizing: "border-box",
            borderRadius: 999,
            fontFamily: "DM Sans, sans-serif",
            fontWeight: 700,
            letterSpacing: "0.01em",
            whiteSpace: "nowrap",
            ...SIZES[size],
            ...TONES[tone],
          }}
        >
          {w}
        </span>
      ))}
    </span>
  );
}

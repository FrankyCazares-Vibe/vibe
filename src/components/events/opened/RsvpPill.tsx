"use client";

/**
 * The Going / Interested pill (round 5, board R5_4): the same outline pill on
 * the Events card and in the opened event, filled in ink once it's the
 * student's answer ("Going ✓"). Gold stays the date tile's alone.
 *
 * Away from home (visiting a campus, C5) a new answer is refused, so the
 * pill is off and says why; the pill holding the student's own answer stays
 * live, and a tap only takes their name off. Same rules as the old
 * RsvpButton in campus-home.
 *
 * Colours: the palette's ink chip when on, the ink tint `--scrim-rgb` for
 * the outline (white in Night, near-black in Light), so it follows the look.
 */
import type { CSSProperties, MouseEvent } from "react";

import { palette, SERIF } from "@/components/mobile/messages/v2-tokens";

import { pillSpoken, pillWords } from "./opened-words";

export function RsvpPill({
  kind,
  on,
  night,
  size,
  busy,
  blockedTitle,
  removeHint,
  onPress,
  style,
}: {
  kind: "going" | "maybe";
  on: boolean;
  night: boolean;
  /** "card": the list card's 36px footer pill; "sheet": the opened event's 54px key. */
  size: "card" | "sheet";
  /** The RSVP is out: busy, not off. */
  busy: boolean;
  /** Set while a new answer can't happen here: the pill is off and says why. */
  blockedTitle?: string;
  /** Away from home, on the student's own answer: a tap takes their name off. */
  removeHint?: string;
  onPress: () => void;
  style?: CSSProperties;
}) {
  const t = palette(night);
  const blocked = blockedTitle !== undefined;
  const words = pillWords(kind, on);
  const card = size === "card";
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-busy={busy || undefined}
      disabled={busy || blocked}
      title={blockedTitle ?? removeHint}
      aria-label={pillSpoken(words, blockedTitle, removeHint) ?? undefined}
      onClick={(e: MouseEvent) => {
        // The card opens the event on a tap anywhere else; this is its own.
        e.stopPropagation();
        onPress();
      }}
      style={{
        flexShrink: 0,
        minWidth: 0,
        height: card ? 36 : undefined,
        minHeight: card ? undefined : 54,
        padding: card ? "0 16px" : "0 12px",
        boxSizing: "border-box",
        borderRadius: 999,
        border: `1px solid ${on ? t.activeChip.bg : "rgba(var(--scrim-rgb),0.5)"}`,
        background: on ? t.activeChip.bg : "transparent",
        color: on ? t.activeChip.ink : t.ink,
        fontFamily: SERIF,
        fontWeight: 800,
        fontSize: card ? 15 : 18,
        fontVariationSettings: "'SOFT' 100",
        whiteSpace: "nowrap",
        cursor: blocked ? "not-allowed" : busy ? "progress" : "pointer",
        opacity: blocked ? 0.4 : 1,
        WebkitTapHighlightColor: "transparent",
        ...style,
      }}
    >
      {words}
    </button>
  );
}

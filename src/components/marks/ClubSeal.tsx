import type { JSX } from "react";

import { CLUB_SEAL_LABEL, CLUB_SEAL_SVG, clubHasSeal, markColor } from "@/lib/profile/badge-marks";

/**
 * A club's gold seal, "Verified by Vibe" (src/lib/profile/badge-marks.ts).
 * It draws nothing unless `verified` is exactly `true`, so a caller passes
 * the club's own column and never decides by itself.
 *
 * - Icon only (the default): a 14px seal named "Verified by Vibe" for screen
 *   readers, for rows where the club's name is beside it.
 * - `label`: the seal with the words beside it, where there's room.
 *
 * `tone="night"` for a surface that is dark in both looks (glass panels,
 * onboarding). Elsewhere the `--club-seal` token follows the theme. No hooks,
 * so server pages can draw it too.
 */
export function ClubSeal({
  verified,
  size = 14,
  tone = "auto",
  label = false,
}: {
  verified: unknown;
  size?: number;
  tone?: "auto" | "night";
  label?: boolean;
}): JSX.Element | null {
  if (!clubHasSeal(verified)) return null;
  const color = markColor("clubSeal", tone);
  const svg = (
    <svg width={size} height={size} viewBox={CLUB_SEAL_SVG.viewBox} aria-hidden="true" focusable="false" style={{ flexShrink: 0, display: "block" }}>
      <path fill="currentColor" d={CLUB_SEAL_SVG.d} />
    </svg>
  );
  if (label) {
    return (
      <span className="vibe-club-seal vibe-club-seal--label" data-mark="club-seal" style={{ color }}>
        {svg}
        <span>{CLUB_SEAL_LABEL}</span>
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={CLUB_SEAL_LABEL}
      title={CLUB_SEAL_LABEL}
      className="vibe-club-seal"
      data-mark="club-seal"
      style={{ color }}
    >
      {svg}
    </span>
  );
}

/**
 * A club's colour and its mark without a logo (Dec 9, 2026, cohesion 2.5).
 *
 * The same club used to wear a different colour on every surface: the old
 * coral-into-violet tile on its own page, the share picture and its posts,
 * one of eight colours on the Clubs tab, the Events rows and Up next. This
 * is now the one answer, keyed on the club's id, for every surface that
 * draws a club with no logo: the club page's header, its posts, the Look
 * section's preview and the link picture (src/lib/og/club-card.tsx).
 *
 * It is the Clubs tab's own answer (tonight/org-mark.ts, which keeps itself
 * in step with the feed's post cards by test), so nothing here can drift
 * from it: these are names for the club page to use, not a second palette.
 *
 * PURE: no React, no DOM, nothing from the server.
 */
import { colorForOrg, hexToRgba, initialsForOrg, orgMarkBackground } from "@/components/campus/tonight/org-mark";

/** The club's one colour, a "#RRGGBB" from the shared eight. */
export function clubColor(clubId: string): string {
  return colorForOrg(clubId);
}

/** "Climbing Club" → "CC", the Clubs tab's initials. */
export function clubInitials(name: string): string {
  return initialsForOrg(name);
}

/** The tile behind the initials: the club's colour, 0.95 into 0.6, as the Clubs tab draws it. */
export function clubMarkBackground(clubId: string): string {
  return orgMarkBackground(clubId);
}

/**
 * The mark's whole CSS `background`: the logo over the club's tile (so a
 * slow or broken picture still shows the club's colour), or the tile alone.
 * `logoUrl` is quoted, so a URL with a space or a bracket can't break out.
 */
export function clubMarkPaint(clubId: string, logoUrl: string | null | undefined): string {
  const tile = clubMarkBackground(clubId);
  if (!logoUrl) return tile;
  return `url(${JSON.stringify(logoUrl)}) center / cover no-repeat, ${tile}`;
}

/**
 * The tile for a renderer that wants plain colours (next/og): the two
 * stops of `clubMarkBackground`, as rgba strings.
 */
export function clubMarkStops(clubId: string): { from: string; to: string } {
  const c = clubColor(clubId);
  return { from: hexToRgba(c, 0.95), to: hexToRgba(c, 0.6) };
}

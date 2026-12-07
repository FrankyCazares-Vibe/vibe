/**
 * The event face's date tile (round 5 boards, R5_1 to R5_5): 56 by 62,
 * radius 13, at the left of the face beside the title and the rows.
 *
 * - Set: the gold tile, the weekday small over the day number, and the month
 *   small under the number only when the caller passes one (it does when the
 *   day is two weeks or more away). The only gold on the face.
 * - Empty: a hairline box with a calendar glyph and "Day" in muted ink. Only
 *   the New event sheet draws it, always as a button.
 *
 * With `onPress` it is a button named for what's set and what a tap does
 * ("Thursday 14. Change the day and time"); without, a picture named by its
 * date, so the date is still said once to a screen reader.
 *
 * No hooks: the colours come in from the face (palette tokens), so it reads
 * right in Night and Light.
 */
import type { CSSProperties, ReactElement } from "react";

import { IconCalendar } from "@/components/campus/tonight/TonightBits";

import { FACE_COPY, TILE_GOLD, TILE_ON_GOLD, tileButtonLabel, tileSpoken, type FaceTile } from "./face-words";

export function DateTile({
  tile,
  onPress,
  expanded,
  controls,
  line,
  muted,
  rows = 3,
}: {
  tile: FaceTile | null;
  /** Opens the When picker (the sheet only). */
  onPress?: () => void;
  /** The picker is open (aria-expanded). */
  expanded?: boolean;
  /** The picker's id (aria-controls). */
  controls?: string;
  /** The empty tile's hairline. */
  line: string;
  /** The empty tile's words and glyph. */
  muted: string;
  /** How many grid rows it spans beside the title and rows. */
  rows?: number;
}): ReactElement {
  const box: CSSProperties = {
    gridRow: `1 / span ${Math.max(1, rows)}`,
    width: 56,
    height: 62,
    margin: "2px 0 0",
    padding: 0,
    boxSizing: "border-box",
    borderRadius: 13,
    fontFamily: "inherit",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    ...(tile
      ? { border: "none", background: TILE_GOLD, color: TILE_ON_GOLD }
      : { border: `1px solid ${line}`, background: "transparent", color: muted, gap: 3 }),
  };

  const inside = tile ? (
    <>
      <span aria-hidden="true" style={{ fontSize: 11.5, fontWeight: 700, lineHeight: "14px" }}>
        {tile.weekday}
      </span>
      <span aria-hidden="true" style={{ fontSize: 25, fontWeight: 800, lineHeight: "27px", letterSpacing: -0.5 }}>
        {tile.day}
      </span>
      {tile.month ? (
        <span aria-hidden="true" style={{ fontSize: 10.5, fontWeight: 700, lineHeight: "12px" }}>
          {tile.month}
        </span>
      ) : null}
    </>
  ) : (
    <>
      <IconCalendar size={18} />
      <span aria-hidden="true" style={{ fontSize: 12.5, fontWeight: 700 }}>
        {FACE_COPY.tileEmpty}
      </span>
    </>
  );

  if (onPress) {
    return (
      <button
        type="button"
        aria-label={tileButtonLabel(tile)}
        aria-expanded={expanded === undefined ? undefined : expanded}
        aria-controls={controls}
        onClick={onPress}
        data-face-tile={tile ? "set" : "empty"}
        style={{ ...box, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
      >
        {inside}
      </button>
    );
  }
  return (
    <span role="img" aria-label={tile ? tileSpoken(tile) : FACE_COPY.tileEmpty} data-face-tile={tile ? "set" : "empty"} style={box}>
      {inside}
    </span>
  );
}

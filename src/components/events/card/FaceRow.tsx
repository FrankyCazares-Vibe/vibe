/**
 * One line of the event face: the time, the place, or the details (round 5
 * boards). Four looks, picked by what the caller passes:
 *
 * - filled, read only: icon (secondary ink) and the words (ink, 15/600),
 *   30px tall. What members see.
 * - filled, with `onPress`: the same, as a button named "Place: The Lantern
 *   Bridge. Change it" (44px target, pulled in so it still sits 30px tall).
 * - empty, with `onPress`: a quiet row, icon and muted words ("Add a place")
 *   and a chevron at the right. Only the New event sheet draws these, so a
 *   member never sees "Add a place".
 * - `editor`: the icon and the caller's own field, typed on the card.
 *
 * Empty with no `onPress` draws nothing.
 */
import type { CSSProperties, ReactElement, ReactNode } from "react";

import { IconChevron, IconClock, IconPin } from "@/components/campus/tonight/TonightBits";

import { rowButtonLabel, type FaceRowKind } from "./face-words";

export type FaceRowData = {
  /** The row's words, or null while it's empty. */
  text: string | null;
  /** The empty row's words: "Add a time", "Add a place", "Add details". */
  placeholder?: string;
  /** Makes the row a button (the sheet: open the picker, edit the place). */
  onPress?: () => void;
  /** The caller's own field in place of the words (the place typed on the card). */
  editor?: ReactNode;
  /** The picker this row opens is open (aria-expanded). */
  expanded?: boolean;
  /** The picker's id (aria-controls). */
  controls?: string;
};

/** The details glyph: three lines, the last one short (the boards' "Add details"). */
export function IconLines({ size = 16 }: { size?: number }): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      aria-hidden="true"
      focusable="false"
      style={{ display: "block", flexShrink: 0 }}
    >
      <path d="M3.3 4.7h9.4M3.3 8h9.4M3.3 11.3h6" />
    </svg>
  );
}

export function FaceRowIcon({ kind }: { kind: FaceRowKind }): ReactElement {
  if (kind === "time") return <IconClock size={16} />;
  if (kind === "place") return <IconPin size={16} />;
  return <IconLines size={16} />;
}

/** Ink colours the row needs from the face's palette. */
export type FaceRowInks = { ink: string; secondary: string; muted: string };

const ROW_TEXT: CSSProperties = {
  fontFamily: "inherit",
  fontSize: 15,
  fontWeight: 600,
  lineHeight: "20px",
  textAlign: "left",
  display: "flex",
  alignItems: "center",
  gap: 8,
  minWidth: 0,
};

const BUTTON_RESET: CSSProperties = {
  minHeight: 44,
  margin: "-7px 0",
  padding: 0,
  border: "none",
  background: "transparent",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

/** Each editor's first line, so its icon sits beside that line (see FaceRow). */
const EDITOR_FIRST_LINE: Record<FaceRowKind, number> = { time: 30, place: 30, details: 21 };

const WORDS: CSSProperties ={ flexGrow: 1, minWidth: 0, overflowWrap: "anywhere" };

export function FaceRow({
  kind,
  row,
  inks,
  style,
}: {
  kind: FaceRowKind;
  row: FaceRowData | undefined;
  inks: FaceRowInks;
  /** Placement only (the grid column). */
  style?: CSSProperties;
}): ReactElement | null {
  if (!row) return null;
  const text = row.text && row.text.trim() ? row.text : null;
  const aria = {
    "aria-expanded": row.expanded === undefined ? undefined : row.expanded,
    "aria-controls": row.controls,
  };

  if (row.editor) {
    return (
      // Top-aligned, the icon centred on the editor's FIRST line: centring it
      // on the whole block dropped it below "show up" once the details box
      // grew (Franky, Dec 7, 2026). The heights are the editors' first lines:
      // the place input is 30px tall, a details line is 21px.
      <div data-face-row={kind} style={{ ...ROW_TEXT, alignItems: "flex-start", minHeight: 30, color: inks.ink, ...style }}>
        <span style={{ display: "flex", alignItems: "center", height: EDITOR_FIRST_LINE[kind], color: inks.secondary }}>
          <FaceRowIcon kind={kind} />
        </span>
        <div style={WORDS}>{row.editor}</div>
      </div>
    );
  }

  if (text) {
    const inside = (
      <>
        <span style={{ display: "flex", color: inks.secondary }}>
          <FaceRowIcon kind={kind} />
        </span>
        <span style={WORDS}>{text}</span>
      </>
    );
    if (row.onPress) {
      return (
        <button
          type="button"
          data-face-row={kind}
          aria-label={rowButtonLabel(kind, text)}
          {...aria}
          onClick={row.onPress}
          style={{ ...ROW_TEXT, ...BUTTON_RESET, color: inks.ink, ...style }}
        >
          {inside}
        </button>
      );
    }
    return (
      <span data-face-row={kind} style={{ ...ROW_TEXT, minHeight: 30, color: inks.ink, ...style }}>
        {inside}
      </span>
    );
  }

  if (!row.onPress || !row.placeholder) return null;
  return (
    <button
      type="button"
      data-face-row={kind}
      data-empty=""
      {...aria}
      onClick={row.onPress}
      style={{ ...ROW_TEXT, ...BUTTON_RESET, color: inks.muted, ...style }}
    >
      <span style={{ display: "flex" }}>
        <FaceRowIcon kind={kind} />
      </span>
      <span style={WORDS}>{row.placeholder}</span>
      <span style={{ display: "flex" }}>
        <IconChevron size={14} />
      </span>
    </button>
  );
}

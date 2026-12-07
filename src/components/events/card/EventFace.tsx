/**
 * The event face (round 5, "New event, one card", Dec 7, 2026; the R5 boards
 * in vibe-marketing/design-boards/2026-12-06-posting). One face for three
 * places, so what an officer types is what members see:
 *
 * - the New event sheet, where the face IS the form (the title slot holds the
 *   sheet's textarea, the tile and the empty rows are buttons);
 * - the Events card (a "14 going" + Going footer, "In 3 days" at the right);
 * - the opened event (`bare`: no card around it, the sheet is the card).
 *
 * Top to bottom: an optional cover (16:9), the seal row (club mark, name,
 * Verified by Vibe, optional right-hand words), then a grid with the date
 * tile at the left of the title, the time row and the place row, then the
 * details, an optional Members only chip and an optional footer.
 *
 * PRESENTATIONAL: no fetch, no state, no hooks. Night and Light come from the
 * caller's `night` through the messages palette, which is theme tokens; with
 * `night` on, the face also carries `vibe-night-island` so those tokens read
 * as Night even in a Light page (the club page, dark in both looks).
 */
import type { CSSProperties, ReactElement, ReactNode } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { FONT, SERIF, palette } from "@/components/mobile/messages/v2-tokens";

import { MembersOnlyChip } from "../MembersOnlyChip";
import { DateTile } from "./DateTile";
import { FaceRow, type FaceRowData } from "./FaceRow";
import { rowButtonLabel, type FaceTile } from "./face-words";

export type { FaceRowData } from "./FaceRow";
export type { FaceTile } from "./face-words";

/** The club the event is from. `verified` is the club's own column, fed straight to the seal. */
export type FaceClub = { id: string; name: string; logo_url?: string | null; verified?: unknown };

export type EventFaceProps = {
  night: boolean;
  club: FaceClub | null;
  /** Replaces the mark, name and seal (the sheet's club picker on the computer's Events door). */
  clubSlot?: ReactNode;
  /** The seal row's right-hand words: "In 3 days", "Today", "Tonight". */
  rightLabel?: string | null;
  tile: FaceTile | null;
  /** Makes the tile a button (the sheet opens the When picker). */
  onTile?: () => void;
  tileExpanded?: boolean;
  tileControls?: string;
  /** A string draws the heading; anything else (the sheet's textarea) sits in its place. */
  title: ReactNode;
  /** With a string title: the title becomes a button (the Events card opens the event). */
  onTitlePress?: () => void;
  rows: { time?: FaceRowData; place?: FaceRowData; details?: FaceRowData };
  /** Clamp the details to this many lines (3 on the Events list); all of them when absent. */
  detailsLines?: number;
  cover?: { src: string; onError?: () => void } | null;
  membersOnly?: boolean;
  footer?: ReactNode;
  /** No card around the face: the opened event, where the sheet is the card. */
  bare?: boolean;
  ariaLabel?: string;
  /** A tap anywhere on the face that isn't one of its buttons (the caller stops its own buttons' clicks). */
  onClick?: () => void;
  /** Placement only (a margin); the look is the face's. */
  style?: CSSProperties;
};

/** The title's type, for the sheet's textarea to match the heading exactly. */
export const FACE_TITLE_STYLE: CSSProperties = {
  fontFamily: SERIF,
  fontWeight: 800,
  fontSize: 22,
  fontVariationSettings: "'SOFT' 100",
  lineHeight: "28px",
  letterSpacing: -0.4,
};

/** Whether a row draws anything (FaceRow's own rule, for the tile's span). */
function rowShows(row: FaceRowData | undefined): boolean {
  if (!row) return false;
  if (row.editor) return true;
  if (row.text && row.text.trim()) return true;
  return Boolean(row.onPress && row.placeholder);
}

const RESET_BUTTON: CSSProperties = {
  margin: 0,
  padding: 0,
  border: "none",
  background: "transparent",
  color: "inherit",
  font: "inherit",
  letterSpacing: "inherit",
  textAlign: "left",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

export function EventFace(props: EventFaceProps): ReactElement {
  const { night, club, clubSlot, rightLabel, tile, title, onTitlePress, rows, detailsLines, cover, membersOnly, footer, bare } = props;
  const t = palette(night);
  const inks = { ink: t.ink, secondary: t.secondary, muted: t.muted };
  const pad = bare ? 0 : 14;

  const details = rows.details;
  const detailsText = details && !details.editor && details.text && details.text.trim() ? details.text : null;
  // The empty "Add details" row and the details editor sit in the grid under
  // the place; written details read as a paragraph across the face.
  const detailsInGrid = !detailsText && rowShows(details);
  const showTime = rowShows(rows.time);
  const showPlace = rowShows(rows.place);
  const tileRows = 1 + (showTime ? 1 : 0) + (showPlace ? 1 : 0);

  const showSealRow = Boolean(clubSlot || club || rightLabel);
  const titleIsText = typeof title === "string";

  const root: CSSProperties = bare
    ? { position: "relative", color: t.ink, fontFamily: FONT }
    : {
        position: "relative",
        isolation: "isolate",
        overflow: "hidden",
        borderRadius: 16,
        border: `1px solid ${t.quietCard.border}`,
        background: t.quietCard.bg,
        boxShadow: t.quietCard.shadow,
        color: t.ink,
        fontFamily: FONT,
      };

  const titleNode = titleIsText ? (
    <h3 data-face-title="" style={{ ...FACE_TITLE_STYLE, margin: "0 0 2px", minWidth: 0, overflowWrap: "anywhere", alignSelf: "start" }}>
      {onTitlePress ? (
        <button type="button" onClick={onTitlePress} style={RESET_BUTTON}>
          {title}
        </button>
      ) : (
        title
      )}
    </h3>
  ) : (
    <div data-face-title="" style={{ ...FACE_TITLE_STYLE, margin: "0 0 2px", minWidth: 0, alignSelf: "start" }}>
      {title}
    </div>
  );

  const detailsStyle: CSSProperties = {
    margin: 0,
    padding: bare ? 0 : "0 14px 14px",
    fontSize: bare ? 14.5 : 14,
    lineHeight: bare ? "21px" : "20px",
    color: t.secondary,
    whiteSpace: "pre-line",
    overflowWrap: "anywhere",
    ...(detailsLines
      ? { display: "-webkit-box", WebkitLineClamp: detailsLines, WebkitBoxOrient: "vertical", overflow: "hidden" }
      : null),
  };

  return (
    <article
      className={night ? "vibe-night-island" : undefined}
      aria-label={props.ariaLabel}
      data-event-face={bare ? "bare" : "card"}
      onClick={props.onClick}
      style={{ ...root, ...(props.onClick ? { cursor: "pointer" } : null), ...props.style }}
    >
      {cover?.src ? (
        // eslint-disable-next-line @next/next/no-img-element -- the event's own picture route answers with a redirect, or a blob: preview
        <img
          src={cover.src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={cover.onError}
          style={{
            display: "block",
            width: "100%",
            aspectRatio: "16 / 9",
            objectFit: "cover",
            background: t.hairline,
            ...(bare ? { borderRadius: 14, marginBottom: 14 } : { borderTopLeftRadius: 15, borderTopRightRadius: 15 }),
          }}
        />
      ) : null}
      {showSealRow ? (
        <div data-face-seal-row="" style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 26, padding: `${pad}px ${pad}px 0` }}>
          {clubSlot ? (
            <div style={{ minWidth: 0, display: "flex", alignItems: "center" }}>{clubSlot}</div>
          ) : club ? (
            <>
              <ClubMark org={{ id: club.id, name: club.name, logo_url: club.logo_url ?? null }} size={26} radius={8} />
              <span style={{ minWidth: 0, fontSize: 14.5, fontWeight: 700, letterSpacing: -0.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {club.name}
              </span>
              <ClubSeal verified={club.verified} size={12} />
            </>
          ) : null}
          {rightLabel ? (
            <>
              <span style={{ flexGrow: 1 }} />
              <span style={{ flexShrink: 0, fontSize: 12.5, fontWeight: 600, color: t.muted, whiteSpace: "nowrap" }}>{rightLabel}</span>
            </>
          ) : null}
        </div>
      ) : null}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "56px minmax(0, 1fr)",
          columnGap: 14,
          rowGap: 2,
          padding: `${showSealRow ? (bare ? 14 : 12) : pad}px ${pad}px ${detailsText ? 10 : 14}px`,
        }}
      >
        <DateTile
          tile={tile}
          onPress={props.onTile}
          expanded={props.tileExpanded}
          controls={props.tileControls}
          line={t.dashedBorder}
          muted={t.muted}
          rows={tileRows}
        />
        {titleNode}
        <FaceRow kind="time" row={rows.time} inks={inks} style={{ gridColumn: 2 }} />
        <FaceRow kind="place" row={rows.place} inks={inks} style={{ gridColumn: 2 }} />
        {detailsInGrid ? <FaceRow kind="details" row={details} inks={inks} style={{ gridColumn: 2 }} /> : null}
      </div>
      {detailsText ? (
        details?.onPress ? (
          <button
            type="button"
            data-face-row="details"
            aria-label={rowButtonLabel("details", detailsText)}
            aria-expanded={details.expanded}
            aria-controls={details.controls}
            onClick={details.onPress}
            style={{ ...RESET_BUTTON, display: "block", width: "100%", boxSizing: "border-box" }}
          >
            <span style={{ ...detailsStyle, display: detailsLines ? "-webkit-box" : "block" }}>{detailsText}</span>
          </button>
        ) : (
          <p data-face-row="details" style={detailsStyle}>
            {detailsText}
          </p>
        )
      ) : null}
      {membersOnly ? (
        <div style={{ display: "flex", padding: `0 ${pad}px 12px` }}>
          <MembersOnlyChip style={{ marginTop: 4 }} />
        </div>
      ) : null}
      {footer ? (
        <div
          data-face-footer=""
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            minHeight: 56,
            boxSizing: "border-box",
            padding: bare ? 0 : "0 12px 0 14px",
            borderTop: `1px solid ${t.hairline}`,
          }}
        >
          {footer}
        </div>
      ) : null}
    </article>
  );
}

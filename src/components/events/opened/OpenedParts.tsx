"use client";

/**
 * The opened event's pieces under the face (round 5, board R5_4): Going and
 * Interested, the counts and the chat line, the quiet buttons (Add to
 * calendar · Share · The club) and the "···" list. Presentational: the
 * Events card (campus-home's EventCard) holds the RSVP and every action.
 */
import Link from "next/link";
import { useEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from "react";

import { FONT, palette, SERIF } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";

import { REQUEST_COPY } from "@/lib/events/request-copy";

import { OPENED_COPY, type OpenedMenuKind } from "./opened-words";
import { RsvpPill } from "./RsvpPill";

export type OpenedMenuItem = { kind: OpenedMenuKind; label: string; danger: boolean; onPress: () => void };

export type OpenedRsvp = {
  status: "going" | "maybe" | null;
  busy: boolean;
  /** Per answer: set while a new answer can't happen here (visiting). */
  blocked: { going?: string; maybe?: string };
  /** Per answer: the student's own answer away from home (a tap takes it off). */
  removeHint: { going?: string; maybe?: string };
  /** "RSVP works at home", or null at home. */
  awayNote: string | null;
  onRsvp: (next: "going" | "maybe" | null) => void;
  /**
   * By request (Dec 11, 2026, design 2.2): the asker's one key in place of
   * the pair ("Ask to go", "Requested", "Not this time"), or null/absent for
   * the usual Going and Interested (members, approved askers, open events).
   */
  ask?: { state: "ask" | "requested" | "declined"; onAsk: () => void; onWithdraw: () => void } | null;
  /** The line under the keys (opened-words `askNote`), or null. */
  note?: string | null;
};

/** The quiet buttons' type (the Dec 2 set: soft Fraunces words alone). */
export const QUIET_BUTTON: CSSProperties = {
  minHeight: 44,
  padding: "0 4px",
  border: "none",
  background: "transparent",
  color: "inherit",
  fontFamily: SERIF,
  fontWeight: 800,
  fontSize: 16,
  fontVariationSettings: "'SOFT' 100",
  letterSpacing: "-0.01em",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  whiteSpace: "nowrap",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

/** The 44px circle the header's "···" and X share (CardSheet's numbers). */
export const CIRCLE_BUTTON: CSSProperties = {
  width: 44,
  height: 44,
  flexShrink: 0,
  boxSizing: "border-box",
  borderRadius: 999,
  border: "1px solid rgba(var(--scrim-rgb),0.10)",
  background: "rgba(var(--scrim-rgb),0.04)",
  color: "var(--ink-2)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

export function DotsGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </svg>
  );
}

export function RsvpKeys({ night, rsvp }: { night: boolean; rsvp: OpenedRsvp }) {
  const { status, busy, blocked, removeHint, onRsvp, ask } = rsvp;
  const muted = palette(night).muted;
  const lines = (
    <>
      {rsvp.awayNote ? <p style={{ margin: "8px 0 0", fontFamily: SERIF, fontStyle: "italic", fontSize: 13.5, color: muted }}>{rsvp.awayNote}</p> : null}
      {rsvp.note ? <p style={{ margin: "8px 0 0", fontFamily: SERIF, fontStyle: "italic", fontSize: 13.5, color: muted }}>{rsvp.note}</p> : null}
    </>
  );
  if (ask) {
    // One full-width key, no Interested beside it: an asker can't be Interested until let in.
    const key =
      ask.state === "ask" ? (
        <RsvpPill
          kind="going"
          on={false}
          night={night}
          size="sheet"
          busy={busy}
          words={busy ? REQUEST_COPY.asking : REQUEST_COPY.ask}
          blockedTitle={blocked.going}
          onPress={ask.onAsk}
          style={{ flex: "1 1 0" }}
        />
      ) : (
        // The status look: where things stand, at full strength. "Requested" still asks before taking it back.
        <button
          type="button"
          onClick={ask.state === "requested" ? ask.onWithdraw : undefined}
          aria-disabled={ask.state === "declined" || busy || undefined}
          aria-busy={busy || undefined}
          aria-haspopup={ask.state === "requested" ? "dialog" : undefined}
          className={vbButton({ variant: "secondary", size: "lg", block: true, status: true })}
        >
          {ask.state === "requested" ? REQUEST_COPY.requested : REQUEST_COPY.declined}
        </button>
      );
    return (
      <>
        <div style={{ flexShrink: 0, marginTop: 20, display: "flex" }}>{key}</div>
        {lines}
      </>
    );
  }
  return (
    <>
      <div style={{ flexShrink: 0, marginTop: 20, display: "flex", gap: 10 }}>
        <RsvpPill
          kind="going"
          on={status === "going"}
          night={night}
          size="sheet"
          busy={busy}
          blockedTitle={blocked.going}
          removeHint={removeHint.going}
          onPress={() => onRsvp(status === "going" ? null : "going")}
          style={{ flex: "1.35 1 0" }}
        />
        <RsvpPill
          kind="maybe"
          on={status === "maybe"}
          night={night}
          size="sheet"
          busy={busy}
          blockedTitle={blocked.maybe}
          removeHint={removeHint.maybe}
          onPress={() => onRsvp(status === "maybe" ? null : "maybe")}
          style={{ flex: "1 1 0" }}
        />
      </div>
      {lines}
    </>
  );
}

/**
 * The officers' "3 asking to go" on a By request event (design 4.2): a
 * tappable line under the counts that opens the Requests sheet, with the
 * coral dot while anyone waits (none at 0).
 */
export function AskingLine({ night, words, pending, onOpen }: { night: boolean; words: string; pending: number; onOpen: () => void }) {
  const t = palette(night);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      style={{ flexShrink: 0, alignSelf: "flex-start", marginTop: 6, minHeight: 44, padding: "0 2px", border: "none", background: "transparent", color: t.ink, fontFamily: FONT, fontSize: 14, fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
    >
      {pending > 0 ? <span aria-hidden style={{ width: 8, height: 8, borderRadius: 999, background: "var(--coral)", flexShrink: 0 }} /> : null}
      <span style={{ textDecoration: "underline", textUnderlineOffset: 3, textDecorationColor: t.hairline }}>{words}</span>
    </button>
  );
}

/**
 * "14 going · 6 interested." over the chat line; nothing when neither has
 * words. `friendsGoing` (Dec 16, 2026, SPEC section 2): an optional slot
 * right under it, for <FriendsGoing variant="line" />, which draws nothing
 * when no friend shows.
 */
export function FactsLine({
  night,
  counts,
  chatLine,
  friendsGoing,
}: {
  night: boolean;
  counts: string | null;
  chatLine: boolean;
  friendsGoing?: ReactNode;
}) {
  const facts =
    counts || chatLine ? (
      <p style={{ flexShrink: 0, margin: "10px 0 0", fontFamily: FONT, fontSize: 14, lineHeight: "20px", color: palette(night).secondary }}>
        {counts}
        {counts && chatLine ? <br /> : null}
        {chatLine ? OPENED_COPY.chatLine : null}
      </p>
    ) : null;
  if (!friendsGoing) return facts;
  return (
    <>
      {facts}
      <div style={{ flexShrink: 0 }}>{friendsGoing}</div>
    </>
  );
}

/**
 * The quiet row's columns (Franky, Dec 7: "center the add to calendar,
 * share, and the club stuff, it looks off"). One column per word, as wide as
 * the word, with equal space before, between and after them
 * (justify-content: space-evenly), so the row sits centred whichever words
 * are there (no Share, no club). Not equal-width columns: at 375px each
 * would be ~114px and "Add to calendar" is ~126px, so it would spill past
 * the hairline and leave a gap twice as wide on one side of Share as the
 * other. The computer's "···" gets a 44px slot at the end and an empty
 * 44px slot mirrors it at the start, so the words stay centred under the
 * dialog rather than shifting left to make room for it.
 *
 * minmax(0, max-content), not auto: with the phone's text made larger
 * (130% and up) the three words no longer fit on one line, and an auto
 * column can't go below its word, so the row would run past the sheet's
 * edge. These columns can, and the longest word wraps onto two centred
 * lines instead. At normal sizes they lay out exactly as auto would.
 */
export function quietColumns(words: number, more: boolean): string {
  const each = Array.from({ length: Math.max(1, words) }, () => "minmax(0, max-content)").join(" ");
  return more ? `44px ${each} 44px` : each;
}

/**
 * The words' size: 16px from a 372px-wide phone up, a touch smaller below so
 * the row keeps room around "Add to calendar" on the narrowest phones.
 */
const QUIET_WORD_SIZE = "min(16px, 4.3vw)";

export function QuietRow({
  night,
  calendarHref,
  onShare,
  clubHref,
  more,
}: {
  night: boolean;
  /** Null: no Add to calendar (a past event). */
  calendarHref: string | null;
  onShare: (() => void) | null;
  clubHref: string | null;
  /** The computer's "···", at the end of the row (its dialog header has no room). */
  more?: ReactNode;
}) {
  const t = palette(night);
  // The app's quiet button (underline on hover and press, the ink focus
  // ring), with this row's tighter sides and smaller size on narrow phones.
  // `wrap`: a word may take two lines when the text is enlarged (see quietColumns).
  const quiet = vbButton({ variant: "quiet", wrap: true });
  const word: CSSProperties = { fontSize: QUIET_WORD_SIZE, paddingLeft: 4, paddingRight: 4 };
  const words = (calendarHref ? 1 : 0) + (onShare ? 1 : 0) + (clubHref ? 1 : 0);
  if (!words && !more) return null;
  return (
    <div
      style={{
        flexShrink: 0,
        marginTop: 10,
        paddingTop: 2,
        borderTop: `1px solid ${t.hairline}`,
        display: "grid",
        gridTemplateColumns: quietColumns(words, Boolean(more)),
        justifyContent: "space-evenly",
        alignItems: "stretch",
        color: t.ink,
      }}
    >
      {more ? <span aria-hidden="true" /> : null}
      {calendarHref ? (
        <a href={calendarHref} download className={quiet} style={word}>
          {OPENED_COPY.calendar}
        </a>
      ) : null}
      {onShare ? (
        <button type="button" onClick={onShare} className={quiet} style={word}>
          {OPENED_COPY.share}
        </button>
      ) : null}
      {clubHref ? (
        <Link href={clubHref} className={quiet} style={word}>
          {OPENED_COPY.club}
        </Link>
      ) : null}
      {more}
    </div>
  );
}

/**
 * The "···" list, drawn in the sheet (not a popover: anything portalled over
 * a vaul sheet sits under its modal layer). A pick closes the sheet first;
 * the card then opens the dialog it names.
 */
export function MenuList({ id, night, items, focusFirst }: { id: string; night: boolean; items: OpenedMenuItem[]; focusFirst: boolean }) {
  const t = palette(night);
  const firstRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (focusFirst) firstRef.current?.focus({ preventScroll: true });
  }, [focusFirst]);
  return (
    <div id={id} role="group" aria-label={OPENED_COPY.more} style={{ flexShrink: 0, marginTop: 10, borderRadius: 14, border: `1px solid ${t.fieldBorder}`, overflow: "hidden" }}>
      {items.map((item, i) => (
        <button
          key={item.kind}
          ref={i === 0 ? (firstRef as RefObject<HTMLButtonElement>) : undefined}
          type="button"
          onClick={item.onPress}
          aria-haspopup="dialog"
          style={{
            display: "block",
            width: "100%",
            minHeight: 48,
            padding: "0 14px",
            boxSizing: "border-box",
            border: "none",
            borderTop: i === 0 ? "none" : `1px solid ${t.hairline}`,
            background: "transparent",
            color: item.danger ? t.coralText : t.ink,
            fontFamily: FONT,
            fontSize: 15.5,
            fontWeight: 600,
            textAlign: "left",
            cursor: "pointer",
            WebkitTapHighlightColor: "transparent",
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

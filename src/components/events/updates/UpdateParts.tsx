"use client";

/**
 * The composer's pieces (EventUpdateSheet, Dec 14, 2026): the club's card
 * with the field on it, an ask drawn inside the sheet, and the updates
 * already sent. The card is the New post sheet's (ClubPostCard), without the
 * photo row and with a counter.
 */
import { useEffect, useId, useLayoutEffect, useRef, type Ref } from "react";

import { ClubMark } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { Counter } from "@/components/mobile/messages/compose/CardSheet";
import { FONT, palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";
import { EVENT_UPDATE_MAX, eventUpdateLength, type EventUpdate } from "@/lib/events/event-updates";

import { sentLine, UPDATE_COPY } from "./update-copy";

export type UpdateClub = { id: string; name: string; logo_url?: string | null; verified: boolean };

/** The club's mark, name and seal over the field and its counter. */
export function UpdateCard({
  night,
  phone,
  club,
  text,
  onText,
  fieldRef,
  disabled,
  describedBy,
}: {
  night: boolean;
  phone: boolean;
  club: UpdateClub;
  text: string;
  onText: (v: string) => void;
  fieldRef: Ref<HTMLTextAreaElement>;
  /** The question is up, or it is going out. */
  disabled: boolean;
  /** The failure's line under the card. */
  describedBy?: string;
}) {
  const t = palette(night);
  const growRef = useRef<HTMLDivElement | null>(null);
  // Grows with the words (`field-sizing: content` isn't in every iOS Safari).
  useLayoutEffect(() => {
    const el = growRef.current?.querySelector("textarea");
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);
  return (
    <div
      ref={growRef}
      style={{
        flexShrink: 0,
        marginTop: 14,
        borderRadius: 16,
        border: `1px solid ${t.quietCard.border}`,
        background: t.quietCard.bg,
        boxShadow: t.quietCard.shadow,
        color: t.ink,
        fontFamily: FONT,
        // The sheet is var(--paper): in Night the card is lifted a step, as New post's is.
        ...(night ? { background: "rgba(var(--scrim-rgb),0.04)", border: `1px solid ${t.fieldBorder}` } : null),
      }}
    >
      <style>{`.vb-upd-field::placeholder{color:${t.muted};opacity:1}`}</style>
      <div style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 26, padding: "14px 14px 0" }}>
        <ClubMark org={{ id: club.id, name: club.name, logo_url: club.logo_url ?? null }} size={26} radius={8} />
        <span style={{ minWidth: 0, fontSize: 14.5, fontWeight: 700, letterSpacing: -0.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {club.name}
        </span>
        <ClubSeal verified={club.verified} size={12} />
      </div>
      <div style={{ padding: "12px 14px 0" }}>
        <textarea
          ref={fieldRef}
          rows={3}
          className="vb-upd-field"
          value={text}
          placeholder={UPDATE_COPY.placeholder}
          aria-label={UPDATE_COPY.label}
          aria-describedby={describedBy}
          // A computer has room for the keyboard; a phone keeps the sheet in view first.
          autoFocus={!phone}
          // readOnly, not disabled: the words stay at full strength while the question is up.
          readOnly={disabled}
          onChange={(e) => onText(e.target.value)}
          // 16px keeps iOS from zooming in. No maxLength: a long paste is kept and the counter says so.
          style={{ display: "block", width: "100%", boxSizing: "border-box", margin: 0, padding: 0, border: "none", outline: "none", background: "transparent", color: "inherit", fontFamily: "inherit", resize: "none", fontSize: 16, lineHeight: "22px", minHeight: 66, overflow: "hidden" }}
        />
      </div>
      <div style={{ display: "flex", padding: "6px 14px 12px" }}>
        <Counter n={eventUpdateLength(text)} max={EVENT_UPDATE_MAX} night={night} />
      </div>
    </div>
  );
}

/**
 * A question in the sheet itself (a dialog over a vaul sheet can't be
 * pressed): the line, a second line, then the two buttons. The safe one is
 * first and takes the focus. `doVariant` "primary" for sending, "danger" for
 * removing and throwing away.
 */
export function InSheetAsk({
  night,
  phone,
  title,
  body,
  keepLabel,
  doLabel,
  busyLabel,
  busy = false,
  doVariant,
  onKeep,
  onDo,
}: {
  night: boolean;
  phone: boolean;
  title: string;
  body?: string;
  keepLabel: string;
  doLabel: string;
  busyLabel?: string;
  busy?: boolean;
  doVariant: "primary" | "danger";
  onKeep: () => void;
  onDo: () => void;
}) {
  const t = palette(night);
  const titleId = useId();
  const bodyId = useId();
  return (
    <div role="alertdialog" aria-labelledby={titleId} aria-describedby={body ? bodyId : undefined} style={{ width: "100%", fontFamily: FONT }}>
      <p id={titleId} style={{ margin: body ? 0 : "0 0 14px", fontSize: 16, fontWeight: 700, lineHeight: "22px", color: t.ink }}>
        {title}
      </p>
      {body ? (
        <p id={bodyId} style={{ margin: "4px 0 14px", fontSize: 14, lineHeight: "20px", color: t.secondary }}>
          {body}
        </p>
      ) : null}
      <div style={phone ? { display: "flex", flexDirection: "column", gap: 10 } : { display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          autoFocus
          onClick={onKeep}
          // aria-disabled, not disabled: a disabled button drops the focus it holds.
          aria-disabled={busy || undefined}
          className={vbButton({ variant: doVariant === "danger" && phone ? "primary" : "secondary", block: phone })}
        >
          {keepLabel}
        </button>
        <button
          type="button"
          onClick={onDo}
          aria-disabled={busy || undefined}
          aria-busy={busy || undefined}
          className={vbButton({ variant: doVariant, block: phone })}
        >
          {busy ? (busyLabel ?? doLabel) : doLabel}
        </button>
      </div>
    </div>
  );
}

/** The updates already sent, each with its words, when and to how many, and a quiet Remove that asks first. */
export function SentUpdates({
  night,
  phone,
  updates,
  nowMs,
  asking,
  removing,
  locked,
  onAsk,
  onKeep,
  onRemove,
}: {
  night: boolean;
  phone: boolean;
  updates: readonly EventUpdate[];
  nowMs: number;
  /** The update whose Remove was pressed. */
  asking: string | null;
  removing: boolean;
  /** Another question is up, or something is on its way: no Remove to press. */
  locked: boolean;
  onAsk: (id: string) => void;
  onKeep: () => void;
  onRemove: (id: string) => void;
}) {
  const t = palette(night);
  // The question closed and its update is still here ("Keep it", or a
  // refusal): focus goes back to the Remove that asked.
  const listRef = useRef<HTMLUListElement | null>(null);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const was = asked.current;
    asked.current = asking;
    if (was && !asking) listRef.current?.querySelector<HTMLButtonElement>(`[data-update="${was}"] button`)?.focus({ preventScroll: true });
  }, [asking]);
  if (!updates.length) return null;
  return (
    <ul ref={listRef} style={{ flexShrink: 0, listStyle: "none", margin: "18px 0 0", padding: 0, borderTop: `1px solid ${t.hairline}`, fontFamily: FONT, color: t.ink }}>
      {updates.map((u, i) => (
        <li key={u.id} data-update={u.id} style={{ padding: "14px 0", borderTop: i === 0 ? undefined : `1px solid ${t.hairline}` }}>
          <p style={{ margin: 0, fontSize: 15, lineHeight: "21px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{u.body}</p>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 4, minHeight: 36 }}>
            <span style={{ minWidth: 0, fontSize: 12.5, lineHeight: "17px", color: t.muted }}>{sentLine(u.created_at, u.reached, nowMs)}</span>
            {asking === u.id ? null : (
              <button
                type="button"
                // The visible word first, then which one.
                aria-label={`${UPDATE_COPY.remove}: ${u.body}`}
                aria-disabled={locked || undefined}
                onClick={() => {
                  if (!locked) onAsk(u.id);
                }}
                className={vbButton({ variant: "quiet", size: "sm" })}
                style={{ flexShrink: 0, marginRight: -8 }}
              >
                {UPDATE_COPY.remove}
              </button>
            )}
          </div>
          {asking === u.id ? (
            <div style={{ marginTop: 10 }}>
              <InSheetAsk
                night={night}
                phone={phone}
                title={UPDATE_COPY.removeTitle}
                body={UPDATE_COPY.removeBody}
                keepLabel={UPDATE_COPY.keepIt}
                doLabel={UPDATE_COPY.remove}
                busyLabel={UPDATE_COPY.removing}
                busy={removing}
                doVariant="danger"
                onKeep={onKeep}
                onDo={() => onRemove(u.id)}
              />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

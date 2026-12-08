"use client";

/**
 * The card on the New post sheet: the post as it will look on the club's
 * page. The New event card's look (EventFace: radius 16, the quiet card, the
 * Night lift the sheet gives it) and its seal row (the club's mark, name and
 * seal), then the words typed on the card, then the photo once one is
 * picked, or a quiet "Add a photo" row like the event card's empty rows.
 */
import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";

import { ClubMark, IconChevron } from "@/components/campus/tonight/TonightBits";
import { ClubSeal } from "@/components/marks/ClubSeal";
import { FONT, palette } from "@/components/mobile/messages/v2-tokens";
import { vbButton } from "@/components/ui/vibe-button";

import { CLUB_POST_PHOTO_TYPES, clampPostText } from "./new-club-post";

export type PostClub = { id: string; name: string; handle: string; logo_url?: string | null; verified: boolean };

/** A field typed on the card: no box, the card's own ink. 16px keeps iOS from zooming in. */
const BARE: CSSProperties = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  margin: 0,
  padding: 0,
  border: "none",
  outline: "none",
  background: "transparent",
  color: "inherit",
  fontFamily: "inherit",
  resize: "none",
};

/** The event card's empty row (FaceRow): muted words, a 44px target pulled in to sit 30px tall. */
const QUIET_ROW: CSSProperties = {
  minHeight: 44,
  margin: "-7px 0",
  padding: 0,
  border: "none",
  background: "transparent",
  fontFamily: "inherit",
  fontSize: 15,
  fontWeight: 600,
  lineHeight: "20px",
  textAlign: "left",
  display: "flex",
  alignItems: "center",
  gap: 8,
  width: "100%",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

function PhotoGlyph() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ display: "block", flexShrink: 0 }}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="M20.5 16l-4.8-4.8L7 19.5" />
    </svg>
  );
}

export function ClubPostCard({
  night,
  phone,
  club,
  text,
  onText,
  photoUrl,
  onPickPhoto,
  onRemovePhoto,
  busy,
  describedBy,
}: {
  night: boolean;
  phone: boolean;
  club: PostClub;
  text: string;
  onText: (v: string) => void;
  /** The picked photo's blob: URL, or null. */
  photoUrl: string | null;
  onPickPhoto: (file: File) => void;
  onRemovePhoto: () => void;
  busy: boolean;
  /** A failure's line under the card, for the field's description. */
  describedBy?: string;
}) {
  const t = palette(night);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const removeRef = useRef<HTMLButtonElement | null>(null);

  // A photo coming or going swaps the button that had focus (Add a photo,
  // the cropper's opener; Remove photo) out of the page, and the cropper
  // hands nothing back. So focus lands on the button that takes its place.
  // Only these two taps change the photo while the card is up.
  const lastPhotoRef = useRef(photoUrl);
  useEffect(() => {
    const was = lastPhotoRef.current;
    lastPhotoRef.current = photoUrl;
    if (was === photoUrl) return;
    if (photoUrl) removeRef.current?.focus();
    else if (was) addRef.current?.focus();
  }, [photoUrl]);

  // Grows with the words (`field-sizing: content` isn't in every iOS Safari).
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  return (
    <article
      className={night ? "vibe-night-island" : undefined}
      aria-label="The post, as it will look on the club's page"
      style={{
        position: "relative",
        isolation: "isolate",
        overflow: "hidden",
        flexShrink: 0,
        marginTop: 14,
        borderRadius: 16,
        border: `1px solid ${t.quietCard.border}`,
        background: t.quietCard.bg,
        boxShadow: t.quietCard.shadow,
        color: t.ink,
        fontFamily: FONT,
        // The sheet is var(--paper): in Night the card is lifted a step, as New event's is.
        ...(night ? { background: "rgba(var(--scrim-rgb),0.04)", border: `1px solid ${t.fieldBorder}` } : null),
      }}
    >
      <style>{`.vb-ncp-field::placeholder{color:${t.muted};opacity:1}`}</style>
      <div style={{ display: "flex", alignItems: "center", gap: 9, minHeight: 26, padding: "14px 14px 0" }}>
        <ClubMark org={{ id: club.id, name: club.name, logo_url: club.logo_url ?? null }} size={26} radius={8} />
        <span style={{ minWidth: 0, fontSize: 14.5, fontWeight: 700, letterSpacing: -0.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {club.name}
        </span>
        <ClubSeal verified={club.verified} size={12} />
      </div>
      <div style={{ padding: "12px 14px 14px" }}>
        <textarea
          ref={textRef}
          rows={3}
          className="vb-ncp-field"
          value={text}
          placeholder="What's new?"
          aria-label="What's new?"
          aria-describedby={describedBy}
          // A computer has room for the keyboard; a phone keeps the sheet in view first.
          autoFocus={!phone}
          disabled={busy}
          onChange={(e) => onText(clampPostText(e.target.value))}
          style={{ ...BARE, fontSize: 16, lineHeight: "22px", minHeight: 66, overflow: "hidden" }}
        />
      </div>
      {photoUrl ? (
        <div style={{ padding: "0 14px 14px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a blob: preview of the cropped photo */}
          <img src={photoUrl} alt="Your photo" style={{ display: "block", width: "100%", height: "auto", maxHeight: 420, objectFit: "contain", borderRadius: 12, background: t.hairline }} />
          <button ref={removeRef} type="button" onClick={onRemovePhoto} disabled={busy} className={vbButton({ variant: "quiet", size: "sm" })}>
            Remove photo
          </button>
        </div>
      ) : (
        <div style={{ padding: "0 14px 14px" }}>
          <input
            ref={inputRef}
            type="file"
            accept={CLUB_POST_PHOTO_TYPES.join(",")}
            tabIndex={-1}
            aria-hidden
            style={{ display: "none" }}
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              // Cleared, so picking the same photo again still fires.
              e.target.value = "";
              if (f) onPickPhoto(f);
            }}
          />
          <button ref={addRef} type="button" disabled={busy} onClick={() => inputRef.current?.click()} style={{ ...QUIET_ROW, color: t.muted }}>
            <span style={{ display: "flex" }}>
              <PhotoGlyph />
            </span>
            <span style={{ flexGrow: 1, minWidth: 0 }}>Add a photo</span>
            <span style={{ display: "flex" }}>
              <IconChevron size={14} />
            </span>
          </button>
        </div>
      )}
    </article>
  );
}

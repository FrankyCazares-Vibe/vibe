"use client";

/**
 * "Post as." (Dec 7, 2026, "Door C, both doors"): what the phone Campus
 * feed's + opens for someone who runs a club. "You" opens New post as the +
 * always did; a club opens that club's own tray (PlusSheet, from Campus).
 * Who sees it and when is decided in src/lib/posts/post-as.ts.
 *
 * Built like PlusSheet's PhoneSheet (a vaul sheet over the tab bar, z-index
 * 10001 over 9988), but in the app's own theme: Campus follows Night or
 * Light, so no Night island class here. Rows are real buttons, 60px tall.
 */
import { type CSSProperties, useId, useState } from "react";
import { Drawer } from "vaul";

import { clubInitial, POST_AS_COPY, type PostAsClubRow } from "@/lib/posts/post-as";

export function PostAsSheet({
  clubs,
  onYou,
  onClub,
  onClose,
}: {
  clubs: readonly PostAsClubRow[];
  onYou: () => void;
  onClub: (club: PostAsClubRow) => void;
  onClose: () => void;
}) {
  const clubsLabelId = useId();
  return (
    <Drawer.Root open onOpenChange={(o) => { if (!o) onClose(); }}>
      <Drawer.Portal>
        <Drawer.Overlay style={overlayStyle} />
        <Drawer.Content style={contentStyle} aria-describedby={undefined}>
          <Drawer.Handle style={handleStyle} />
          <div style={headerStyle}>
            <Drawer.Title style={titleStyle}>{POST_AS_COPY.title}</Drawer.Title>
            <button type="button" onClick={onClose} aria-label="Close" style={closeStyle}>
              <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div style={{ padding: "4px 0 12px", maxHeight: "70vh", overflowY: "auto" }}>
            <button type="button" className="vibe-press" onClick={onYou} style={rowStyle}>
              <span aria-hidden style={youDiscStyle}>
                <PersonGlyph />
              </span>
              <RowWords label={POST_AS_COPY.you} sub={POST_AS_COPY.youSub} />
            </button>
            <h3 id={clubsLabelId} style={sectionStyle}>{POST_AS_COPY.clubsLabel}</h3>
            <div role="group" aria-labelledby={clubsLabelId}>
              {clubs.map((club) => (
                <button key={club.orgId} type="button" className="vibe-press" onClick={() => onClub(club)} style={rowStyle}>
                  <ClubSquare name={club.orgName} url={club.logoUrl} />
                  <RowWords label={club.orgName} sub={POST_AS_COPY.clubSub} />
                </button>
              ))}
            </div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function RowWords({ label, sub }: { label: string; sub: string }) {
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
      <span style={labelStyle}>{label}</span>
      <span style={subStyle}>{sub}</span>
    </span>
  );
}

/** The club's logo in a rounded square; its initial with no logo or a failed one. */
function ClubSquare({ name, url }: { name: string; url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span aria-hidden style={logoStyle}>
      {url && failedUrl !== url ? (
        // eslint-disable-next-line @next/next/no-img-element -- org asset proxy URLs, as ClubLogo
        <img
          src={url}
          alt=""
          onError={() => setFailedUrl(url)}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      ) : (
        clubInitial(name)
      )}
    </span>
  );
}

/** CampusMobile has no picture of the person, so a plain person mark in a disc. */
function PersonGlyph() {
  return (
    <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.5c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8" />
    </svg>
  );
}

// ─── Looks (PlusSheet's, in the app's own theme tokens) ───────────────────

const SANS = "DM Sans, sans-serif";

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 14,
  width: "100%",
  minHeight: 60,
  boxSizing: "border-box",
  padding: "10px 18px",
  background: "transparent",
  border: "none",
  borderTop: "1px solid var(--hairline)",
  color: "var(--charcoal)",
  fontFamily: SANS,
  textAlign: "left",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
};

const tile: CSSProperties = {
  width: 40,
  height: 40,
  flexShrink: 0,
  display: "grid",
  placeItems: "center",
  background: "rgba(var(--scrim-rgb),0.07)",
  color: "var(--charcoal)",
};

const youDiscStyle: CSSProperties = { ...tile, borderRadius: 999 };

const logoStyle: CSSProperties = {
  ...tile,
  borderRadius: 11,
  overflow: "hidden",
  fontFamily: "Fraunces, serif",
  fontSize: 17,
  fontWeight: 800,
};

const labelStyle: CSSProperties = {
  fontSize: 15,
  fontWeight: 700,
  lineHeight: 1.3,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

const subStyle: CSSProperties = { fontSize: 12.5, lineHeight: 1.4, color: "var(--ink-muted)" };

const sectionStyle: CSSProperties = {
  margin: 0,
  padding: "14px 18px 6px",
  borderTop: "1px solid var(--hairline)",
  fontFamily: SANS,
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.02em",
  color: "var(--ink-muted)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  padding: "6px 8px 8px 18px",
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontFamily: "Fraunces, serif",
  fontSize: 20,
  fontWeight: 800,
  letterSpacing: "-0.01em",
  color: "var(--charcoal)",
};

const closeStyle: CSSProperties = {
  width: 44,
  height: 44,
  flexShrink: 0,
  display: "grid",
  placeItems: "center",
  padding: 0,
  border: "none",
  borderRadius: 999,
  background: "transparent",
  color: "var(--ink-2)",
  cursor: "pointer",
};

const overlayStyle: CSSProperties = { position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 10000 };

const contentStyle: CSSProperties = {
  position: "fixed",
  bottom: 0,
  left: 0,
  right: 0,
  background: "var(--paper)",
  color: "var(--charcoal)",
  borderTop: "1px solid var(--hairline)",
  borderTopLeftRadius: 20,
  borderTopRightRadius: 20,
  paddingBottom: "env(safe-area-inset-bottom, 0px)",
  boxShadow: "0 -8px 32px rgba(0,0,0,0.4)",
  zIndex: 10001,
  outline: "none",
};

const handleStyle: CSSProperties = {
  margin: "10px auto 4px",
  width: 38,
  height: 4,
  borderRadius: 999,
  background: "rgba(var(--scrim-rgb),0.18)",
};

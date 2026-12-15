"use client";

/**
 * The New event sheet's frame: CardSheet's approved numbers (the Messages
 * card sheets: vaul drawer, `var(--paper)`, radius 28, the 40×5 handle, the
 * 25px Fraunces title, the 44px X, 92dvh, 16px gutters, z 1210/1211) on a
 * phone, and the same `DesktopDialog` CardSheet uses on a computer.
 *
 * WHY NOT CardSheet ITSELF. Its phone form is a `Drawer.NestedRoot`, which
 * throws with no drawer above it (the club page's "+" closes its own drawer
 * before this opens); it picks phone or computer from the Messages surface,
 * which is always "phone" outside Messages; and its key can't say "Saving…",
 * go quiet while off, or carry the one line under it. CardSheet stays as it
 * is for the Messages sheets.
 *
 * Every way out (the X, the scrim, a drag, Escape) calls `onRequestClose`:
 * the sheet decides whether to close, ask first, or stay (a write is out).
 * A drag that is told to wait is put back up a frame later (settle-back.ts:
 * vaul leaves it where the finger let go).
 * One exception: an Escape pressed inside something marked
 * `data-keeps-escape` (the card and the When picker while a day is being
 * picked, NewEventBody) is that thing's own. The computer's dialog never
 * hears it (NewEventBody stops it); the phone's drawer hears it first (a
 * capture listener on the document), so it is held back here.
 * Back is the sheet's own (`useLayerHistory` there), so the dialog here
 * doesn't take a second history entry.
 *
 * The phone drawer is always modal. vaul's Overlay calls a hook after an
 * early `if (!modal) return null`, so flipping `modal` on a mounted drawer
 * throws ("Rendered fewer hooks"); the cropper is handled by the body
 * stepping the drawer aside instead (NewEventBody).
 */
import { useRef, type ReactNode } from "react";
import { Drawer } from "vaul";

import { DesktopDialog } from "@/components/desktop/messages/DesktopDialog";
import { CloseX } from "@/components/mobile/messages/compose/CardSheet";
import { vaulContentStyle, vaulHandleStyle, vaulOverlayStyle } from "@/components/mobile/messages/sheet-styles";
import { FONT, palette, SERIF } from "@/components/mobile/messages/v2-tokens";
import { useHideTabBar } from "@/lib/chat/use-hide-tabbar";

import { settleBack } from "./settle-back";

export function NewEventFrame({
  title,
  night,
  phone,
  busy,
  onRequestClose,
  onReturnFocus,
  footer,
  children,
}: {
  title: string;
  night: boolean;
  phone: boolean;
  busy: boolean;
  onRequestClose: () => void;
  /** Phone: puts focus back on what opened the sheet once the drawer is gone (the computer's dialog does its own). */
  onReturnFocus?: () => void;
  /** The key and the one line under it. */
  footer: ReactNode;
  children: ReactNode;
}) {
  useHideTabBar();
  const t = palette(night);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  if (!phone) {
    return (
      <DesktopDialog
        title={title}
        onClose={onRequestClose}
        width={480}
        busy={busy}
        ownsHistory={false}
        footer={<div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column" }}>{footer}</div>}
      >
        <div className={night ? "vibe-night-island" : undefined} style={{ display: "flex", flexDirection: "column", color: t.ink }}>
          {children}
        </div>
      </DesktopDialog>
    );
  }

  return (
    <Drawer.Root
      open
      onOpenChange={(open) => {
        if (open) return;
        onRequestClose();
        // Still here a frame later: the sheet asked first or stepped back, so it goes back up.
        window.requestAnimationFrame(() => settleBack(drawerRef.current, overlayRef.current));
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay ref={overlayRef} style={{ ...vaulOverlayStyle, zIndex: 1210, background: t.scrim }} />
        <Drawer.Content
          ref={drawerRef}
          className={night ? "vibe-night-island" : undefined}
          style={{
            ...vaulContentStyle,
            zIndex: 1211,
            background: t.surface,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            borderTop: `1px solid ${t.fieldBorder}`,
            boxShadow: night ? "0 -18px 44px rgba(0,0,0,0.6)" : "0 -18px 44px rgba(20,20,22,0.18)",
            maxHeight: "92dvh",
            display: "flex",
            flexDirection: "column",
            fontFamily: FONT,
            color: t.ink,
          }}
          aria-modal="true"
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            if (e.target instanceof Element && e.target.closest("[data-keeps-escape]")) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            onReturnFocus?.();
          }}
        >
          <Drawer.Handle style={{ ...vaulHandleStyle, margin: "8px auto 7px", width: 40, height: 5, background: "rgba(var(--scrim-rgb),0.24)" }} />
          <div style={{ minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", boxSizing: "border-box", padding: "0 16px 16px", display: "flex", flexDirection: "column" }}>
            <header style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <Drawer.Title style={{ flexGrow: 1, minWidth: 0, margin: 0, fontFamily: SERIF, fontWeight: 800, fontSize: 25, fontVariationSettings: "'SOFT' 100", lineHeight: 1.05, letterSpacing: -0.5 }}>
                {title}
              </Drawer.Title>
              <button
                type="button"
                aria-label="Close"
                aria-disabled={busy || undefined}
                onClick={onRequestClose}
                style={{ width: 44, height: 44, flexShrink: 0, marginRight: -6, boxSizing: "border-box", borderRadius: 999, border: "1px solid rgba(var(--scrim-rgb),0.10)", background: "rgba(var(--scrim-rgb),0.04)", color: t.secondary, display: "flex", alignItems: "center", justifyContent: "center", padding: 0, cursor: "pointer", WebkitTapHighlightColor: "transparent" }}
              >
                <CloseX size={18} />
              </button>
            </header>
            {children}
            <div style={{ flexShrink: 0, display: "flex", flexDirection: "column", marginTop: 12 }}>{footer}</div>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
